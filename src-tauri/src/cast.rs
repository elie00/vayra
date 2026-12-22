use mdns_sd::{ServiceDaemon, ServiceEvent};
use rust_cast::{
    channels::{
        media::{Media, Metadata, MovieMediaMetadata, StreamType},
        receiver::CastDeviceApp,
    },
    CastDevice, ChannelMessage,
};
use serde::Serialize;
use std::collections::HashMap;
use std::net::IpAddr;
use std::str::FromStr;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;

use crate::airplay;
use crate::cast_subs::{self, CastSub, CastSubStyle};
use crate::dlna;
use crate::roku;
use crate::stream_proxy::{ProxyState, RegisterArgs};
use crate::transcode::TranscodeProfile;

const CAST_SERVICE_TYPE: &str = "_googlecast._tcp.local.";
const HARBOR_RECEIVER_APP_ID: &str = "120F754D";
const DISCOVERY_TIMEOUT_MS: u64 = 5000;

#[derive(Debug, Clone, Serialize)]
pub struct CastDeviceInfo {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub model: Option<String>,
    pub kind: String,
    pub control_url: Option<String>,
    pub audio_only: bool,
    /// Machine-readable reason the device can be listed but not cast to
    /// (e.g. "airplay2_pairing"). None = usable.
    pub unavailable_reason: Option<String>,
}

fn needs_auto_remux(kind: &str, url: &str) -> bool {
    if kind != "chromecast" && kind != "dlna" && kind != "roku" {
        return false;
    }
    let path = url.split('?').next().unwrap_or(url).to_lowercase();
    // Streaming-friendly playlists pass through. Everything else (MP4 included,
    // because non-faststart MP4 with moov-at-end stalls the chromecast) gets
    // segmented through our HLS emitter. The HLS path uses fast transmux for
    // h264+aac sources so there's no CPU cost.
    !(path.ends_with(".m3u8") || path.ends_with(".mpd") || path.ends_with(".ts"))
}

fn detect_audio_only(name: &str, model: &Option<String>, kind: &str) -> bool {
    let n = name.to_lowercase();
    let m = model.as_deref().unwrap_or("").to_lowercase();
    let blob = format!("{n} {m}");
    let screen_hints = ["nest hub", "echo show", "tv ", " tv", "display"];
    if screen_hints.iter().any(|h| blob.contains(h)) {
        return false;
    }
    let speaker_hints = [
        "sonos", "echo dot", "echo studio", "homepod", "home pod",
        "google home mini", "google nest mini", "nest audio",
        "speaker", "soundbar", "playbar", "play:1", "play:3", "play:5",
        "era 100", "era 300", "five ",
    ];
    if speaker_hints.iter().any(|h| blob.contains(h)) {
        return true;
    }
    if kind == "chromecast" {
        let audio_models = ["chromecast audio", "nest audio", "google home mini", "nest mini"];
        return audio_models.iter().any(|h| m.contains(h));
    }
    false
}

#[derive(Clone)]
struct DlnaReloadCtx {
    host: String,
    url: String,
    title: Option<String>,
    headers: HashMap<String, String>,
    profile: Option<TranscodeProfile>,
    subtitle: Option<CastSub>,
    sub_style: Option<CastSubStyle>,
    audio_track_index: Option<u32>,
}

enum ActiveSession {
    Chromecast {
        host: String,
        port: u16,
        transport_id: String,
        session_id: String,
        media_session_id: Option<i32>,
        seek_start_sec: f64,
    },
    Dlna {
        control_url: String,
        // DLNA TVs report positions relative to the stream they were given.
        seek_start_sec: f64,
        // Present for live transcoded MPEG-TS streams so `cast_seek` can
        // re-register ffmpeg at the target timestamp instead of issuing an
        // unsupported UPnP Seek on a non-seekable live stream.
        reload: Option<Box<DlnaReloadCtx>>,
    },
    Roku {
        ecp_base: String,
        // Last launch context, kept so absolute seek can re-launch Media
        // Assistant with startMS (ECP has no seek primitive).
        url: String,
        title: Option<String>,
        content_type: Option<String>,
    },
    AirPlay {
        host: String,
        port: u16,
    },
}

static ACTIVE: Mutex<Option<ActiveSession>> = Mutex::new(None);

// The proxy/HLS session backing the current cast, so `cast_stop` can free it
// (killing any ffmpeg transcode + wiping temp segments). Without this the
// session only expired after 5 min idle via `proxy_gc_idle`, which nothing
// calls — ffmpeg kept running after "Stop Cast". Holds a cheap Arc-backed
// `ProxyState` clone plus the session id handed to the device.
static ACTIVE_PROXY: Mutex<Option<(ProxyState, String)>> = Mutex::new(None);

// Record the freshly-registered proxy session as the active one and return any
// previous session that must now be released (e.g. when switching streams
// without an explicit stop). Kept sync so no lock is held across an await.
fn swap_active_proxy(proxy: &ProxyState, session_id: &str) -> Option<(ProxyState, String)> {
    let mut guard = match ACTIVE_PROXY.lock() {
        Ok(g) => g,
        Err(_) => return None,
    };
    let previous = guard.take();
    *guard = Some((proxy.clone(), session_id.to_string()));
    match previous {
        Some((_, ref prev_id)) if prev_id == session_id => None,
        other => other,
    }
}

fn take_active_proxy() -> Option<(ProxyState, String)> {
    ACTIVE_PROXY.lock().ok().and_then(|mut g| g.take())
}

