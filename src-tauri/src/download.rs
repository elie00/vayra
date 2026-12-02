use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::AsyncWriteExt;

pub struct DownloadState {
    tasks: Arc<Mutex<HashMap<String, DownloadTask>>>,
}

struct DownloadTask {
    cancel: Arc<AtomicBool>,
    folder: PathBuf,
}

impl DownloadState {
    pub fn new() -> Self {
        Self {
            tasks: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DownloadEvent {
    Started { total: Option<u64>, resumed: u64 },
    Progress { received: u64, total: Option<u64> },
    Done { received: u64 },
    Error { message: String },
    Canceled { received: u64 },
}

enum DownloadEnd {
    Canceled(u64),
    Failed(String),
}

const EMIT_INTERVAL_MS: u128 = 250;
const EMIT_BYTES: u64 = 4 * 1024 * 1024;
const MIN_VIDEO_BYTES: u64 = 512 * 1024;
const BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

#[derive(Serialize, Deserialize, Default)]
struct ResumeIdentity { validator: Option<String>, total: Option<u64> }

fn response_validator(headers: &reqwest::header::HeaderMap) -> Option<String> {
    headers.get(reqwest::header::ETAG).and_then(|h| h.to_str().ok())
        .filter(|s| !s.starts_with("W/")).map(str::to_owned)
        .or_else(|| headers.get(reqwest::header::LAST_MODIFIED).and_then(|h| h.to_str().ok()).map(str::to_owned))
}

fn same_identity(saved: &ResumeIdentity, validator: &Option<String>, total: Option<u64>) -> bool {
    saved.validator.is_some() && saved.validator == *validator && saved.total.is_none_or(|n| Some(n) == total)
}

fn total_from_content_range(value: &str) -> Option<u64> {
    value.rsplit('/').next().and_then(|s| s.trim().parse::<u64>().ok())
}

fn valid_partial_range(value: &str, offset: u64, declared: Option<u64>) -> Option<u64> {
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let start = start.parse::<u64>().ok()?;
    let end = end.parse::<u64>().ok()?;
    let total = total.parse::<u64>().ok()?;
    if start != offset || end < start || end >= total { return None; }
    if declared.is_some_and(|n| n != end - start + 1) { return None; }
    Some(total)
}

#[tauri::command]
pub async fn download_start(
    state: State<'_, DownloadState>,
    id: String,
    url: String,
    dest: String,
    headers: Option<HashMap<String, String>>,
    max_bytes: Option<u64>,
    on_event: Channel<DownloadEvent>,
) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    state.tasks.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), DownloadTask {
        cancel: cancel.clone(),
        folder: Path::new(&dest).parent().unwrap_or(Path::new("")).to_owned(),
    });

    let outcome = run_download(&url, &dest, &headers.unwrap_or_default(), &cancel, &on_event, max_bytes).await;
    state.tasks.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);

    match outcome {
        Ok(()) => Ok(()),
        Err(DownloadEnd::Canceled(received)) => {
            let _ = on_event.send(DownloadEvent::Canceled { received });
            Ok(())
        }
        Err(DownloadEnd::Failed(message)) => {
            let _ = on_event.send(DownloadEvent::Error {
                message: message.clone(),
            });
            Err(message)
        }
    }
}

/// Delete a finished or half-written download from disk.
///
/// The frontend cannot do this itself: the fs plugin is scoped to the app's own
/// picture folder, so a `remove` on the user's download directory is refused, and
/// the file outlived the entry that was supposed to own it.
fn resolve_existing_prefix(path: &Path) -> Result<PathBuf, String> {
    let mut cur = path.to_path_buf();
    let mut tail = Vec::new();
    loop {
        match cur.canonicalize() {
            Ok(mut canonical) => {
                for seg in tail.into_iter().rev() {
                    canonical.push(seg);
                }
                return Ok(canonical);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let Some(name) = cur.file_name().map(|n| n.to_os_string()) else {
                    return Err("destination has no existing ancestor".to_string());
                };
                tail.push(name);
                if !cur.pop() {
                    return Err("destination has no existing ancestor".to_string());
                }
            }
            Err(e) => return Err(format!("invalid destination: {}", e)),
        }
    }
}

