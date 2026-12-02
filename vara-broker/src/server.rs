// Server: bind the well-known socket idempotently, accept connections, run a
// read task (JSONL line reader tolerant of partial reads) + write task per
// client, and an idle-exit watchdog. Socket/retry patterns mirror
// src-tauri/src/multiview.rs.

use std::path::Path;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

use crate::broker::{Shared, OUTBOUND_CHANNEL_CAPACITY};
use crate::protocol::{BrokerMsg, ClientMsg};
use crate::transport::unlink_socket;

/// Idle-exit after this long with zero connected clients.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(30);

/// Maximum JSONL frame length accepted per line from a client (64 KiB).
pub const MAX_LINE_BYTES: usize = 64 * 1024;

pub enum BindOutcome {
    Bound(Listener),
    AlreadyRunning,
    Failed(std::io::Error),
}

// ---------------------------------------------------------------------------
// Unix
// ---------------------------------------------------------------------------
#[cfg(not(windows))]
mod platform {
    use super::*;
    use tokio::net::{UnixListener, UnixStream};

    pub type Listener = UnixListener;
    pub type Stream = UnixStream;

    fn bind_restricted(path: &Path) -> std::io::Result<UnixListener> {
        use std::os::unix::fs::PermissionsExt;
        let listener = UnixListener::bind(path)?;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        Ok(listener)
    }

    /// Idempotent bind. If a stale socket file is present but not connectable,
    /// unlink it and retry. If it IS connectable, another broker is running.
    pub async fn try_bind(path: &Path) -> BindOutcome {
        match bind_restricted(path) {
            Ok(l) => BindOutcome::Bound(l),
            Err(_) if path.exists() => {
                // Present already. Is a live broker answering?
                if UnixStream::connect(path).await.is_ok() {
                    return BindOutcome::AlreadyRunning;
                }
                // Stale socket: unlink and retry once.
                unlink_socket(path);
                match bind_restricted(path) {
                    Ok(l) => BindOutcome::Bound(l),
                    Err(e) => BindOutcome::Failed(e),
                }
            }
            Err(e) => BindOutcome::Failed(e),
        }
    }

    pub async fn accept(listener: &mut Listener) -> std::io::Result<Stream> {
        let (stream, _addr) = listener.accept().await?;
        Ok(stream)
    }
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------
#[cfg(windows)]
mod platform {
    use super::*;
    use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions};

    pub type Listener = WindowsPipeListener;
    pub type Stream = NamedPipeServer;

    pub struct WindowsPipeListener {
        path: std::path::PathBuf,
        next: Option<NamedPipeServer>,
    }

    pub async fn try_bind(path: &Path) -> BindOutcome {
        // If a client can connect, a broker is already serving.
        if ClientOptions::new().open(path).is_ok() {
            return BindOutcome::AlreadyRunning;
        }
        match ServerOptions::new()
            .first_pipe_instance(true)
            .create(path)
        {
            Ok(server) => BindOutcome::Bound(WindowsPipeListener {
                path: path.to_path_buf(),
                next: Some(server),
            }),
            Err(_) => {
                // first_pipe_instance failing means another instance exists.
                if ClientOptions::new().open(path).is_ok() {
                    BindOutcome::AlreadyRunning
                } else {
                    match ServerOptions::new().create(path) {
                        Ok(server) => BindOutcome::Bound(WindowsPipeListener {
                            path: path.to_path_buf(),
                            next: Some(server),
                        }),
                        Err(e) => BindOutcome::Failed(e),
                    }
                }
            }
        }
    }

    pub async fn accept(listener: &mut Listener) -> std::io::Result<Stream> {
        // NamedPipeServer accepts a single client; we take the current one and
        // pre-create the next instance for the following connection.
        let server = match listener.next.take() {
            Some(s) => s,
            None => ServerOptions::new().create(&listener.path)?,
        };
        server.connect().await?;
        listener.next = Some(ServerOptions::new().create(&listener.path)?);
        Ok(server)
    }
}

pub use platform::{accept, try_bind, Listener};

