use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::transcode::TranscodeProfile;

const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const SEGMENT_WAIT_MAX: Duration = Duration::from_secs(20);
const SEGMENT_POLL_INTERVAL: Duration = Duration::from_millis(150);

#[derive(Clone, Debug)]
struct Probe {
    duration_sec: f64,
    video_codec: String,
    audio_codec: String,
    width: u32,
    height: u32,
    fps: f64,
    video_bitrate: u64,
}

struct HlsSession {
    probe: Probe,
    output_max_height: u32,
    temp_dir: PathBuf,
    last_access: std::sync::Mutex<Instant>,
    _ffmpeg_kill: Arc<KillHandle>,
}

fn touch(session: &HlsSession) {
    if let Ok(mut t) = session.last_access.lock() {
        *t = Instant::now();
    }
}

struct KillHandle {
    pid: std::sync::Mutex<Option<u32>>,
    temp_dir: PathBuf,
}

impl Drop for KillHandle {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.pid.lock() {
            if let Some(pid) = guard.take() {
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    let _ = std::process::Command::new("taskkill")
                        .arg("/F")
                        .arg("/T")
                        .arg("/PID")
                        .arg(pid.to_string())
                        .stdout(std::process::Stdio::null())
                        .stderr(std::process::Stdio::null())
                        .creation_flags(0x0800_0000)
                        .status();
                }
                #[cfg(not(windows))]
                {
                    use std::process::Command;
                    let _ = Command::new("kill").arg("-9").arg(pid.to_string()).status();
                }
                eprintln!("[cast-hls] killed ffmpeg pid={}", pid);
            }
        }
        let _ = std::fs::remove_dir_all(&self.temp_dir);
    }
}

#[derive(Clone)]
pub struct HlsState {
    sessions: Arc<RwLock<HashMap<String, Arc<HlsSession>>>>,
}

impl HlsState {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn register_with_seek(
        &self,
        media_url: String,
        headers: HashMap<String, String>,
        seek_start_sec: f64,
        burn_sub: Option<(String, String)>,
        profile: TranscodeProfile,
        audio_track_index: Option<u32>,
    ) -> Result<String, String> {
        let probe = probe_source(&media_url, &headers, audio_track_index).await?;
        let id = Uuid::new_v4().to_string();
        let temp_dir = std::env::temp_dir().join(format!("harbor-hls-{}", id));
        std::fs::create_dir_all(&temp_dir).map_err(|e| format!("mkdir: {}", e))?;
        let kill_handle = Arc::new(KillHandle {
            pid: std::sync::Mutex::new(None),
            temp_dir: temp_dir.clone(),
        });
        spawn_continuous_ffmpeg(
            &media_url,
            &headers,
            seek_start_sec,
            &probe,
            &profile,
            kill_handle.clone(),
            burn_sub,
            audio_track_index,
        )
        .await?;
        let session = Arc::new(HlsSession {
            probe,
            output_max_height: match profile.max_height {
                720 | 1080 | 2160 => profile.max_height,
                _ => 1080,
            },
            temp_dir,
            last_access: std::sync::Mutex::new(Instant::now()),
            _ffmpeg_kill: kill_handle,
        });
        self.sessions.write().await.insert(id.clone(), session);
        eprintln!("[cast-hls] session {} registered, seek={:.1}s", id, seek_start_sec);
        Ok(id)
    }

    /// Drop a session immediately. Removing the `Arc<HlsSession>` releases the
    /// last strong ref (barring an in-flight request), which runs `KillHandle`'s
    /// `Drop` — killing ffmpeg and deleting the temp segment dir. Returns whether
    /// a session was present.
    pub async fn remove(&self, id: &str) -> bool {
        let removed = self.sessions.write().await.remove(id).is_some();
        if removed {
            eprintln!("[cast-hls] released session {}", id);
        }
        removed
    }

    pub async fn evict_idle(&self, idle: Duration) -> usize {
        let now = Instant::now();
        let mut map = self.sessions.write().await;
        let stale: Vec<String> = map
            .iter()
            .filter(|(_, s)| {
                s.last_access
                    .lock()
                    .map(|t| now.duration_since(*t) > idle)
                    .unwrap_or(false)
            })
            .map(|(k, _)| k.clone())
            .collect();
        for k in &stale {
            map.remove(k);
            eprintln!("[cast-hls] evicted idle session {}", k);
        }
        stale.len()
    }
}