fn verify_dest_inside_root(dest: &Path, root: &Path) -> Result<(), String> {
    if dest.as_os_str().is_empty() || root.as_os_str().is_empty() {
        return Err("download path and root are required".to_string());
    }
    if dest.to_string_lossy().contains('\0') || root.to_string_lossy().contains('\0') {
        return Err("invalid path".to_string());
    }
    if !dest.is_absolute() || !root.is_absolute() {
        return Err("download path and root must be absolute".to_string());
    }
    if dest.components().any(|c| c == Component::ParentDir)
        || root.components().any(|c| c == Component::ParentDir)
    {
        return Err("parent directory traversal is not allowed".to_string());
    }
    let Some(parent) = dest.parent() else {
        return Err("destination must have a parent folder".to_string());
    };
    let Some(file_name) = dest.file_name() else {
        return Err("destination must have a file name".to_string());
    };
    let canonical_root = root
        .canonicalize()
        .map_err(|e| format!("invalid download root: {}", e))?;
    let resolved_parent = resolve_existing_prefix(parent)?;
    let resolved_dest = resolved_parent.join(file_name);
    if !resolved_parent.starts_with(&canonical_root) || resolved_dest == canonical_root {
        return Err("destination is outside download root".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn download_remove_file(
    state: State<'_, DownloadState>,
    dest: String,
    download_root: Option<String>,
) -> Result<bool, String> {
    let Some(root) = download_root.filter(|s| !s.trim().is_empty()) else {
        return Err("download_root is required".to_string());
    };
    let dest_check = dest.clone();
    let root_check = root.clone();
    tokio::task::spawn_blocking(move || {
        verify_dest_inside_root(Path::new(&dest_check), Path::new(&root_check))
    })
    .await
    .map_err(|e| e.to_string())??;

    remove_download_files(&dest).await?;
    let tasks = state.tasks.clone();
    let cleanup = tokio::task::spawn_blocking(move || {
        // Registering a writer and removing its empty folder must not race.
        let tasks = tasks.lock().unwrap_or_else(|e| e.into_inner());
        let active_folders = tasks.values().map(|task| task.folder.as_path());
        remove_empty_download_folder(Path::new(&dest), Path::new(&root), active_folders)
    }).await;
    // The video is already gone. Retrying file deletion after a folder error
    // could remove a different file that has since taken its place.
    Ok(matches!(cleanup, Ok(Ok(()))))
}

async fn remove_download_files(dest: &str) -> Result<(), String> {
    let part = format!("{}.part", dest);
    let identity = format!("{}.part.vayra-resume.json", dest);
    let mut failure: Option<String> = None;
    for path in [dest, part.as_str(), identity.as_str()] {
        match tokio::fs::remove_file(path).await {
            Ok(()) => {}
            // Only one of the two is expected to be there at any point.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => failure = Some(format!("{}: {}", path, e)),
        }
    }
    match failure {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

fn remove_empty_download_folder<'a>(
    dest: &Path,
    root: &Path,
    mut active: impl Iterator<Item = &'a Path>,
) -> std::io::Result<()> {
    use std::io::ErrorKind;
    let Some(folder) = dest.parent() else { return Ok(()) };
    let Ok(relative) = folder.strip_prefix(root) else { return Ok(()) };
    if !root.is_absolute() || relative.as_os_str().is_empty()
        || folder.components().any(|c| c == Component::ParentDir)
    {
        return Ok(());
    }
    // Skip redirected subfolders. The download root itself may be a mounted
    // volume or a symlink selected by the user.
    let mut checked_remove = || -> std::io::Result<()> {
        let canonical_root = root.canonicalize()?;
        let canonical_folder = folder.canonicalize()?;
        if canonical_folder != canonical_root.join(relative)
            || active.any(|p| p == folder || p.canonicalize().is_ok_and(|path| path == canonical_folder))
        {
            return Ok(());
        }
        // rmdir checks emptiness atomically and never removes other files.
        std::fs::remove_dir(folder)
    };
    match checked_remove() {
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::DirectoryNotEmpty) => Ok(()),
        result => result,
    }
}

/// Whether a path is already taken, so a new download can pick another name.
#[tauri::command]
pub async fn download_file_exists(path: String) -> Result<bool, String> {
    // A dangling symlink still owns its filename and must not be overwritten.
    match tokio::fs::symlink_metadata(&path).await {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("Impossible de vérifier la destination du téléchargement : {}", error)),
    }
}

/// Read-only validation before opening a completed download. Partial files are
/// never eligible; matching size detects missing or truncated local copies.
#[tauri::command]
pub async fn download_file_valid(path: String, expected_bytes: u64) -> bool {
    if path.ends_with(".part") || expected_bytes == 0 { return false; }
    tokio::fs::metadata(path).await
        .map(|m| m.is_file() && m.len() == expected_bytes)
        .unwrap_or(false)
}

#[tauri::command]
pub async fn download_available_space(path: String) -> Result<u64, String> {
    #[cfg(unix)]
    {
        tokio::task::spawn_blocking(move || {
            let path = std::ffi::CString::new(path).map_err(|_| "Invalid path".to_string())?;
            let mut info = std::mem::MaybeUninit::<libc::statvfs>::uninit();
            // statvfs initializes the structure only on success.
            if unsafe { libc::statvfs(path.as_ptr(), info.as_mut_ptr()) } != 0 {
                return Err("Storage information unavailable".to_string());
            }
            let info = unsafe { info.assume_init() };
            // The statvfs fields are u64 on macOS and 64-bit Linux, narrower elsewhere.
            #[allow(clippy::unnecessary_cast)]
            let free = (info.f_bavail as u64).saturating_mul(info.f_frsize as u64);
            Ok(free)
        }).await.map_err(|_| "Storage information unavailable".to_string())?
    }
    #[cfg(windows)]
    {
        tokio::task::spawn_blocking(move || {
            use windows::core::PCWSTR;
            use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
            let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            let mut available = 0u64;
            // Counts the space the current user may use, honouring disk quotas.
            unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut available), None, None) }
                .map_err(|_| "Storage information unavailable".to_string())?;
            Ok(available)
        }).await.map_err(|_| "Storage information unavailable".to_string())?
    }
    #[cfg(not(any(unix, windows)))]
    { let _ = path; Err("Storage information unavailable".to_string()) }
}