// A Chromecast connection is bound to a dedicated OS thread because `CastDevice`
// is `!Send` (rust_cast built without the `thread_safe` feature, so it uses
// `Rc` internally). Instead of tearing the connection down after every status
// tick — which meant ~1 reconnect/second during playback — we keep the socket
// open on its worker thread and dispatch closures to it over an mpsc channel.
//
// Each job borrows the live `CastDevice` and reports its result back over a
// oneshot; if the socket is dead the job's own send fails and the caller
// invalidates the cache, so the worst case degrades to the old reconnect
// behaviour (never a stale/fake status).
type CastJob = Box<dyn FnOnce(&CastDevice<'_>) + Send>;

struct ChromecastConn {
    host: String,
    port: u16,
    tx: mpsc::Sender<CastJob>,
}

impl ChromecastConn {
    // Open a fresh connection and hand it to a dedicated worker thread. The
    // handshake happens on that thread (device is `!Send`); we only return once
    // it succeeds so the cache never holds a half-open connection.
    fn open(host: &str, port: u16) -> Result<Self, String> {
        let (tx, rx) = mpsc::channel::<CastJob>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        let host_owned = host.to_string();
        std::thread::spawn(move || {
            let device = match connect_device(&host_owned, port) {
                Ok(d) => {
                    let _ = ready_tx.send(Ok(()));
                    d
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                    return;
                }
            };
            // Serve jobs until every sender is dropped (cache invalidated).
            while let Ok(job) = rx.recv() {
                job(&device);
            }
        });
        match ready_rx.recv_timeout(std::time::Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(ChromecastConn {
                host: host.to_string(),
                port,
                tx,
            }),
            Ok(Err(e)) => Err(e),
            Err(mpsc::RecvTimeoutError::Timeout) => Err("cast worker init timeout".to_string()),
            Err(mpsc::RecvTimeoutError::Disconnected) => Err("cast worker init disconnected".to_string()),
        }
    }

    // Run `f` against the live device on its worker thread. Returns `Err` if the
    // worker is gone (thread exited) so the caller can invalidate + reconnect.
    fn with_device<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&CastDevice<'_>) -> T + Send + 'static,
        T: Send + 'static,
    {
        run_cast_job(&self.tx, f)
    }
}

// Dispatch `f` to a cast worker thread over `tx` and wait for its result. A free
// function (not a `&self` method) so callers can run it against a *cloned*
// `Sender` — letting the status poller release `STATUS_CONN` before this blocks
// on the worker round-trip, so `cast_stop`/device switches never wait on an
// in-flight status read. The worker outlives the dropped cache while any sender
// clone is alive, so an in-flight job still completes.
fn run_cast_job<T, F>(tx: &mpsc::Sender<CastJob>, f: F) -> Result<T, String>
where
    F: FnOnce(&CastDevice<'_>) -> T + Send + 'static,
    T: Send + 'static,
{
    let (res_tx, res_rx) = mpsc::channel::<T>();
    let job: CastJob = Box::new(move |device| {
        let _ = res_tx.send(f(device));
    });
    tx.send(job).map_err(|_| "cast worker gone".to_string())?;
    match res_rx.recv_timeout(std::time::Duration::from_secs(5)) {
        Ok(value) => Ok(value),
        Err(mpsc::RecvTimeoutError::Timeout) => Err("cast worker timeout".to_string()),
        Err(mpsc::RecvTimeoutError::Disconnected) => Err("cast worker dropped".to_string()),
    }
}

// Live status-polling connection, reused across `cast_status` ticks. Kept
// separate from the `cast_load` receive-loop connection so playback sync and
// the stop cycle are untouched. Guarded so `cast_stop` / device switches can
// drop it (which closes the socket and ends the worker thread).
static STATUS_CONN: Mutex<Option<ChromecastConn>> = Mutex::new(None);

// Decide whether a cached connection can be reused for the requested endpoint.
// Pure so it can be unit-tested without a real device.
fn conn_matches(cached_host: &str, cached_port: u16, want_host: &str, want_port: u16) -> bool {
    cached_port == want_port && canonical_host_key(cached_host) == canonical_host_key(want_host)
}

// Drop any cached status connection (closes its socket, ends its worker).
fn drop_status_conn() {
    if let Ok(mut guard) = STATUS_CONN.lock() {
        *guard = None;
    }
}

fn parse_friendly_name(properties: &HashMap<String, String>) -> Option<String> {
    properties.get("fn").or_else(|| properties.get("n")).map(|s| s.to_string())
}

fn parse_model(properties: &HashMap<String, String>) -> Option<String> {
    ["md", "model", "am"]
        .iter()
        .filter_map(|key| properties.get(*key))
        .find(|value| !value.trim().is_empty())
        .map(|value| value.trim().to_string())
}

fn pick_address(addrs: &std::collections::HashSet<IpAddr>) -> Option<IpAddr> {
    addrs.iter().copied().find(|a| a.is_ipv4()).or_else(|| {
        addrs.iter().copied().find(|a| match a {
            IpAddr::V6(v6) => {
                let o = v6.octets();
                !(o[0] == 0xfe && (o[1] & 0xc0) == 0x80)
            }
            _ => false,
        })
    })
}

async fn discover_chromecasts() -> Vec<CastDeviceInfo> {
    tokio::task::spawn_blocking(|| -> Vec<CastDeviceInfo> {
        let Ok(daemon) = ServiceDaemon::new() else { return Vec::new() };
        let Ok(receiver) = daemon.browse(CAST_SERVICE_TYPE) else {
            return Vec::new();
        };
        let deadline = std::time::Instant::now() + Duration::from_millis(DISCOVERY_TIMEOUT_MS);
        let mut devices: HashMap<String, CastDeviceInfo> = HashMap::new();
        while std::time::Instant::now() < deadline {
            match receiver.recv_timeout(Duration::from_millis(120)) {
                Ok(ServiceEvent::ServiceResolved(info)) => {
                    let addrs = info.get_addresses();
                    let Some(addr) = pick_address(addrs) else { continue };
                    let port = info.get_port();
                    let host = addr.to_string();
                    let props_map: HashMap<String, String> = info
                        .get_properties()
                        .iter()
                        .map(|p| (p.key().to_lowercase(), p.val_str().to_string()))
                        .collect();
                    let name = parse_friendly_name(&props_map)
                        .unwrap_or_else(|| info.get_fullname().to_string());
                    let model = parse_model(&props_map);
                    let id = format!("cc-{}-{}", host, port);
                    let audio_only = detect_audio_only(&name, &model, "chromecast");
                    devices.insert(
                        id.clone(),
                        CastDeviceInfo {
                            id,
                            name,
                            host,
                            port,
                            model,
                            kind: "chromecast".into(),
                            control_url: None,
                            audio_only,
                            unavailable_reason: None,
                        },
                    );
                }
                Ok(_) => {}
                Err(_) => {}
            }
        }
        let _ = daemon.shutdown();
        devices.into_values().collect()
    })
    .await
    .unwrap_or_default()
}

async fn discover_dlna() -> Vec<CastDeviceInfo> {
    dlna::discover(DISCOVERY_TIMEOUT_MS)
        .await
        .into_iter()
        .map(|d| {
            let audio_only = detect_audio_only(&d.name, &d.model, "dlna");
            CastDeviceInfo {
                id: format!("dlna-{}", d.id),
                name: d.name,
                host: d.host,
                port: 0,
                model: d.model,
                kind: "dlna".into(),
                control_url: Some(d.control_url),
                audio_only,
                unavailable_reason: None,
            }
        })
        .collect()
}

async fn discover_roku() -> Vec<CastDeviceInfo> {
    roku::discover(DISCOVERY_TIMEOUT_MS)
        .await
        .into_iter()
        .map(|d| {
            let audio_only = detect_audio_only(&d.name, &d.model, "roku");
            let (host, port) = split_host_port(&d.host).unwrap_or_else(|| (d.host.clone(), 8060));
            CastDeviceInfo {
                id: format!("roku-{}", d.id),
                name: d.name,
                host,
                port,
                model: d.model,
                kind: "roku".into(),
                control_url: Some(d.ecp_base),
                audio_only,
                unavailable_reason: None,
            }
        })
        .collect()
}

fn split_host_port(host_str: &str) -> Option<(String, u16)> {
    let (h, p) = host_str.rsplit_once(':')?;
    let port = p.parse::<u16>().ok()?;
    Some((h.to_string(), port))
}

async fn discover_airplay() -> Vec<CastDeviceInfo> {
    airplay::discover(DISCOVERY_TIMEOUT_MS)
        .await
        .into_iter()
        .map(|d| {
            let audio_only = detect_audio_only(&d.name, &d.model, "airplay");
            CastDeviceInfo {
                id: d.id,
                name: d.name,
                host: d.host,
                port: d.port,
                model: d.model,
                kind: "airplay".into(),
                control_url: None,
                audio_only,
                unavailable_reason: d.requires_pairing.then(|| "airplay2_pairing".to_string()),
            }
        })
        .collect()
}

fn kind_priority(kind: &str) -> u8 {
    match kind {
        "chromecast" => 0,
        "airplay" => 1,
        "roku" => 2,
        "dlna" => 3,
        _ => 9,
    }
}

fn looks_like_apple(name: &str, model: &Option<String>) -> bool {
    let n = name.to_lowercase();
    let m = model.as_deref().unwrap_or("").to_lowercase();
    n.contains("apple tv") || m.contains("appletv") || m.contains("apple")
}

fn canonical_host_key(host: &str) -> String {
    let trimmed = host.trim();
    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        return ip.to_string();
    }
    if let Some(bracketed) = trimmed.strip_prefix('[') {
        if let Some(end) = bracketed.find(']') {
            if let Ok(ip) = bracketed[..end].parse::<IpAddr>() {
                return ip.to_string();
            }
        }
    }
    if let Some((hostname, port)) = trimmed.rsplit_once(':') {
        if port.parse::<u16>().is_ok() && !hostname.is_empty() {
            return hostname.trim_matches(['[', ']']).to_lowercase();
        }
    }
    trimmed.to_lowercase()
}

fn dedupe_by_host(devices: Vec<CastDeviceInfo>) -> Vec<CastDeviceInfo> {
    use std::collections::hash_map::Entry;
    let mut by_host: HashMap<String, CastDeviceInfo> = HashMap::new();
    for d in devices {
        let host_key = canonical_host_key(&d.host);
        match by_host.entry(host_key) {
            Entry::Vacant(slot) => {
                slot.insert(d);
            }
            Entry::Occupied(mut slot) => {
                let existing = slot.get();
                // A usable entry always beats one that can't be cast to
                // (e.g. AirPlay 2 pairing-required), whatever the kind priority.
                let d_usable = d.unavailable_reason.is_none();
                let existing_usable = existing.unavailable_reason.is_none();
                if d_usable != existing_usable {
                    if d_usable {
                        slot.insert(d);
                    }
                    continue;
                }
                let pair = (existing.kind.as_str(), d.kind.as_str());
                let apple = looks_like_apple(&d.name, &d.model)
                    || looks_like_apple(&existing.name, &existing.model);
                let dlna_wins_airplay = matches!(pair, ("airplay", "dlna") | ("dlna", "airplay"))
                    && !apple;
                if dlna_wins_airplay {
                    if d.kind == "dlna" {
                        slot.insert(d);
                    }
                } else if kind_priority(&d.kind) < kind_priority(&existing.kind) {
                    slot.insert(d);
                }
            }
        }
    }
    by_host.into_values().collect()
}

#[tauri::command]
pub async fn cast_discover() -> Result<Vec<CastDeviceInfo>, String> {
    let (cc, dl, rk, ap) = tokio::join!(
        discover_chromecasts(),
        discover_dlna(),
        discover_roku(),
        discover_airplay(),
    );
    let merged: Vec<CastDeviceInfo> =
        cc.into_iter().chain(dl).chain(rk).chain(ap).collect();
    let mut out = dedupe_by_host(merged);
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(out)
}

fn connect_device_once<'a>(host: &str, port: u16) -> Result<CastDevice<'a>, String> {
    let device = CastDevice::connect_without_host_verification(host.to_string(), port)
        .map_err(|e| format!("connect: {e}"))?;
    device.connection.connect("receiver-0".to_string()).map_err(|e| format!("connect ns: {e}"))?;
    device.heartbeat.ping().map_err(|e| format!("heartbeat: {e}"))?;
    Ok(device)
}

fn humanize_cast_error(err: &str) -> String {
    let lower = err.to_lowercase();
    if lower.contains("unexpected end of file") || lower.contains("connection reset") {
        return "Device dropped the connection. It may be busy with another app, asleep, or another phone is already casting to it. Wake the screen, stop other casts, and try again.".to_string();
    }
    if lower.contains("timed out") || lower.contains("os error 10060") {
        return "Couldn't reach the device. Check it's on the same Wi-Fi as your computer.".to_string();
    }
    if lower.contains("connection refused") {
        return "Device refused the connection. Try restarting it.".to_string();
    }
    if lower.contains("certificate") || lower.contains("tls") {
        return "Secure handshake failed. Make sure the TV is on the same network, and update its firmware if this keeps happening.".to_string();
    }
    err.to_string()
}

fn connect_device<'a>(host: &str, port: u16) -> Result<CastDevice<'a>, String> {
    match connect_device_once(host, port) {
        Ok(d) => Ok(d),
        Err(e1) => {
            eprintln!("[harbor::cast] connect attempt 1 failed: {} (retrying once)", e1);
            std::thread::sleep(Duration::from_millis(500));
            match connect_device_once(host, port) {
                Ok(d) => Ok(d),
                Err(e2) => Err(humanize_cast_error(&e2)),
            }
        }
    }
}

fn launch_harbor_receiver<'a>(device: &CastDevice<'a>) -> Result<(String, String), String> {
    launch_receiver_app(device, HARBOR_RECEIVER_APP_ID)
}