pub fn router(state: HlsState) -> axum::Router {
    use axum::routing::get;
    axum::Router::new()
        .route(
            "/cast/hls/{id}/master.m3u8",
            get(handle_master).options(handle_preflight),
        )
        .route(
            "/cast/hls/{id}/variant.m3u8",
            get(handle_variant).options(handle_preflight),
        )
        .route(
            "/cast/hls/{id}/{filename}",
            get(handle_segment).options(handle_preflight),
        )
        .with_state(state)
}

async fn handle_preflight() -> Response {
    let mut resp = Response::builder().status(StatusCode::NO_CONTENT);
    if let Some(h) = resp.headers_mut() {
        h.insert(HeaderName::from_static("access-control-allow-origin"), HeaderValue::from_static("*"));
        h.insert(HeaderName::from_static("access-control-allow-methods"), HeaderValue::from_static("GET, HEAD, OPTIONS"));
        h.insert(HeaderName::from_static("access-control-allow-headers"), HeaderValue::from_static("Content-Type, Accept-Encoding, Range, Origin"));
        h.insert(HeaderName::from_static("access-control-max-age"), HeaderValue::from_static("86400"));
    }
    resp.body(Body::empty()).unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "preflight").into_response())
}

async fn handle_master(
    State(state): State<HlsState>,
    Path(id): Path<String>,
    headers: axum::http::HeaderMap,
) -> Response {
    let origin = headers.get("origin").and_then(|v| v.to_str().ok()).unwrap_or("(no-origin)");
    eprintln!("[cast-hls] MASTER hit id={} origin={}", id, origin);
    let session = match state.sessions.read().await.get(&id).cloned() {
        Some(s) => s,
        None => return (StatusCode::NOT_FOUND, "session not found").into_response(),
    };
    touch(&session);
    let codecs = "avc1.640029,mp4a.40.2";
    let bandwidth = session.probe.video_bitrate.saturating_add(192_000).max(2_500_000);
    let (w, h) = clamp_resolution(
        session.probe.width,
        session.probe.height,
        session.output_max_height,
    );
    let body = format!(
        "#EXTM3U\n\
         #EXT-X-VERSION:3\n\
         #EXT-X-INDEPENDENT-SEGMENTS\n\
         #EXT-X-STREAM-INF:BANDWIDTH={bw},AVERAGE-BANDWIDTH={bw},CODECS=\"{codecs}\",RESOLUTION={w}x{h},FRAME-RATE={fps:.3}\n\
         variant.m3u8\n",
        bw = bandwidth, codecs = codecs, w = w, h = h, fps = session.probe.fps,
    );
    playlist_response(body)
}

async fn handle_variant(
    State(state): State<HlsState>,
    Path(id): Path<String>,
) -> Response {
    eprintln!("[cast-hls] VARIANT hit id={}", id);
    let session = match state.sessions.read().await.get(&id).cloned() {
        Some(s) => s,
        None => return (StatusCode::NOT_FOUND, "session not found").into_response(),
    };
    touch(&session);
    let playlist_path = session.temp_dir.join("playlist.m3u8");
    let deadline = std::time::Instant::now() + SEGMENT_WAIT_MAX;
    loop {
        if let Ok(content) = tokio::fs::read_to_string(&playlist_path).await {
            if content.contains("#EXTINF") {
                return playlist_response(content);
            }
        }
        if std::time::Instant::now() >= deadline {
            return (StatusCode::SERVICE_UNAVAILABLE, "playlist not ready").into_response();
        }
        tokio::time::sleep(SEGMENT_POLL_INTERVAL).await;
    }
}

async fn handle_segment(
    State(state): State<HlsState>,
    Path((id, filename)): Path<(String, String)>,
) -> Response {
    if !filename.ends_with(".ts") {
        return (StatusCode::NOT_FOUND, "not a segment").into_response();
    }
    if filename.contains("..") || filename.contains('/') || filename.contains('\\') {
        return (StatusCode::BAD_REQUEST, "bad name").into_response();
    }
    let session = match state.sessions.read().await.get(&id).cloned() {
        Some(s) => s,
        None => return (StatusCode::NOT_FOUND, "session not found").into_response(),
    };
    touch(&session);
    let path = session.temp_dir.join(&filename);
    let deadline = std::time::Instant::now() + SEGMENT_WAIT_MAX;
    loop {
        if path.is_file() {
            tokio::time::sleep(Duration::from_millis(80)).await;
            if let Ok(bytes) = tokio::fs::read(&path).await {
                if !bytes.is_empty() && bytes[0] == 0x47 {
                    eprintln!("[cast-hls] SEGMENT hit id={} filename={} bytes={}", id, filename, bytes.len());
                    return binary_response(bytes, "video/mp2t");
                }
            }
        }
        if std::time::Instant::now() >= deadline {
            eprintln!("[cast-hls] SEGMENT timeout id={} filename={}", id, filename);
            return (StatusCode::SERVICE_UNAVAILABLE, "segment not ready").into_response();
        }
        tokio::time::sleep(SEGMENT_POLL_INTERVAL).await;
    }
}