#[tauri::command]
pub fn download_cancel(state: State<'_, DownloadState>, id: String) {
    if let Some(task) = state.tasks.lock().unwrap_or_else(|e| e.into_inner()).get(&id) {
        task.cancel.store(true, Ordering::Relaxed);
    }
}

async fn run_download(
    url: &str,
    dest: &str,
    headers: &HashMap<String, String>,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
    max_bytes: Option<u64>,
) -> Result<(), DownloadEnd> {
    let part = format!("{}.part", dest);
    let identity_path = format!("{}.part.vayra-resume.json", dest);
    let saved_identity: ResumeIdentity = tokio::fs::read(&identity_path).await.ok()
        .and_then(|raw| serde_json::from_slice(&raw).ok()).unwrap_or_default();

    if let Some(parent) = std::path::Path::new(dest).parent() {
        if !parent.as_os_str().is_empty() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| DownloadEnd::Failed(format!("create folder: {}", e)))?;
        }
    }

    if let Some(cached) = crate::torrent_engine::cached_file_for_stream_url(url) {
        return copy_from_cache(&cached, dest, on_event, max_bytes).await;
    }

    let rewritten_url = crate::torrent_engine::rewrite_stream_url_to_current_port(url);
    let request_url = rewritten_url.as_deref().unwrap_or(url);

    let start_byte = match tokio::fs::metadata(&part).await {
        Ok(meta) => meta.len(),
        Err(_) => 0,
    };

    let is_loopback = reqwest::Url::parse(request_url)
        .ok()
        .and_then(|u| u.host_str().map(|h| matches!(h, "127.0.0.1" | "localhost" | "[::1]")))
        .unwrap_or(false);
    let mut client_builder = reqwest::Client::builder().user_agent(BROWSER_UA);
    if is_loopback {
        client_builder = client_builder.no_proxy();
    }
    let client = client_builder
        .build()
        .map_err(|e| DownloadEnd::Failed(format!("client: {}", e)))?;
    let has = |name: &str| headers.keys().any(|k| k.eq_ignore_ascii_case(name));
    let mut req = client.get(request_url);
    if !has("accept") {
        req = req.header(reqwest::header::ACCEPT, "*/*");
    }
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    req = req.header(reqwest::header::ACCEPT_ENCODING, "identity");
    if start_byte > 0 {
        let validator = saved_identity.validator.as_ref().ok_or_else(|| DownloadEnd::Failed("Resume identity unavailable. Keep this partial file and start a new download.".to_string()))?;
        req = req.header(reqwest::header::IF_RANGE, validator);
        req = req.header(reqwest::header::RANGE, format!("bytes={}-", start_byte));
    } else if !has("range") {
        req = req.header(reqwest::header::RANGE, "bytes=0-");
    }
    eprintln!("[harbor::download] GET {} resume-from={}", log_host(url), start_byte);
    let resp = tokio::select! {
        biased;
        _ = wait_cancelled(cancel) => return Err(DownloadEnd::Canceled(start_byte)),
        r = req.send() => r.map_err(|e| DownloadEnd::Failed(format!("request: {}", e)))?,
    };
    let status = resp.status();
    let validator = response_validator(resp.headers());
    if start_byte > 0 && status == reqwest::StatusCode::OK {
        return Err(DownloadEnd::Failed("Source changed or resuming unsupported. The partial file was preserved.".to_string()));
    }
    eprintln!(
        "[harbor::download] status={} content-length={:?}",
        status.as_u16(),
        resp.content_length()
    );

    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE && start_byte > 0 {
        let total = resp.headers().get(reqwest::header::CONTENT_RANGE)
            .and_then(|h| h.to_str().ok()).and_then(total_from_content_range);
        if total != Some(start_byte) || start_byte < MIN_VIDEO_BYTES || !same_identity(&saved_identity, &validator, total) {
            return Err(DownloadEnd::Failed("The source could not confirm the completed file size".to_string()));
        }
        tokio::fs::rename(&part, dest).await.map_err(|e| DownloadEnd::Failed(format!("rename: {}", e)))?;
        let _ = tokio::fs::remove_file(&identity_path).await;
        let _ = on_event.send(DownloadEvent::Done { received: start_byte });
        return Ok(());
    }
    if !status.is_success() {
        eprintln!("[harbor::download] upstream rejected: HTTP {}", status.as_u16());
        return Err(DownloadEnd::Failed(format!("HTTP {}", status.as_u16())));
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let declared = resp.content_length();
    eprintln!("[harbor::download] content-type={} content-length={:?}", content_type, declared);
    let non_video = content_type.starts_with("text/")
        || content_type.contains("html")
        || content_type.contains("json")
        || content_type.contains("xml");
    if non_video || (start_byte == 0 && declared.map(|n| n < 65_536).unwrap_or(false)) {
        let body = resp.text().await.unwrap_or_default();
        let snippet: String = body.chars().take(500).collect();
        eprintln!(
            "[harbor::download] NON-VIDEO response ({} bytes): {}",
            body.len(),
            snippet
        );
        return Err(DownloadEnd::Failed(format!(
            "source returned a {} page, not the video: {}",
            if content_type.is_empty() { "small" } else { content_type.as_str() },
            snippet.chars().take(160).collect::<String>()
        )));
    }

    let resuming = start_byte > 0 && status == reqwest::StatusCode::PARTIAL_CONTENT;
    let total = if status == reqwest::StatusCode::PARTIAL_CONTENT {
        let total = resp.headers().get(reqwest::header::CONTENT_RANGE)
            .and_then(|h| h.to_str().ok()).and_then(|h| valid_partial_range(h, start_byte, declared))
            .ok_or_else(|| DownloadEnd::Failed("The source returned an invalid resume range".to_string()))?;
        Some(total)
    } else {
        resp.content_length()
    };

    let mut received = if resuming { start_byte } else { 0 };
    if resuming && !same_identity(&saved_identity, &validator, total) {
        return Err(DownloadEnd::Failed("Source changed. The partial file was preserved.".to_string()));
    }
    if max_bytes.is_some_and(|limit| total.unwrap_or(received) > limit) {
        return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
    }
    let identity = serde_json::to_vec(&ResumeIdentity { validator, total }).map_err(|_| DownloadEnd::Failed("Could not save resume identity".to_string()))?;
    tokio::fs::write(&identity_path, identity).await.map_err(|_| DownloadEnd::Failed("Could not save resume identity".to_string()))?;
    let file = if resuming {
        tokio::fs::OpenOptions::new().append(true).open(&part).await
    } else {
        tokio::fs::File::create(&part).await
    }
    .map_err(|e| DownloadEnd::Failed(format!("open: {}", e)))?;
    let mut writer = tokio::io::BufWriter::with_capacity(1 << 20, file);

    let _ = on_event.send(DownloadEvent::Started {
        total,
        resumed: received,
    });

    let mut stream = resp.bytes_stream();
    let mut last = Instant::now();
    let mut since: u64 = 0;
    loop {
        let next = tokio::select! {
            biased;
            _ = wait_cancelled(cancel) => {
                let _ = writer.flush().await;
                return Err(DownloadEnd::Canceled(received));
            }
            n = stream.next() => n,
        };
        let Some(chunk) = next else { break };
        let bytes = chunk.map_err(|e| DownloadEnd::Failed(format!("stream: {}", e)))?;
        if max_bytes.is_some_and(|limit| received.saturating_add(bytes.len() as u64) > limit) {
            let _ = writer.flush().await;
            return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
        }
        writer
            .write_all(&bytes)
            .await
            .map_err(|e| DownloadEnd::Failed(format!("write: {}", e)))?;
        received += bytes.len() as u64;
        since += bytes.len() as u64;
        if last.elapsed().as_millis() >= EMIT_INTERVAL_MS || since >= EMIT_BYTES {
            let _ = on_event.send(DownloadEvent::Progress { received, total });
            last = Instant::now();
            since = 0;
        }
    }

    writer.flush().await.map_err(|e| DownloadEnd::Failed(format!("write: {}", e)))?;
    drop(writer);

    if total.is_some_and(|expected| expected != received) {
        return Err(DownloadEnd::Failed("The video is incomplete. Resume the download to continue.".to_string()));
    }

    if received < MIN_VIDEO_BYTES {
        eprintln!("[harbor::download] refusing {} bytes (not a video file)", received);
        let _ = tokio::fs::remove_file(&part).await;
        return Err(DownloadEnd::Failed(format!(
            "source returned only {} bytes, not the video (try a different source)",
            received
        )));
    }

    tokio::fs::rename(&part, dest)
        .await
        .map_err(|e| DownloadEnd::Failed(format!("rename: {}", e)))?;

    eprintln!("[harbor::download] done {} bytes -> {}", received, dest);
    let _ = tokio::fs::remove_file(&identity_path).await;
    let _ = on_event.send(DownloadEvent::Progress { received, total });
    let _ = on_event.send(DownloadEvent::Done { received });
    Ok(())
}