fn launch_receiver_app<'a>(device: &CastDevice<'a>, app_id: &str) -> Result<(String, String), String> {
    let app = CastDeviceApp::from_str(app_id)
        .map_err(|_| "invalid receiver app id".to_string())?;
    let session = device.receiver.launch_app(&app).map_err(|e| format!("launch: {e}"))?;
    let transport_id = session.transport_id.clone();
    let session_id = session.session_id.clone();
    if transport_id.is_empty() || session_id.is_empty() {
        return Err("Receiver did not return session info".into());
    }
    device
        .connection
        .connect(transport_id.clone())
        .map_err(|e| format!("connect transport: {e}"))?;
    Ok((transport_id, session_id))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // commande Tauri : tous les champs viennent du front
pub async fn cast_load(
    proxy_state: tauri::State<'_, ProxyState>,
    host: String,
    port: u16,
    url: String,
    title: Option<String>,
    poster: Option<String>,
    content_type: Option<String>,
    start_time_sec: Option<f64>,
    kind: Option<String>,
    control_url: Option<String>,
    headers: Option<std::collections::HashMap<String, String>>,
    transcode: Option<bool>,
    profile: Option<TranscodeProfile>,
    subtitle: Option<CastSub>,
    sub_style: Option<CastSubStyle>,
    audio_track_index: Option<u32>,
) -> Result<(), String> {
    let kind_str = kind.unwrap_or_else(|| "chromecast".into());
    let req_headers = headers.unwrap_or_default();
    let burn_sub = match subtitle {
        Some(ref s) if !s.off => {
            let style = sub_style.clone().unwrap_or_default();
            let seek = start_time_sec.unwrap_or(0.0).max(0.0);
            cast_subs::prepare(s, &style, &url, &req_headers, seek).await
        }
        _ => None,
    };
    if let Some(ref prepared) = burn_sub {
        eprintln!(
            "[harbor::cast] burning subtitle into transcode: {}",
            prepared.path.display(),
        );
    }
    // Auto-remux to MPEGTS for chromecast/dlna casts of MP4/MKV. This is the
    // ONLY way to reliably stream non-faststart MP4s and MKV through these
    // receivers — same approach Plex/Jellyfin/Stremio use. ffmpeg copy mode
    // is line-rate (no re-encoding) and produces a streaming-friendly container.
    let url_needs_remux = needs_auto_remux(&kind_str, &url);
    let ffmpeg_available = crate::transcode::ffmpeg_present();
    let ffmpeg_path = crate::transcode::locate_ffmpeg();
    let url_path_lc = url.split('?').next().unwrap_or(&url).to_lowercase();
    let already_streaming = url_path_lc.ends_with(".m3u8")
        || url_path_lc.ends_with(".mpd")
        || url_path_lc.ends_with(".ts");
    let roku_force_transcode = kind_str == "roku" && ffmpeg_available && !already_streaming;
    eprintln!(
        "[harbor::cast] remux probe v3: kind={} url_match={} ffmpeg_present={} ffmpeg_path={:?} roku_force={} already_streaming={}",
        kind_str, url_needs_remux, ffmpeg_available, ffmpeg_path, roku_force_transcode, already_streaming,
    );
    let auto_remux = (url_needs_remux && ffmpeg_available) || roku_force_transcode;
    let do_transcode = transcode.unwrap_or(false) || auto_remux || burn_sub.is_some();
    eprintln!(
        "[harbor::cast] load kind={} host={} port={} transcode={} (auto_remux={} burn_sub={}) src={}",
        kind_str, host, port, do_transcode, auto_remux, burn_sub.is_some(), url,
    );
    // When auto_remux fires (and the frontend didn't pass a re-encode profile),
    // use copy mode so we just remux to MPEGTS at line rate — no CPU cost.
    let effective_profile = profile.or(if auto_remux {
        Some(crate::transcode::TranscodeProfile {
            max_height: 1080,
            force_h264: false,
            force_aac: false,
            force_stereo: false,
            max_video_kbps: None,
        })
    } else {
        None
    });
    let burn_sub_path = burn_sub.as_ref().map(|p| p.path.to_string_lossy().to_string());
    let burn_sub_style = burn_sub.as_ref().map(|p| p.force_style.clone());
    let proxied = proxy_state
        .register_cast(RegisterArgs {
            url: url.clone(),
            headers: req_headers.clone(),
            transcode: do_transcode,
            profile: effective_profile.clone(),
            target_host: Some(host.clone()),
            start_time_sec,
            burn_sub_path,
            burn_sub_style,
            prefer_mpegts: kind_str == "dlna",
            audio_track_index,
        })
        .await;
    eprintln!("[harbor::cast] proxied URL for device: {}", proxied.url);
    // Track this session so cast_stop can free it; release the previous one if
    // we're switching streams without an explicit stop.
    if let Some((prev_proxy, prev_id)) = swap_active_proxy(&proxy_state, &proxied.session_id) {
        prev_proxy.release(&prev_id).await;
    }
    let starts_at_sec = proxied.starts_at_sec;
    let cast_url = proxied.url;
    if kind_str == "dlna" {
        let cu = control_url.ok_or_else(|| "DLNA device missing control_url".to_string())?;
        let ct = if do_transcode {
            Some("video/mp2t".to_string())
        } else {
            content_type.clone()
        };
        // A stream already cut at the start must not be seeked again on the TV.
        let tv_start = if starts_at_sec > 0.0 { None } else { start_time_sec };
        dlna::load(cu.clone(), cast_url, title.clone(), tv_start, ct, do_transcode).await?;
        let reload = do_transcode.then(|| {
            Box::new(DlnaReloadCtx {
                host: host.clone(),
                url,
                title,
                headers: req_headers,
                profile: effective_profile,
                subtitle,
                sub_style,
                audio_track_index,
            })
        });
        let mut active = ACTIVE.lock().map_err(|e| format!("lock: {e}"))?;
        *active = Some(ActiveSession::Dlna {
            control_url: cu,
            seek_start_sec: starts_at_sec,
            reload,
        });
        return Ok(());
    }
    if kind_str == "roku" {
        let ecp = control_url.ok_or_else(|| "Roku device missing ecp_base".to_string())?;
        let ct = if do_transcode {
            Some("application/x-mpegURL".to_string())
        } else {
            content_type.clone()
        };
        roku::load(ecp.clone(), cast_url.clone(), title.clone(), ct.clone(), start_time_sec).await?;
        let mut active = ACTIVE.lock().map_err(|e| format!("lock: {e}"))?;
        *active = Some(ActiveSession::Roku {
            ecp_base: ecp,
            url: cast_url,
            title,
            content_type: ct,
        });
        return Ok(());
    }
    if kind_str == "airplay" {
        airplay::load(host.clone(), port, cast_url, start_time_sec).await?;
        let mut active = ACTIVE.lock().map_err(|e| format!("lock: {e}"))?;
        *active = Some(ActiveSession::AirPlay { host, port });
        return Ok(());
    }
    cast_load_chromecast(
        host,
        port,
        cast_url,
        title,
        poster,
        start_time_sec,
        starts_at_sec,
    )
    .await
}

/// Computes `(load_current_time, seek_start_sec)` for a Chromecast session.
///
/// When the proxy/transcoder already trimmed the stream starting at `proxy_starts_at_sec`,
/// Chromecast starts at `0.0` of the trimmed stream and VAYRA translates status/seek
/// positions by `proxy_starts_at_sec`. When the stream is uncut (`proxy_starts_at_sec == 0.0`),
/// Chromecast seeks itself via `current_time` and `seek_start_sec` stays `0.0` so status and
/// seek never double-count the initial start offset.
fn chromecast_load_timing(
    is_hls: bool,
    requested_start_sec: f64,
    proxy_starts_at_sec: f64,
) -> (f64, f64) {
    if proxy_starts_at_sec > 0.0 {
        return (0.0, proxy_starts_at_sec);
    }
    let current_time = if !is_hls && requested_start_sec > 0.5 {
        requested_start_sec
    } else {
        0.0
    };
    (current_time, 0.0)
}

async fn cast_load_chromecast(
    host: String,
    port: u16,
    stream_url: String,
    title: Option<String>,
    poster: Option<String>,
    start_time_sec: Option<f64>,
    proxy_starts_at_sec: f64,
) -> Result<(), String> {
    // A new load means a new receiver session (possibly a different device), so
    // any cached status connection is stale — drop it and let the next
    // `cast_status` tick open a fresh one against the new session.
    drop_status_conn();
    // Tear down any prior session's receiver app before starting a new one.
    {
        let prior = {
            let active = ACTIVE.lock().map_err(|e| format!("lock: {e}"))?;
            match active.as_ref() {
                Some(ActiveSession::Chromecast { host, port, session_id, .. }) => {
                    Some((host.clone(), *port, session_id.clone()))
                }
                _ => None,
            }
        };
        if let Some((h, p, sid)) = prior {
            let _ = tokio::task::spawn_blocking(move || {
                if let Ok(d) = connect_device(&h, p) {
                    let _ = d.receiver.stop_app(&sid);
                }
            })
            .await;
        }
    }

    let host_clone = host.clone();
    let stream_url_clone = stream_url.clone();
    let title_clone = title.clone();
    let poster_clone = poster.clone();
    let start = start_time_sec.unwrap_or(0.0);
    let is_hls_outer = stream_url.to_lowercase().contains("/cast/hls/")
        || stream_url.to_lowercase().contains(".m3u8");
    let (load_current_time, effective_seek_start) =
        chromecast_load_timing(is_hls_outer, start, proxy_starts_at_sec);
    let (result_tx, result_rx) =
        tokio::sync::oneshot::channel::<Result<(String, String, Option<i32>), String>>();

    std::thread::spawn(move || {
        let device = match connect_device(&host_clone, port) {
            Ok(d) => d,
            Err(e) => {
                eprintln!("[harbor::cast] connect err: {}", e);
                let _ = result_tx.send(Err(e));
                return;
            }
        };
        eprintln!("[harbor::cast] connected to {}:{}", host_clone, port);
        let (transport_id, session_id) = match launch_harbor_receiver(&device) {
            Ok(t) => t,
            Err(e) => {
                let _ = result_tx.send(Err(e));
                return;
            }
        };
        eprintln!(
            "[harbor::cast] Harbor receiver launched (transport={}, session={})",
            transport_id, session_id,
        );
        let metadata = MovieMediaMetadata {
            title: title_clone.clone(),
            subtitle: None,
            studio: None,
            release_date: None,
            images: poster_clone
                .as_ref()
                .map(|p| vec![rust_cast::channels::media::Image::new(p.clone())])
                .unwrap_or_default(),
        };
        let content_type = if stream_url_clone.to_lowercase().contains(".m3u8") {
            "application/x-mpegURL"
        } else if stream_url_clone.to_lowercase().contains(".ts") {
            "video/mp2t"
        } else {
            "video/mp4"
        };
        eprintln!(
            "[harbor::cast] sending LOAD: url={} ct={} time={:.1}",
            stream_url_clone, content_type, start,
        );
        let media = Media {
            content_id: stream_url_clone.clone(),
            content_type: content_type.to_string(),
            stream_type: StreamType::Buffered,
            duration: None,
            metadata: Some(Metadata::Movie(metadata)),
        };
        let load_opts = rust_cast::channels::media::LoadOptions {
            current_time: load_current_time,
            autoplay: true,
        };
        let status = match device
            .media
            .load_with_opts(&transport_id, &session_id, &media, load_opts)
        {
            Ok(s) => s,
            Err(e) => {
                eprintln!("[harbor::cast] LOAD failed: {}", e);
                let _ = result_tx.send(Err(format!("load: {e}")));
                return;
            }
        };
        let media_session_id = status.entries.first().map(|e| e.media_session_id);
        eprintln!("[harbor::cast] LOAD ok msid={:?}", media_session_id);
        let _ = result_tx.send(Ok((transport_id.clone(), session_id.clone(), media_session_id)));

        eprintln!("[harbor::cast] receive loop entering for {}:{}", host_clone, port);
        loop {
            match device.receive() {
                Ok(rust_cast::ChannelMessage::Heartbeat(_)) => {
                    if let Err(e) = device.heartbeat.pong() {
                        eprintln!("[harbor::cast] pong failed for {}:{}: {e}", host_clone, port);
                        return;
                    }
                }
                Ok(rust_cast::ChannelMessage::Connection(msg)) => {
                    eprintln!("[harbor::cast] connection msg: {:?}", msg);
                }
                Ok(_) => {}
                Err(e) => {
                    eprintln!("[harbor::cast] receive loop ended for {}:{}: {e}", host_clone, port);
                    return;
                }
            }
        }
    });

    let (transport_id, session_id, msid) = result_rx
        .await
        .map_err(|e| format!("cast result channel: {e}"))??;

    let mut active = ACTIVE.lock().map_err(|e| format!("lock: {e}"))?;
    *active = Some(ActiveSession::Chromecast {
        host,
        port,
        transport_id,
        session_id,
        media_session_id: msid,
        seek_start_sec: effective_seek_start,
    });
    Ok(())
}

fn snapshot_chromecast() -> Result<(String, u16, String, Option<i32>, f64), String> {
    let active = ACTIVE.lock().map_err(|e| format!("lock: {e}"))?;
    match active.as_ref() {
        Some(ActiveSession::Chromecast {
            host,
            port,
            transport_id,
            media_session_id,
            seek_start_sec,
            ..
        }) => Ok((
            host.clone(),
            *port,
            transport_id.clone(),
            *media_session_id,
            *seek_start_sec,
        )),
        _ => Err("No active Chromecast session".into()),
    }
}

fn snapshot_dlna() -> Option<String> {
    snapshot_dlna_with_start().map(|(control_url, _)| control_url)
}

fn snapshot_dlna_with_start() -> Option<(String, f64)> {
    let active = ACTIVE.lock().ok()?;
    if let Some(ActiveSession::Dlna { control_url, seek_start_sec, .. }) = active.as_ref() {
        Some((control_url.clone(), *seek_start_sec))
    } else {
        None
    }
}

fn snapshot_dlna_reload() -> Option<(String, f64, Option<Box<DlnaReloadCtx>>)> {
    let active = ACTIVE.lock().ok()?;
    if let Some(ActiveSession::Dlna { control_url, seek_start_sec, reload }) = active.as_ref() {
        Some((control_url.clone(), *seek_start_sec, reload.clone()))
    } else {
        None
    }
}

fn snapshot_roku() -> Option<String> {
    let active = ACTIVE.lock().ok()?;
    if let Some(ActiveSession::Roku { ecp_base, .. }) = active.as_ref() {
        Some(ecp_base.clone())
    } else {
        None
    }
}

fn snapshot_roku_ctx() -> Option<(String, String, Option<String>, Option<String>)> {
    let active = ACTIVE.lock().ok()?;
    if let Some(ActiveSession::Roku { ecp_base, url, title, content_type }) = active.as_ref() {
        Some((ecp_base.clone(), url.clone(), title.clone(), content_type.clone()))
    } else {
        None
    }
}

fn snapshot_airplay() -> Option<(String, u16)> {
    let active = ACTIVE.lock().ok()?;
    if let Some(ActiveSession::AirPlay { host, port }) = active.as_ref() {
        Some((host.clone(), *port))
    } else {
        None
    }
}

#[tauri::command]
pub async fn cast_play() -> Result<(), String> {
    if let Some(cu) = snapshot_dlna() {
        return dlna::play(cu).await;
    }
    if let Some(ecp) = snapshot_roku() {
        return roku::play(ecp).await;
    }
    if let Some((h, p)) = snapshot_airplay() {
        return airplay::play(h, p).await;
    }
    let (host, port, transport_id, msid, _seek_start) = snapshot_chromecast()?;
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let device = connect_device(&host, port)?;
        device.connection.connect(transport_id.clone()).map_err(|e| format!("{e}"))?;
        let msid = msid.ok_or("no media session")?;
        device.media.play(&transport_id, msid).map_err(|e| format!("play: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

#[tauri::command]
pub async fn cast_pause() -> Result<(), String> {
    if let Some(cu) = snapshot_dlna() {
        return dlna::pause(cu).await;
    }
    if let Some(ecp) = snapshot_roku() {
        return roku::pause(ecp).await;
    }
    if let Some((h, p)) = snapshot_airplay() {
        return airplay::pause(h, p).await;
    }
    let (host, port, transport_id, msid, _seek_start) = snapshot_chromecast()?;
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let device = connect_device(&host, port)?;
        device.connection.connect(transport_id.clone()).map_err(|e| format!("{e}"))?;
        let msid = msid.ok_or("no media session")?;
        device.media.pause(&transport_id, msid).map_err(|e| format!("pause: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

#[tauri::command]
pub async fn cast_seek(
    proxy_state: tauri::State<'_, ProxyState>,
    sec: f64,
) -> Result<(), String> {
    if let Some((cu, seek_start, reload)) = snapshot_dlna_reload() {
        if let Some(ctx) = reload {
            let target = sec.max(0.0);
            let burn_sub = match ctx.subtitle {
                Some(ref s) if !s.off => {
                    let style = ctx.sub_style.clone().unwrap_or_default();
                    cast_subs::prepare(s, &style, &ctx.url, &ctx.headers, target).await
                }
                _ => None,
            };
            let burn_sub_path = burn_sub.as_ref().map(|p| p.path.to_string_lossy().to_string());
            let burn_sub_style = burn_sub.as_ref().map(|p| p.force_style.clone());
            let proxied = proxy_state
                .register_cast(RegisterArgs {
                    url: ctx.url.clone(),
                    headers: ctx.headers.clone(),
                    transcode: true,
                    profile: ctx.profile.clone(),
                    target_host: Some(ctx.host.clone()),
                    start_time_sec: Some(target),
                    burn_sub_path,
                    burn_sub_style,
                    prefer_mpegts: true,
                    audio_track_index: ctx.audio_track_index,
                })
                .await;
            if let Some((prev_proxy, prev_id)) = swap_active_proxy(&proxy_state, &proxied.session_id) {
                prev_proxy.release(&prev_id).await;
            }
            dlna::load(
                cu.clone(),
                proxied.url,
                ctx.title.clone(),
                None,
                Some("video/mp2t".to_string()),
                true,
            )
            .await?;
            if let Ok(mut active) = ACTIVE.lock() {
                *active = Some(ActiveSession::Dlna {
                    control_url: cu,
                    seek_start_sec: proxied.starts_at_sec,
                    reload: Some(ctx),
                });
            }
            return Ok(());
        }
        return dlna::seek(cu, (sec - seek_start).max(0.0)).await;
    }
    if let Some((ecp, url, title, ct)) = snapshot_roku_ctx() {
        return roku::seek(ecp, url, title, ct, sec).await;
    }
    if let Some((h, p)) = snapshot_airplay() {
        return airplay::seek(h, p, sec).await;
    }
    let (host, port, transport_id, msid, seek_start) = snapshot_chromecast()?;
    let cast_relative = (sec - seek_start).max(0.0);
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let device = connect_device(&host, port)?;
        device.connection.connect(transport_id.clone()).map_err(|e| format!("{e}"))?;
        let msid = msid.ok_or("no media session")?;
        device
            .media
            .seek(&transport_id, msid, Some(cast_relative as f32), None)
            .map_err(|e| format!("seek: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

#[tauri::command]
pub async fn cast_set_volume(level: f64) -> Result<(), String> {
    let level = level.clamp(0.0, 1.0);
    if let Some(cu) = snapshot_dlna() {
        return dlna::set_volume(cu, level).await;
    }
    if snapshot_roku().is_some() {
        return Err("Roku ECP only supports volume steps, not absolute volume".into());
    }
    if snapshot_airplay().is_some() {
        return Err("Legacy AirPlay video has no volume control".into());
    }
    let (host, port, _transport_id, _msid, _seek_start) = snapshot_chromecast()?;
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let device = connect_device(&host, port)?;
        device
            .receiver
            .set_volume(level as f32)
            .map_err(|e| format!("set volume: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

#[tauri::command]
pub async fn cast_volume_step(up: bool) -> Result<(), String> {
    if let Some(cu) = snapshot_dlna() {
        return dlna::volume_step(cu, up).await;
    }
    if let Some(ecp) = snapshot_roku() {
        return roku::volume_step(ecp, up).await;
    }
    if snapshot_airplay().is_some() {
        return Err("Legacy AirPlay video has no volume control".into());
    }
    let (host, port, _transport_id, _msid, _seek_start) = snapshot_chromecast()?;
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let device = connect_device(&host, port)?;
        let status = device.receiver.get_status().map_err(|e| format!("get status: {e}"))?;
        let current = status.volume.level.unwrap_or(0.5);
        let next = (current + if up { 0.05 } else { -0.05 }).clamp(0.0, 1.0);
        device
            .receiver
            .set_volume(next)
            .map_err(|e| format!("set volume: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

#[tauri::command]
pub async fn cast_stop() -> Result<(), String> {
    let session = {
        let mut active = ACTIVE.lock().map_err(|e| format!("lock: {e}"))?;
        active.take()
    };
    // Free the proxy/HLS session backing this cast: kills any ffmpeg transcode
    // and deletes its temp segments instead of leaking them until idle GC.
    if let Some((proxy, id)) = take_active_proxy() {
        proxy.release(&id).await;
    }
    // Close the cached status-polling connection so we don't keep a socket (and
    // its worker thread) open against a device we're no longer casting to.
    drop_status_conn();
    cast_subs::cleanup();
    match session {
        Some(ActiveSession::Dlna { control_url, .. }) => dlna::stop(control_url).await,
        Some(ActiveSession::Roku { ecp_base, .. }) => roku::stop(ecp_base).await,
        Some(ActiveSession::AirPlay { host, port }) => airplay::stop(host, port).await,
        Some(ActiveSession::Chromecast { host, port, session_id, .. }) => {
            tokio::task::spawn_blocking(move || -> Result<(), String> {
                if let Ok(device) = connect_device(&host, port) {
                    let _ = device.receiver.stop_app(&session_id);
                }
                Ok(())
            })
            .await
            .map_err(|e| format!("join: {e}"))?
        }
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn cast_status() -> Result<Option<CastStatus>, String> {
    if let Some((cu, seek_start)) = snapshot_dlna_with_start() {
        let s = dlna::status(cu).await.ok();
        return Ok(s.map(|x| CastStatus {
            position_sec: x.position_sec + seek_start,
            player_state: normalize_player_state(&x.player_state),
            connected: true,
        }));
    }
    if let Some(ecp) = snapshot_roku() {
        return Ok(roku::status(&ecp).await.ok().map(|s| CastStatus {
            position_sec: s.position_sec,
            player_state: normalize_player_state(&s.player_state),
            connected: !s.error,
        }));
    }
    if let Some((h, p)) = snapshot_airplay() {
        let s = airplay::status(h, p).await.ok();
        return Ok(s.map(|(pos, state)| CastStatus {
            position_sec: pos,
            player_state: normalize_player_state(&state),
            connected: true,
        }));
    }
    let snap = match snapshot_chromecast() {
        Ok(s) => s,
        Err(_) => return Ok(None),
    };
    let (host, port, transport_id, msid, seek_start) = snap;
    tokio::task::spawn_blocking(move || -> Result<Option<CastStatus>, String> {
        cached_chromecast_status(&host, port, &transport_id, msid, seek_start).map(Some)
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

// Read the media status over a device connection. Any transport/socket error
// bubbles up as `Err` so the caller can tell a dead connection from a device
// that simply has no media entry yet (which yields the UNKNOWN sentinel).
fn read_chromecast_status(
    device: &CastDevice<'_>,
    transport_id: &str,
    msid: Option<i32>,
    seek_start: f64,
) -> Result<CastStatus, String> {
    device
        .connection
        .connect(transport_id.to_string())
        .map_err(|e| format!("connect transport: {e}"))?;
    if let Some(msid) = msid {
        let status = device
            .media
            .get_status(transport_id, Some(msid))
            .map_err(|e| format!("get status: {e}"))?;
        if let Some(entry) = status.entries.first() {
            let raw_state = format!("{:?}", entry.player_state);
            let cast_pos = entry.current_time.map(|v| v as f64).unwrap_or(0.0);
            return Ok(CastStatus {
                position_sec: cast_pos + seek_start,
                player_state: normalize_player_state(&raw_state),
                connected: true,
            });
        }
    }
    Ok(CastStatus {
        position_sec: 0.0,
        player_state: "UNKNOWN".to_string(),
        connected: true,
    })
}

// Reuse the cached status connection if it targets this device; on any failure
// (dead socket, missing/mismatched cache) drop it and reconnect exactly once.
// The worst case is therefore equivalent to the old always-reconnect path —
// a fresh status read — never a stale or fabricated result. Blocking; call
// from within `spawn_blocking`.
fn cached_chromecast_status(
    host: &str,
    port: u16,
    transport_id: &str,
    msid: Option<i32>,
    seek_start: f64,
) -> Result<CastStatus, String> {
    let tid = transport_id.to_string();

    // Fast path: reuse an existing, matching, live connection. Snapshot the
    // worker's sender under the lock, then release STATUS_CONN *before* the
    // blocking round-trip — so a concurrent cast_stop / device switch can drop
    // the cache without waiting on this in-flight status read. The cloned sender
    // keeps the worker alive for the duration of this job.
    let cached_tx = {
        let guard = STATUS_CONN.lock().map_err(|e| format!("lock: {e}"))?;
        guard
            .as_ref()
            .filter(|conn| conn_matches(&conn.host, conn.port, host, port))
            .map(|conn| conn.tx.clone())
    };
    if let Some(tx) = cached_tx {
        let tid_job = tid.clone();
        let outcome = run_cast_job(&tx, move |device| {
            read_chromecast_status(device, &tid_job, msid, seek_start)
        });
        // Worker alive and read succeeded: reuse. Any other outcome (a
        // socket/transport error, or a dead worker thread) falls through and
        // reconnects below.
        if let Ok(Ok(status)) = outcome {
            return Ok(status);
        }
    }

    // Slow path: (re)establish a connection, cache it, and read once.
    drop_status_conn();
    let conn = ChromecastConn::open(host, port)?;
    let tid_job = tid.clone();
    let status = conn
        .with_device(move |device| read_chromecast_status(device, &tid_job, msid, seek_start))
        .map_err(|e| format!("cast worker: {e}"))??;
    if let Ok(mut guard) = STATUS_CONN.lock() {
        *guard = Some(conn);
    }
    Ok(status)
}

#[derive(Debug, Clone, Serialize)]
pub struct CastStatus {
    pub position_sec: f64,
    pub player_state: String,
    pub connected: bool,
}

fn normalize_player_state(raw: &str) -> String {
    let up = raw.trim().to_uppercase();
    if up.ends_with("TRANSITIONING") {
        return "BUFFERING".to_string();
    }
    match up.as_str() {
        "PLAY" | "PLAYING" => "PLAYING",
        "PAUSE" | "PAUSED" | "PAUSED_PLAYBACK" | "PAUSED_RECORDING" => "PAUSED",
        "BUFFER" | "BUFFERING" | "STARTUP" => "BUFFERING",
        "STOP" | "STOPPED" | "IDLE" | "NO_MEDIA_PRESENT" => "IDLE",
        _ => return up,
    }
    .to_string()
}

#[allow(dead_code)]
fn drain_briefly(device: &CastDevice<'_>, ms: u64) {
    let deadline = std::time::Instant::now() + Duration::from_millis(ms);
    while std::time::Instant::now() < deadline {
        match device.receive() {
            Ok(ChannelMessage::Heartbeat(_)) => {}
            Ok(ChannelMessage::Receiver(_)) => {}
            Ok(ChannelMessage::Connection(_)) => {}
            Ok(ChannelMessage::Media(_)) => {}
            Ok(_) => {}
            Err(_) => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(kind: &str, unavailable_reason: Option<&str>) -> CastDeviceInfo {
        CastDeviceInfo {
            id: kind.into(),
            name: "Living room".into(),
            host: "192.0.2.10".into(),
            port: 8009,
            model: None,
            kind: kind.into(),
            control_url: None,
            audio_only: false,
            unavailable_reason: unavailable_reason.map(str::to_owned),
        }
    }

    #[test]
    fn dedupe_prefers_usable_protocol_over_pairing_required_airplay() {
        let devices = dedupe_by_host(vec![
            device("airplay", Some("airplay2_pairing")),
            device("dlna", None),
        ]);
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].kind, "dlna");
        assert!(devices[0].unavailable_reason.is_none());
    }

    #[test]
    fn unavailable_entry_is_kept_when_it_is_the_only_protocol() {
        let devices = dedupe_by_host(vec![device("airplay", Some("airplay2_pairing"))]);
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].unavailable_reason.as_deref(), Some("airplay2_pairing"));
    }

    #[test]
    fn cast_model_prefers_md_and_ignores_empty_values() {
        let properties = HashMap::from([
            ("md".to_string(), "  ".to_string()),
            ("model".to_string(), "G454V".to_string()),
            ("am".to_string(), "fallback".to_string()),
        ]);
        assert_eq!(parse_model(&properties).as_deref(), Some("G454V"));
    }

    #[test]
    fn cast_model_accepts_airplay_style_am_fallback() {
        let properties = HashMap::from([("am".to_string(), "Google TV Streamer".to_string())]);
        assert_eq!(parse_model(&properties).as_deref(), Some("Google TV Streamer"));
    }

    #[test]
    fn dedupe_keeps_distinct_ipv6_devices() {
        let mut first = device("chromecast", None);
        first.host = "2001:db8::10".into();
        let mut second = device("dlna", None);
        second.host = "2001:db8::20".into();
        assert_eq!(dedupe_by_host(vec![first, second]).len(), 2);
    }

    #[test]
    fn conn_matches_same_endpoint_reuses() {
        assert!(conn_matches("192.0.2.10", 8009, "192.0.2.10", 8009));
    }

    #[test]
    fn conn_matches_rejects_different_host_or_port() {
        assert!(!conn_matches("192.0.2.10", 8009, "192.0.2.11", 8009));
        assert!(!conn_matches("192.0.2.10", 8009, "192.0.2.10", 8010));
    }

    #[test]
    fn conn_matches_normalizes_host_form() {
        // Same device expressed with a port suffix / bracketed IPv6 must still
        // count as a cache hit so playback doesn't reconnect every tick.
        assert!(conn_matches("[2001:db8::10]:8009", 8009, "2001:db8::10", 8009));
    }

    #[test]
    fn normalizes_lg_transitioning_to_buffering() {
        assert_eq!(normalize_player_state("LG_TRANSITIONING"), "BUFFERING");
        assert_eq!(normalize_player_state("TRANSITIONING"), "BUFFERING");
        assert_eq!(normalize_player_state("PLAYING"), "PLAYING");
        assert_eq!(normalize_player_state("PAUSED_PLAYBACK"), "PAUSED");
    }

    #[test]
    fn dedupe_normalizes_bracketed_and_port_qualified_hosts() {
        let mut first = device("chromecast", None);
        first.host = "[2001:db8::10]:8009".into();
        let mut second = device("dlna", None);
        second.host = "2001:db8::10".into();
        let devices = dedupe_by_host(vec![first, second]);
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].kind, "chromecast");
    }

    #[test]
    fn chromecast_non_hls_avoids_double_start_offset() {
        let (load_current_time, seek_start) = chromecast_load_timing(false, 600.0, 0.0);
        assert!((load_current_time - 600.0).abs() < 1e-6);
        assert!((seek_start - 0.0).abs() < 1e-6);
        // Chromecast reports 605.0 (600 + 5s elapsed) -> status position stays 605.0, not 1205.0
        let reported = 605.0 + seek_start;
        assert!((reported - 605.0).abs() < 1e-6);
        // Seeking to 900.0 sends 900.0 directly, not 300.0
        let cast_relative = (900.0 - seek_start).max(0.0);
        assert!((cast_relative - 900.0).abs() < 1e-6);
    }

    #[test]
    fn chromecast_transcoded_hls_applies_proxy_cut_offset() {
        let (load_current_time, seek_start) = chromecast_load_timing(true, 600.0, 600.0);
        assert!((load_current_time - 0.0).abs() < 1e-6);
        assert!((seek_start - 600.0).abs() < 1e-6);
        // Chromecast plays from 0.0 of cut stream; at 5s elapsed, reported position is 605.0
        let reported = 5.0 + seek_start;
        assert!((reported - 605.0).abs() < 1e-6);
        // Seeking to 900.0 translates to 300.0 in the cut stream
        let cast_relative = (900.0 - seek_start).max(0.0);
        assert!((cast_relative - 300.0).abs() < 1e-6);
    }
}