fn playlist_response(body: String) -> Response {
    let bytes = body.into_bytes();
    let mut resp = Response::builder().status(StatusCode::OK);
    if let Some(h) = resp.headers_mut() {
        h.insert(HeaderName::from_static("content-type"), HeaderValue::from_static("application/vnd.apple.mpegurl"));
        h.insert(HeaderName::from_static("cache-control"), HeaderValue::from_static("no-cache"));
        h.insert(HeaderName::from_static("access-control-allow-origin"), HeaderValue::from_static("*"));
        h.insert(HeaderName::from_static("access-control-expose-headers"), HeaderValue::from_static("Content-Length, Content-Range"));
        h.insert(HeaderName::from_static("content-length"), HeaderValue::from_str(&bytes.len().to_string()).unwrap());
    }
    resp.body(Body::from(bytes)).unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "build").into_response())
}

fn binary_response(bytes: Vec<u8>, content_type: &'static str) -> Response {
    let mut resp = Response::builder().status(StatusCode::OK);
    if let Some(h) = resp.headers_mut() {
        h.insert(HeaderName::from_static("content-type"), HeaderValue::from_static(content_type));
        h.insert(HeaderName::from_static("access-control-allow-origin"), HeaderValue::from_static("*"));
        h.insert(HeaderName::from_static("access-control-expose-headers"), HeaderValue::from_static("Content-Length, Content-Range"));
        h.insert(HeaderName::from_static("accept-ranges"), HeaderValue::from_static("bytes"));
        h.insert(HeaderName::from_static("content-length"), HeaderValue::from_str(&bytes.len().to_string()).unwrap());
    }
    resp.body(Body::from(bytes)).unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "build").into_response())
}

fn clamp_resolution(w: u32, h: u32, max_height: u32) -> (u32, u32) {
    if h <= max_height {
        return (w, h);
    }
    let target_h = max_height;
    let target_w = ((w as f64) * (target_h as f64 / h as f64)).round() as u32 / 2 * 2;
    (target_w, target_h)
}

async fn probe_source(
    url: &str,
    headers: &HashMap<String, String>,
    audio_track_index: Option<u32>,
) -> Result<Probe, String> {
    let ffprobe = crate::transcode::locate_ffprobe().ok_or_else(|| "ffprobe not found".to_string())?;
    let mut cmd = tokio::process::Command::new(&ffprobe);
    cmd.arg("-v").arg("error");
    for (k, v) in headers {
        if k.to_lowercase() == "user-agent" {
            cmd.arg("-user_agent").arg(v);
        }
    }
    cmd.arg("-show_entries")
        .arg("stream=codec_name,codec_type,width,height,r_frame_rate,bit_rate:format=duration,bit_rate")
        .arg("-of")
        .arg("default=noprint_wrappers=1:nokey=0")
        .arg(url);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let output = match tokio::time::timeout(PROBE_TIMEOUT, cmd.output()).await {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => return Err(format!("ffprobe spawn: {}", e)),
        Err(_) => return Err("ffprobe timed out".to_string()),
    };
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut probe = Probe {
        duration_sec: 0.0,
        video_codec: String::new(),
        audio_codec: String::new(),
        width: 1920,
        height: 1080,
        fps: 24.0,
        video_bitrate: 4_000_000,
    };
    let target_audio = audio_track_index.unwrap_or(0);
    let mut audio_idx = 0u32;
    let mut current_type: Option<String> = None;
    for line in stdout.lines() {
        if let Some(v) = line.strip_prefix("codec_type=") {
            current_type = Some(v.trim().to_string());
        } else if let Some(v) = line.strip_prefix("codec_name=") {
            let name = v.trim().to_lowercase();
            match current_type.as_deref() {
                Some("video") if probe.video_codec.is_empty() => probe.video_codec = name,
                Some("audio") => {
                    if probe.audio_codec.is_empty() || audio_idx == target_audio {
                        probe.audio_codec = name;
                    }
                    audio_idx += 1;
                }
                _ => {}
            }
        } else if let Some(v) = line.strip_prefix("width=") {
            if current_type.as_deref() == Some("video") {
                if let Ok(n) = v.trim().parse::<u32>() { probe.width = n; }
            }
        } else if let Some(v) = line.strip_prefix("height=") {
            if current_type.as_deref() == Some("video") {
                if let Ok(n) = v.trim().parse::<u32>() { probe.height = n; }
            }
        } else if let Some(v) = line.strip_prefix("r_frame_rate=") {
            if current_type.as_deref() == Some("video") {
                if let Some((num, den)) = v.trim().split_once('/') {
                    if let (Ok(n), Ok(d)) = (num.parse::<f64>(), den.parse::<f64>()) {
                        if d > 0.0 { probe.fps = n / d; }
                    }
                }
            }
        } else if let Some(v) = line.strip_prefix("bit_rate=") {
            if current_type.as_deref() == Some("video") {
                if let Ok(n) = v.trim().parse::<u64>() {
                    if n > 0 { probe.video_bitrate = n; }
                }
            }
        } else if let Some(v) = line.strip_prefix("duration=") {
            if let Ok(n) = v.trim().parse::<f64>() { probe.duration_sec = n; }
        }
    }
    if probe.video_codec.is_empty() {
        return Err("no video stream found".to_string());
    }
    if probe.duration_sec <= 0.0 {
        return Err("no duration".to_string());
    }
    Ok(probe)
}