/// Save a file the torrent engine already finished by copying it out of its cache
/// instead of streaming it again. On APFS the copy is a clone: instant, and the two
/// files share their space until one of them changes.
async fn copy_from_cache(
    src: &std::path::Path,
    dest: &str,
    on_event: &Channel<DownloadEvent>,
    max_bytes: Option<u64>,
) -> Result<(), DownloadEnd> {
    let total = tokio::fs::metadata(src)
        .await
        .map_err(|e| DownloadEnd::Failed(format!("cache: {}", e)))?
        .len();
    if max_bytes.is_some_and(|limit| total > limit) {
        return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
    }
    let part = format!("{}.part", dest);
    // The copy replaces an earlier partial transfer, and a clone needs a free name.
    let _ = tokio::fs::remove_file(&part).await;
    let _ = tokio::fs::remove_file(format!("{}.vayra-resume.json", part)).await;
    let _ = on_event.send(DownloadEvent::Started { total: Some(total), resumed: 0 });
    let copied = tokio::fs::copy(src, &part)
        .await
        .map_err(|e| DownloadEnd::Failed(format!("copy: {}", e)))?;
    if copied != total {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(DownloadEnd::Failed("The cached copy changed while it was saved".to_string()));
    }
    tokio::fs::rename(&part, dest)
        .await
        .map_err(|e| DownloadEnd::Failed(format!("rename: {}", e)))?;
    eprintln!("[harbor::download] copied {} bytes from the engine cache -> {}", total, dest);
    let _ = on_event.send(DownloadEvent::Progress { received: total, total: Some(total) });
    let _ = on_event.send(DownloadEvent::Done { received: total });
    Ok(())
}