/// Run the accept loop with an idle-exit watchdog. Returns when idle-exit fires.
/// `path` is the bound socket, unlinked on shutdown.
pub async fn run(mut listener: Listener, path: std::path::PathBuf, shared: Shared, idle_timeout: Duration) {
    let watchdog = {
        let shared = shared.clone();
        tokio::spawn(async move { idle_watchdog(shared, idle_timeout).await })
    };

    loop {
        tokio::select! {
            accepted = accept(&mut listener) => {
                match accepted {
                    Ok(stream) => {
                        let shared = shared.clone();
                        tokio::spawn(handle_connection(stream, shared));
                    }
                    Err(_) => {
                        // Transient accept error; keep serving.
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
            _ = wait_for_idle_exit(&watchdog) => {
                break;
            }
        }
    }

    // Best-effort unlink on shutdown.
    unlink_socket(&path);
}

async fn wait_for_idle_exit(handle: &tokio::task::JoinHandle<()>) {
    // The watchdog completes only on idle-exit. We can't await a &JoinHandle,
    // so poll its finished flag cheaply.
    loop {
        if handle.is_finished() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Exit the accept loop once there have been zero clients for `idle_timeout`.
async fn idle_watchdog(shared: Shared, idle_timeout: Duration) {
    loop {
        // Register the waiter BEFORE checking client_count so a concurrent
        // register/leave cannot notify_waiters() in between and be missed.
        let notified = shared.activity.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();

        if shared.client_count().await == 0 {
            // Wait for the timeout OR any activity that resets the clock.
            tokio::select! {
                _ = tokio::time::sleep(idle_timeout) => {
                    if shared.client_count().await == 0 {
                        return; // idle-exit
                    }
                }
                _ = &mut notified => {
                    // Activity: re-evaluate.
                }
            }
        } else {
            notified.await;
        }
    }
}

/// Per-connection: split the stream, run a write task draining an mpsc into the
/// socket (JSONL), and a read task parsing lines into ClientMsg.
pub async fn handle_connection<S>(stream: S, shared: Shared)
where
    S: AsyncRead + AsyncWrite + Send + 'static,
{
    let (read_half, write_half) = tokio::io::split(stream);

    let (tx, rx) = mpsc::channel::<BrokerMsg>(OUTBOUND_CHANNEL_CAPACITY);
    // A client_id is assigned on first JOIN; until then use a placeholder so
    // the outbound channel is registered and disconnect cleanup can find it.
    let conn_id = format!("conn-{}", uuid_like());

    shared.register(conn_id.clone(), tx).await;

    let writer = tokio::spawn(write_loop(write_half, rx));
    // read_loop returns the effective clientId (real id after JOIN, else the
    // placeholder) so disconnect cleanup targets the right record.
    let effective_id = read_loop(read_half, shared.clone(), conn_id.clone()).await;

    // Read loop ended → client disconnected. Clean up (leave + host re-elect).
    shared.handle_leave(&effective_id).await;
    writer.abort();
}

async fn write_loop<W>(mut writer: W, mut rx: mpsc::Receiver<BrokerMsg>)
where
    W: AsyncWrite + Unpin,
{
    while let Some(msg) = rx.recv().await {
        let Ok(mut line) = serde_json::to_string(&msg) else {
            continue;
        };
        line.push('\n');
        if writer.write_all(line.as_bytes()).await.is_err() {
            break;
        }
        if writer.flush().await.is_err() {
            break;
        }
    }
}

async fn read_loop<R>(reader: R, shared: Shared, conn_id: String) -> String
where
    R: AsyncRead + Unpin,
{
    // BufReader + bounded take handles partial reads while capping line length.
    let mut buf = BufReader::new(reader);
    let mut raw_line = Vec::new();
    // The JOIN maps this connection to a real clientId; we route by clientId so
    // the broker's identity is stable across the session.
    let mut client_id = conn_id.clone();
    let mut renamed = false;

    loop {
        raw_line.clear();
        match (&mut buf)
            .take((MAX_LINE_BYTES + 1) as u64)
            .read_until(b'\n', &mut raw_line)
            .await
        {
            Ok(0) => break, // EOF
            Ok(_) if raw_line.len() > MAX_LINE_BYTES => break, // oversized frame
            Ok(_) => {}
            Err(_) => break,
        }
        let Ok(line) = std::str::from_utf8(&raw_line) else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<ClientMsg>(trimmed) else {
            continue; // ignore malformed frames
        };

        match msg {
            ClientMsg::Join {
                room,
                client_id: cid,
                name,
            } => {
                if !renamed {
                    // Re-key the connection from the placeholder to the real
                    // clientId so fan-out and disconnect cleanup use it.
                    if !shared.rekey_client(&conn_id, &cid).await {
                        continue;
                    }
                    client_id = cid.clone();
                    renamed = true;
                }
                shared.handle_join(&client_id, &room, name).await;
            }
            ClientMsg::Leave { room: _, client_id: _ } => {
                shared.handle_leave(&client_id).await;
                break;
            }
            ClientMsg::Cmd { room, cmd } => {
                shared.handle_cmd(&client_id, &room, cmd).await;
            }
            ClientMsg::State { room, state } => {
                shared.handle_state(&client_id, &room, state).await;
            }
            ClientMsg::Ping {} => { /* keep-alive; no reply required */ }
        }
    }
    client_id
}

/// Tiny unique-ish id without pulling in the uuid crate for the placeholder.
fn uuid_like() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(1);
    let n = N.fetch_add(1, Ordering::SeqCst);
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{t:x}-{n:x}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    #[tokio::test]
    async fn read_loop_drops_connection_on_oversized_line() {
        let shared = Shared::new();
        let (mut client_io, server_io) = tokio::io::duplex(256 * 1024);

        let srv = tokio::spawn(handle_connection(server_io, shared.clone()));

        // Send a valid join first? Wait: send > MAX_LINE_BYTES without newline
        // or with newline; read_loop must exit cleanly without registering oversized frame.
        let oversized = format!(
            r#"{{"t":"join","room":"r","clientId":"big","name":"{}"}}"#,
            "A".repeat(MAX_LINE_BYTES + 128)
        );
        client_io.write_all(oversized.as_bytes()).await.unwrap();
        client_io.write_all(b"\n").await.unwrap();
        client_io.flush().await.unwrap();

        tokio::time::timeout(Duration::from_secs(2), srv)
            .await
            .expect("server task should finish on oversized line")
            .unwrap();
        assert_eq!(shared.client_count().await, 0);
    }

    #[tokio::test]
    async fn read_loop_blocks_hijacking_active_client_id() {
        let shared = Shared::new();
        let (mut c1_io, s1_io) = tokio::io::duplex(4096);
        let (mut c2_io, s2_io) = tokio::io::duplex(4096);

        let h1 = tokio::spawn(handle_connection(s1_io, shared.clone()));
        let h2 = tokio::spawn(handle_connection(s2_io, shared.clone()));

        c1_io
            .write_all(br#"{"t":"join","room":"r","clientId":"alice","name":"Alice"}"#)
            .await
            .unwrap();
        c1_io.write_all(b"\n").await.unwrap();
        c1_io.flush().await.unwrap();

        let mut r1 = BufReader::new(c1_io);
        let mut line1 = String::new();
        r1.read_line(&mut line1).await.unwrap();
        assert!(line1.contains(r#""t":"welcome""#));

        // Attacker attempts to join with alice's active clientId.
        c2_io
            .write_all(br#"{"t":"join","room":"r","clientId":"alice","name":"Mallory"}"#)
            .await
            .unwrap();
        c2_io.write_all(b"\n").await.unwrap();
        c2_io.flush().await.unwrap();

        let (c2_read, c2_write) = tokio::io::split(c2_io);
        let mut r2 = BufReader::new(c2_read);
        let mut line2 = String::new();
        r2.read_line(&mut line2).await.unwrap();
        assert!(line2.contains("client_id_in_use"), "got: {line2}");

        // Closing attacker connection must NOT remove real alice.
        drop(c2_write);
        drop(r2);
        let _ = tokio::time::timeout(Duration::from_secs(2), h2).await;

        let st = shared.state.lock().await;
        assert!(st.clients.contains_key("alice"));
        assert_eq!(st.rooms["r"].host.as_deref(), Some("alice"));
        drop(st);

        drop(r1);
        let _ = tokio::time::timeout(Duration::from_secs(2), h1).await;
    }
}