#[allow(clippy::too_many_arguments)]
async fn spawn_continuous_ffmpeg(
    media_url: &str,
    headers: &HashMap<String, String>,
    seek_start: f64,
    probe: &Probe,
    profile: &TranscodeProfile,
    kill: Arc<KillHandle>,
    burn_sub: Option<(String, String)>,
    audio_track_index: Option<u32>,
) -> Result<(), String> {
    let ffmpeg = if burn_sub.is_some() {
        crate::transcode::locate_subtitles_ffmpeg()
    } else {
        crate::transcode::locate_ffmpeg()
    }
    .ok_or_else(|| "ffmpeg not found".to_string())?;
    let temp_dir = &kill.temp_dir;
    let segment_pattern = temp_dir.join("seg%05d.ts");
    let playlist_path = temp_dir.join("playlist.m3u8");
    let (reencode_video, reencode_audio, max_height) = hls_transcode_plan(probe, profile, burn_sub.is_some());
    let max_height = match max_height {
        720 | 1080 | 2160 => profile.max_height,
        _ => 1080,
    };
    let max_width = match max_height {
        720 => 1280,
        2160 => 3840,
        _ => 1920,
    };
    let mut vf = format!(
        "scale='if(gt(ih,{max_height}),min({max_width},iw),iw)':'if(gt(ih,{max_height}),{max_height},ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",
    );
    if let Some((path, force_style)) = burn_sub.as_ref() {
        vf.push(',');
        vf.push_str(&crate::cast_subs::burn_filter(path, force_style));
        eprintln!("[cast-hls] subtitle burn-in filter: {}", vf);
    }
    let mut cmd = tokio::process::Command::new(&ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-loglevel")
        .arg("warning")
        .arg("-fflags")
        .arg("+genpts+discardcorrupt");
    apply_headers(&mut cmd, headers);
    cmd.arg("-ss")
        .arg(format!("{:.6}", seek_start))
        .arg("-i")
        .arg(media_url)
        .arg("-map")
        .arg("0:v:0")
        .arg("-map")
        .arg(format!("0:a:{}?", audio_track_index.unwrap_or(0)))
        .arg("-map_metadata")
        .arg("-1")
        .arg("-map_chapters")
        .arg("-1");

    if reencode_video {
        cmd.arg("-c:v")
            .arg("libx264")
            .arg("-profile:v")
            .arg("high")
            .arg("-level")
            .arg(if max_height > 1080 { "5.1" } else { "4.1" })
            .arg("-pix_fmt")
            .arg("yuv420p")
            .arg("-preset")
            .arg("veryfast")
            .arg("-crf")
            .arg("23")
            .arg("-g")
            .arg("144")
            .arg("-keyint_min")
            .arg("144")
            .arg("-sc_threshold")
            .arg("0")
            .arg("-x264-params")
            .arg("scenecut=0:open_gop=0")
            .arg("-vf")
            .arg(&vf);
        if let Some(kbps) = profile.max_video_kbps {
            cmd.arg("-maxrate")
                .arg(format!("{kbps}k"))
                .arg("-bufsize")
                .arg(format!("{}k", kbps * 2));
        }
    } else {
        cmd.arg("-c:v").arg("copy").arg("-bsf:v").arg("h264_mp4toannexb");
    }

    if reencode_audio {
        cmd.arg("-c:a").arg("aac").arg("-b:a").arg("192k");
        if profile.force_stereo {
            cmd.arg("-ac").arg("2");
        }
    } else {
        cmd.arg("-c:a").arg("copy");
    }

    cmd.arg("-f")
        .arg("hls")
        .arg("-hls_time")
        .arg("6")
        .arg("-hls_segment_type")
        .arg("mpegts")
        .arg("-hls_playlist_type")
        .arg("event")
        .arg("-hls_list_size")
        .arg("0")
        .arg("-hls_flags")
        .arg("independent_segments+temp_file")
        .arg("-hls_segment_filename")
        .arg(&segment_pattern)
        .arg(&playlist_path);

    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("ffmpeg spawn: {}", e))?;
    let pid = child.id();
    if let (Some(p), Ok(mut guard)) = (pid, kill.pid.lock()) {
        *guard = Some(p);
    }
    eprintln!("[cast-hls] ffmpeg spawned pid={:?}, seek={:.1}, temp={}", pid, seek_start, temp_dir.display());

    if let Some(stderr) = child.stderr.take() {
        tokio::spawn(async move {
            use tokio::io::AsyncBufReadExt;
            let mut reader = tokio::io::BufReader::new(stderr).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if line.contains("error") || line.contains("Error") || line.contains("failed") {
                    eprintln!("[cast-hls][ffmpeg] {}", line);
                }
            }
        });
    }
    tokio::spawn(async move {
        match child.wait().await {
            Ok(status) => eprintln!("[cast-hls] ffmpeg exited: {}", status),
            Err(e) => eprintln!("[cast-hls] ffmpeg wait err: {}", e),
        }
    });

    Ok(())
}