async fn wait_cancelled(cancel: &Arc<AtomicBool>) {
    while !cancel.load(Ordering::Relaxed) {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

fn log_host(url: &str) -> String {
    match url.split_once("://") {
        Some((scheme, rest)) => format!("{}://{}/…", scheme, rest.split('/').next().unwrap_or("")),
        None => url.chars().take(48).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn serve_once(response: Vec<u8>) -> (String, tokio::task::JoinHandle<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/video", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 4096]; let n = socket.read(&mut request).await.unwrap();
            let _ = socket.write_all(&response).await;
            String::from_utf8_lossy(&request[..n]).into_owned()
        });
        (url, task)
    }
    fn fixture_dir(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("vayra-resume-{}-{}", label, std::process::id()));
        std::fs::create_dir_all(&dir).unwrap(); dir
    }

    #[tokio::test]
    async fn last_download_removes_only_its_empty_subfolder() {
        let root = fixture_dir("empty-show-folder");
        let folder = root.join("Show");
        std::fs::create_dir(&folder).unwrap();
        let first = folder.join("episode-1.mp4");
        let last = folder.join("episode-2.mp4");
        for file in [&first, &last] { std::fs::write(file, b"video").unwrap(); }
        std::fs::write(folder.join("episode-2.mp4.part"), b"partial").unwrap();
        std::fs::write(folder.join("episode-2.mp4.part.vayra-resume.json"), b"{}").unwrap();
        for file in [&first, &last] {
            remove_download_files(file.to_str().unwrap()).await.unwrap();
            remove_empty_download_folder(file, &root, std::iter::empty()).unwrap();
            assert_eq!(folder.exists(), file == &first);
        }
        remove_empty_download_folder(&last, &root, std::iter::empty()).unwrap();
        remove_empty_download_folder(&root.join("film.mp4"), &root, std::iter::empty()).unwrap();
        assert!(root.is_dir());
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn folder_cleanup_preserves_other_contents_external_folders_and_active_writers() {
        let root = fixture_dir("protected-folders");
        let folder = root.join("Show");
        let outside = fixture_dir("elsewhere");
        std::fs::create_dir(&folder).unwrap();
        let video = folder.join("film.mp4");
        let keep = folder.join(".notes");
        std::fs::write(&keep, b"keep").unwrap();
        remove_empty_download_folder(&video, &root, std::iter::empty()).unwrap();
        assert_eq!(std::fs::read(&keep).unwrap(), b"keep");
        std::fs::remove_file(keep).unwrap();
        remove_empty_download_folder(&video, &root, std::iter::once(folder.as_path())).unwrap();
        assert!(folder.is_dir());
        remove_empty_download_folder(&outside.join("video.mp4"), &root, std::iter::empty()).unwrap();
        assert!(outside.is_dir());
        #[cfg(unix)]
        {
            let alias = root.join("Shortcut");
            std::os::unix::fs::symlink(&outside, &alias).unwrap();
            remove_empty_download_folder(&alias.join("film.mp4"), &root, std::iter::empty()).unwrap();
            assert!(alias.is_symlink() && outside.is_dir());
            std::fs::remove_file(alias).unwrap();
        }
        for dir in [&folder, &root, &outside] { std::fs::remove_dir(dir).unwrap(); }
    }

    #[tokio::test]
    async fn concurrent_episode_deletions_remove_the_season_but_keep_its_parent() {
        let root = fixture_dir("batch-season");
        let show = root.join("Show");
        let season = show.join("Season 1");
        std::fs::create_dir_all(&season).unwrap();
        let first = season.join("1.mp4");
        let last = season.join("2.mp4");
        let remove = |video: PathBuf| {
            let root = &root;
            async move {
                remove_download_files(video.to_str().unwrap()).await.unwrap();
                remove_empty_download_folder(&video, root, std::iter::empty()).unwrap();
            }
        };
        for file in [&first, &last] { std::fs::write(file, b"video").unwrap(); }
        tokio::join!(remove(first), remove(last));
        assert!(!season.exists());
        assert!(show.is_dir());
        std::fs::remove_dir(show).unwrap();
        std::fs::remove_dir(root).unwrap();
    }

    #[tokio::test]
    async fn destination_check_distinguishes_missing_files_from_check_failures() {
        let dir = fixture_dir("destination");
        let path = dir.join("video.mkv");
        let name = path.to_string_lossy().into_owned();
        assert_eq!(download_file_exists(name.clone()).await, Ok(false));
        tokio::fs::write(&path, b"keep me").await.unwrap();
        assert_eq!(download_file_exists(name.clone()).await, Ok(true));
        // An invalid path cannot be interpreted as an available destination.
        assert!(download_file_exists(format!("{}\0invalid", name)).await.is_err());
        tokio::fs::remove_file(path).await.unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[tokio::test]
    async fn available_space_reads_the_volume_and_rejects_missing_folders() {
        let dir = fixture_dir("space");
        assert!(download_available_space(dir.to_string_lossy().into_owned()).await.unwrap() > 0);
        assert!(download_available_space(dir.join("absent").to_string_lossy().into_owned()).await.is_err());
        std::fs::remove_dir(dir).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn destination_check_preserves_dangling_symlinks() {
        let dir = fixture_dir("destination-symlink");
        let path = dir.join("video.mkv");
        std::os::unix::fs::symlink(dir.join("missing.mkv"), &path).unwrap();
        assert_eq!(download_file_exists(path.to_string_lossy().into_owned()).await, Ok(true));
        tokio::fs::remove_file(path).await.unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[tokio::test]
    async fn resumes_only_the_same_entity_and_preserves_changed_partials() {
        for (label, tag, succeeds) in [("same", "one", true), ("changed", "two", false)] {
            let dir = fixture_dir(label); let dest = dir.join("video.mkv").to_string_lossy().into_owned();
            let part = format!("{dest}.part"); let identity = format!("{part}.vayra-resume.json");
            tokio::fs::write(&part, vec![0; MIN_VIDEO_BYTES as usize]).await.unwrap();
            tokio::fs::write(&identity, serde_json::to_vec(&ResumeIdentity { validator: Some("\"one\"".into()), total: Some(MIN_VIDEO_BYTES + 3) }).unwrap()).await.unwrap();
            let response = format!("HTTP/1.1 206 Partial Content\r\nContent-Type: video/mp4\r\nContent-Length: 3\r\nContent-Range: bytes {}-{}/{}\r\nETag: \"{}\"\r\nConnection: close\r\n\r\nabc", MIN_VIDEO_BYTES, MIN_VIDEO_BYTES + 2, MIN_VIDEO_BYTES + 3, tag);
            let (url, task) = serve_once(response.into_bytes()).await;
            let result = run_download(&url, &dest, &HashMap::new(), &Arc::new(AtomicBool::new(false)), &Channel::new(|_| Ok(())), None).await;
            assert_eq!(result.is_ok(), succeeds);
            assert!(task.await.unwrap().to_lowercase().contains("if-range: \"one\""));
            if succeeds {
                assert_eq!(tokio::fs::metadata(&dest).await.unwrap().len(), MIN_VIDEO_BYTES + 3);
                tokio::fs::remove_file(&dest).await.unwrap();
            } else {
                assert_eq!(tokio::fs::metadata(&part).await.unwrap().len(), MIN_VIDEO_BYTES);
                assert!(!std::path::Path::new(&dest).exists());
                tokio::fs::remove_file(&part).await.unwrap(); tokio::fs::remove_file(&identity).await.unwrap();
            }
            std::fs::remove_dir(dir).unwrap();
        }
    }
    #[tokio::test]
    async fn storage_budget_stops_unknown_length_stream_before_overspending() {
        let dir = fixture_dir("budget"); let dest = dir.join("video.mkv").to_string_lossy().into_owned();
        let mut response = b"HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nConnection: close\r\nETag: \"one\"\r\n\r\n".to_vec();
        response.extend(vec![0; 128 * 1024]);
        let (url, task) = serve_once(response).await;
        let result = run_download(&url, &dest, &HashMap::new(), &Arc::new(AtomicBool::new(false)), &Channel::new(|_| Ok(())), Some(32768)).await;
        assert!(matches!(result, Err(DownloadEnd::Failed(message)) if message.contains("storage limit")));
        assert!(!std::path::Path::new(&dest).exists());
        assert!(tokio::fs::metadata(format!("{dest}.part")).await.unwrap().len() <= 32768);
        let _ = task.await;
        tokio::fs::remove_file(format!("{dest}.part")).await.unwrap();
        tokio::fs::remove_file(format!("{dest}.part.vayra-resume.json")).await.unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[tokio::test]
    async fn saves_a_cached_file_by_copying_it_and_drops_a_stale_partial() {
        let dir = fixture_dir("cache-copy");
        let src = dir.join("cached.mkv");
        tokio::fs::write(&src, b"complete video").await.unwrap();
        let dest = dir.join("saved.mkv").to_string_lossy().into_owned();
        tokio::fs::write(format!("{dest}.part"), b"half").await.unwrap();
        tokio::fs::write(format!("{dest}.part.vayra-resume.json"), b"{}").await.unwrap();
        copy_from_cache(&src, &dest, &Channel::new(|_| Ok(())), None).await.ok().unwrap();
        assert_eq!(tokio::fs::read(&dest).await.unwrap(), b"complete video");
        assert!(!std::path::Path::new(&format!("{dest}.part")).exists());
        assert!(!std::path::Path::new(&format!("{dest}.part.vayra-resume.json")).exists());
        assert!(src.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_cached_copy_respects_the_storage_budget() {
        let dir = fixture_dir("cache-budget");
        let src = dir.join("cached.mkv");
        tokio::fs::write(&src, b"complete video").await.unwrap();
        let dest = dir.join("saved.mkv").to_string_lossy().into_owned();
        let result = copy_from_cache(&src, &dest, &Channel::new(|_| Ok(())), Some(4)).await;
        assert!(matches!(result, Err(DownloadEnd::Failed(message)) if message.contains("storage limit")));
        assert!(!std::path::Path::new(&dest).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn validates_exact_resume_ranges() {
        assert_eq!(valid_partial_range("bytes 500-999/1000", 500, Some(500)), Some(1000));
        assert_eq!(valid_partial_range("bytes 0-499/1000", 500, Some(500)), None);
        assert_eq!(valid_partial_range("bytes 500-1000/1000", 500, None), None);
        assert_eq!(valid_partial_range("bytes 500-999/1000", 500, Some(499)), None);
        assert_eq!(valid_partial_range("bytes */1000", 500, None), None);
    }

    #[tokio::test]
    async fn completed_copy_must_exist_and_match_recorded_size() {
        let path = std::env::temp_dir().join(format!("vayra-file-check-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        tokio::fs::write(&path, b"test-video").await.unwrap();
        let name = path.to_string_lossy().to_string();
        assert!(download_file_valid(name.clone(), 10).await);
        assert!(!download_file_valid(name.clone(), 11).await);
        assert!(!download_file_valid(format!("{}.part", name), 10).await);
        tokio::fs::remove_file(&path).await.unwrap();
        assert!(!download_file_valid(name, 10).await);
    }

    #[test]
    fn delete_guard_allows_only_canonical_descendants_of_download_root() {
        let root = fixture_dir("remove-guard-root");
        let outside = fixture_dir("remove-guard-outside");
        let show = root.join("Show");
        std::fs::create_dir_all(&show).unwrap();

        assert!(verify_dest_inside_root(&root.join("film.mkv"), &root).is_ok());
        assert!(verify_dest_inside_root(&show.join("ep1.mkv"), &root).is_ok());
        assert!(verify_dest_inside_root(&root, &root).is_err());
        assert!(verify_dest_inside_root(&outside.join("secret.txt"), &root).is_err());
        assert!(verify_dest_inside_root(&root.join("../outside.txt"), &root).is_err());
        assert!(verify_dest_inside_root(Path::new("relative.mkv"), &root).is_err());

        #[cfg(unix)]
        {
            let link = root.join("escape");
            std::os::unix::fs::symlink(&outside, &link).unwrap();
            assert!(verify_dest_inside_root(&link.join("secret.txt"), &root).is_err());
            std::fs::remove_file(&link).unwrap();
        }

        std::fs::remove_dir_all(&root).unwrap();
        std::fs::remove_dir_all(&outside).unwrap();
    }
}