fn hls_transcode_plan(
    probe: &Probe,
    profile: &TranscodeProfile,
    burns_subtitles: bool,
) -> (bool, bool, u32) {
    (
        profile.force_h264 || probe.video_codec != "h264" || burns_subtitles,
        profile.force_aac || probe.audio_codec != "aac",
        profile.max_height,
    )
}

fn apply_headers(cmd: &mut tokio::process::Command, headers: &HashMap<String, String>) {
    let mut has_ua = false;
    for (k, v) in headers {
        if k.to_lowercase() == "user-agent" {
            cmd.arg("-user_agent").arg(v);
            has_ua = true;
        }
    }
    if !has_ua {
        cmd.arg("-user_agent").arg("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Harbor/0.8");
    }
    let mut blob = String::new();
    for (k, v) in headers {
        if k.to_lowercase() == "user-agent" { continue; }
        blob.push_str(&format!("{}: {}\r\n", k, v));
    }
    if !blob.is_empty() {
        cmd.arg("-headers").arg(blob);
    }
}

#[cfg(test)]
mod tests {
    use super::{clamp_resolution, hls_transcode_plan, Probe};
    use crate::transcode::TranscodeProfile;

    fn probe(video: &str, audio: &str) -> Probe {
        Probe {
            duration_sec: 120.0,
            video_codec: video.into(),
            audio_codec: audio.into(),
            width: 3840,
            height: 2160,
            fps: 24.0,
            video_bitrate: 18_000_000,
        }
    }

    #[test]
    fn compatible_h264_aac_uses_copy_without_losing_4k_profile() {
        let profile = TranscodeProfile {
            max_height: 2160,
            force_h264: false,
            force_aac: false,
            force_stereo: false,
            max_video_kbps: Some(18_000),
        };
        assert_eq!(hls_transcode_plan(&probe("h264", "aac"), &profile, false), (false, false, 2160));
    }

    #[test]
    fn incompatible_codecs_and_burned_subtitles_force_encoding() {
        let profile = TranscodeProfile {
            max_height: 1080,
            force_h264: false,
            force_aac: false,
            force_stereo: true,
            max_video_kbps: Some(8_000),
        };
        assert_eq!(hls_transcode_plan(&probe("hevc", "eac3"), &profile, true), (true, true, 1080));
    }

    #[test]
    fn manifest_resolution_respects_the_device_profile() {
        assert_eq!(clamp_resolution(3840, 2160, 2160), (3840, 2160));
        assert_eq!(clamp_resolution(3840, 2160, 1080), (1920, 1080));
    }
}
