use axum::body::Body;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::Stream;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::pin::Pin;
use std::task::{Context, Poll};

const MAX_STDERR_LINE_LOG: usize = 512;

fn validate_headers(headers: &HashMap<String, String>) -> Result<(), String> {
    for (k, v) in headers {
        if k.is_empty()
            || k.contains(['\r', '\n', '\0', ':'])
            || v.contains(['\r', '\n', '\0'])
        {
            return Err("invalid header characters".to_string());
        }
    }
    Ok(())
}

struct TranscodeStream<S> {
    inner: S,
    _cancel_tx: tokio::sync::oneshot::Sender<()>,
}

impl<S: Stream + Unpin> Stream for TranscodeStream<S> {
    type Item = S::Item;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        Pin::new(&mut self.inner).poll_next(cx)
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct TranscodeProfile {
    #[serde(default = "default_max_height")]
    pub max_height: u32,
    #[serde(default)]
    pub force_h264: bool,
    #[serde(default)]
    pub force_aac: bool,
    #[serde(default)]
    pub force_stereo: bool,
    #[serde(default)]
    pub max_video_kbps: Option<u32>,
}

impl Default for TranscodeProfile {
    fn default() -> Self {
        TranscodeProfile {
            max_height: 1080,
            force_h264: true,
            force_aac: true,
            force_stereo: true,
            max_video_kbps: Some(6000),
        }
    }
}

fn default_max_height() -> u32 {
    1080
}

pub fn locate_ffmpeg() -> Option<std::path::PathBuf> {
    let mut owned: Vec<String> = Vec::new();
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(std::path::PathBuf::from)) {
        owned.push(dir.join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" }).to_string_lossy().into_owned());
    }
    if cfg!(windows) {
        owned.push("ffmpeg.exe".into());
        owned.push("ffmpeg".into());
        // Bundled / dev tree relative to harbor.exe
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                owned.push(dir.join("ffmpeg.exe").to_string_lossy().to_string());
                owned.push(dir.join(r"..\binaries\ffmpeg.exe").to_string_lossy().to_string());
                owned.push(dir.join(r"..\..\binaries\ffmpeg.exe").to_string_lossy().to_string());
                owned.push(dir.join(r"..\..\..\binaries\ffmpeg.exe").to_string_lossy().to_string());
            }
        }
        // Dev tree relative to cwd
        owned.push(r"src-tauri\binaries\ffmpeg.exe".into());
        owned.push(r"binaries\ffmpeg.exe".into());
        // Common manual installs
        for base in [r"C:\ffmpeg\bin", r"C:\Program Files\ffmpeg\bin", r"C:\Program Files (x86)\ffmpeg\bin"] {
            owned.push(format!(r"{base}\ffmpeg.exe"));
        }
        // Chocolatey
        owned.push(r"C:\ProgramData\chocolatey\bin\ffmpeg.exe".into());
        // Scoop (per-user)
        if let Some(home) = std::env::var_os("USERPROFILE") {
            let h = std::path::PathBuf::from(home);
            owned.push(h.join(r"scoop\shims\ffmpeg.exe").to_string_lossy().to_string());
            owned.push(h.join(r"scoop\apps\ffmpeg\current\bin\ffmpeg.exe").to_string_lossy().to_string());
        }
        // WinGet — installs under %LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_*\ffmpeg-*-essentials_build\bin
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let winget = std::path::PathBuf::from(&local).join(r"Microsoft\WinGet\Packages");
            if let Ok(entries) = std::fs::read_dir(&winget) {
                for e in entries.flatten() {
                    if e.file_name().to_string_lossy().to_lowercase().contains("ffmpeg") {
                        if let Ok(subs) = std::fs::read_dir(e.path()) {
                            for s in subs.flatten() {
                                let candidate = s.path().join(r"bin\ffmpeg.exe");
                                if candidate.is_file() {
                                    owned.push(candidate.to_string_lossy().to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
    } else if cfg!(target_os = "macos") {
        for p in [
            "/opt/homebrew/bin/ffmpeg",
            "/usr/local/bin/ffmpeg",
            "/opt/local/bin/ffmpeg",
            "ffmpeg",
        ] {
            owned.push(p.into());
        }
    } else {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                owned.push(dir.join("ffmpeg").to_string_lossy().to_string());
                owned.push(
                    dir.join("ffmpeg-x86_64-unknown-linux-gnu").to_string_lossy().to_string(),
                );
            }
        }
        for p in ["ffmpeg", "/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"] {
            owned.push(p.into());
        }
    }
    let candidates: Vec<&str> = owned.iter().map(|s| s.as_str()).collect();
    // First pass: try to execute and parse `-version`. Works when PATH+exec
    // permissions are normal.
    for c in &candidates {
        let p = std::path::PathBuf::from(*c);
        let mut cmd = std::process::Command::new(&p);
        cmd.arg("-version");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                return Some(p);
            }
        }
    }
    None
}

pub fn ffmpeg_present() -> bool {
    locate_ffmpeg().is_some()
}

/// ffmpeg able to burn subtitles in. Homebrew's `ffmpeg` formula ships without
/// libass (no `subtitles` filter); its keg-only `ffmpeg-full` has it.
pub fn locate_subtitles_ffmpeg() -> Option<std::path::PathBuf> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    candidates.extend(locate_ffmpeg());
    if cfg!(target_os = "macos") {
        candidates.push("/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg".into());
        candidates.push("/usr/local/opt/ffmpeg-full/bin/ffmpeg".into());
    }
    candidates.into_iter().find(|p| {
        let mut cmd = std::process::Command::new(p);
        cmd.arg("-hide_banner").arg("-filters");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        cmd.output()
            .map(|out| out.status.success() && lists_subtitles_filter(&String::from_utf8_lossy(&out.stdout)))
            .unwrap_or(false)
    })
}

fn lists_subtitles_filter(filters: &str) -> bool {
    filters.lines().any(|l| l.split_whitespace().nth(1) == Some("subtitles"))
}

pub fn locate_ffprobe() -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" };
    if let Some(ffmpeg) = locate_ffmpeg() {
        if let Some(parent) = ffmpeg.parent() {
            let candidate = parent.join(name);
            if probe_binary(&candidate) {
                return Some(candidate);
            }
        }
    }
    let candidate = std::path::PathBuf::from(name);
    probe_binary(&candidate).then_some(candidate)
}

fn probe_binary(name: &std::path::Path) -> bool {
    let mut cmd = std::process::Command::new(name);
    cmd.arg("-version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    matches!(cmd.status(), Ok(s) if s.success())
}

#[derive(Default, Debug, Clone)]
pub struct ProbedCodecs {
    pub video: Option<String>,
    pub audio: Option<String>,
}

pub async fn probe_codecs(
    url: &str,
    headers: &HashMap<String, String>,
    audio_track_index: Option<u32>,
) -> ProbedCodecs {
    if validate_headers(headers).is_err() {
        eprintln!("[harbor::transcode] rejected invalid headers in probe_codecs");
        return ProbedCodecs::default();
    }
    let Some(ffprobe) = locate_ffprobe() else {
        eprintln!("[harbor::transcode] ffprobe not found, skipping codec probe");
        return ProbedCodecs::default();
    };
    let mut cmd = tokio::process::Command::new(&ffprobe);
    cmd.kill_on_drop(true);
    cmd.arg("-v").arg("error");
    let mut has_ua = false;
    if let Some((_, ua)) = headers.iter().find(|(k, _)| k.to_lowercase() == "user-agent") {
        cmd.arg("-user_agent").arg(ua);
        has_ua = true;
    }
    if !has_ua {
        cmd.arg("-user_agent").arg(default_ua());
    }
    let mut header_blob = String::new();
    for (k, v) in headers {
        if k.to_lowercase() == "user-agent" {
            continue;
        }
        header_blob.push_str(&format!("{}: {}\r\n", k, v));
    }
    if !header_blob.is_empty() {
        cmd.arg("-headers").arg(header_blob);
    }
    cmd.arg("-analyzeduration")
        .arg("8M")
        .arg("-probesize")
        .arg("8M")
        .arg("-show_entries")
        .arg("stream=codec_name,codec_type")
        .arg("-of")
        .arg("default=noprint_wrappers=1:nokey=0")
        .arg("--")
        .arg(url);
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let fut = async {
        let output = cmd.output().await.ok()?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        if !stderr.trim().is_empty() {
            eprintln!("[harbor::transcode][ffprobe] {}", stderr.trim());
        }
        let mut result = ProbedCodecs::default();
        let target_audio = audio_track_index.unwrap_or(0);
        let mut audio_idx = 0u32;
        let mut cur_type: Option<String> = None;
        let mut cur_codec: Option<String> = None;
        for line in stdout.lines() {
            if let Some(v) = line.strip_prefix("codec_name=") {
                cur_codec = Some(v.trim().to_lowercase());
            } else if let Some(t) = line.strip_prefix("codec_type=") {
                cur_type = Some(t.trim().to_lowercase());
            }
            if let (Some(t), Some(c)) = (&cur_type, &cur_codec) {
                match t.as_str() {
                    "video" if result.video.is_none() => result.video = Some(c.clone()),
                    "audio" => {
                        if result.audio.is_none() || audio_idx == target_audio {
                            result.audio = Some(c.clone());
                        }
                        audio_idx += 1;
                    }
                    _ => {}
                }
                cur_type = None;
                cur_codec = None;
            }
        }
        Some(result)
    };

    match tokio::time::timeout(std::time::Duration::from_secs(12), fut).await {
        Ok(Some(r)) => r,
        Ok(None) => ProbedCodecs::default(),
        Err(_) => {
            eprintln!("[harbor::transcode] ffprobe timed out");
            ProbedCodecs::default()
        }
    }
}

fn default_ua() -> &'static str {
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
}

fn scale_filter(max_height: u32) -> String {
    let target_w = match max_height {
        720 => 1280,
        2160 => 3840,
        _ => 1920,
    };
    let target_h = max_height;
    format!(
        "scale='if(gt(ih,{h}),min({w},iw),iw)':'if(gt(ih,{h}),{h},ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",
        w = target_w,
        h = target_h,
    )
}

pub fn transcode_headers() -> HeaderMap {
    let mut hmap = HeaderMap::new();
    hmap.insert("Content-Type", HeaderValue::from_static("video/mp2t"));
    hmap.insert("Cache-Control", HeaderValue::from_static("no-cache"));
    hmap.insert("Connection", HeaderValue::from_static("close"));
    hmap.insert("transferMode.dlna.org", HeaderValue::from_static("Streaming"));
    hmap.insert(
        "contentFeatures.dlna.org",
        HeaderValue::from_static(
            "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000",
        ),
    );
    hmap
}

pub fn handle_transcode_head() -> Response {
    let mut resp = Response::builder().status(StatusCode::OK);
    if let Some(h) = resp.headers_mut() {
        h.extend(transcode_headers());
    }
    resp.body(Body::empty()).unwrap_or_else(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, "response build failed").into_response()
    })
}

fn is_http_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

fn should_reencode_audio(
    profile: &TranscodeProfile,
    audio_codec: Option<&str>,
    reencode_video: bool,
    seek_start_sec: f64,
) -> bool {
    let audio_is_aac = audio_codec == Some("aac");
    // Copying raw MKV AAC frames into live MPEG-TS alongside video re-encoding
    // or `-ss` seeking (and non-48 kHz rates like 44.1 kHz) stalls LG webOS
    // in `LG_TRANSITIONING`. Re-encoding to 48 kHz stereo ADTS AAC is ~1% CPU
    // and keeps A/V timestamps and framing clean.
    profile.force_aac || !audio_is_aac || reencode_video || seek_start_sec > 1.0
}

pub async fn handle_transcode(
    url: &str,
    headers: &HashMap<String, String>,
    profile: &TranscodeProfile,
    burn_sub: Option<&(String, String)>,
    seek_start_sec: f64,
    audio_track_index: Option<u32>,
) -> Response {
    if validate_headers(headers).is_err() {
        return (StatusCode::BAD_REQUEST, "invalid header").into_response();
    }
    let located = if burn_sub.is_some() { locate_subtitles_ffmpeg() } else { locate_ffmpeg() };
    let ffmpeg = match located {
        Some(p) => p,
        None => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                "ffmpeg not found. Install ffmpeg to transcode for this device.",
            )
                .into_response();
        }
    };

    let probed = probe_codecs(url, headers, audio_track_index).await;
    eprintln!(
        "[harbor::transcode] probed: video={:?} audio={:?}",
        probed.video, probed.audio
    );

    let video_is_h264 = probed.video.as_deref() == Some("h264");
    let reencode_video = profile.force_h264 || !video_is_h264 || burn_sub.is_some();
    let reencode_audio = should_reencode_audio(
        profile,
        probed.audio.as_deref(),
        reencode_video,
        seek_start_sec,
    );
    eprintln!(
        "[harbor::transcode] plan: reencode_video={} reencode_audio={}",
        reencode_video, reencode_audio
    );

    let mut cmd = tokio::process::Command::new(&ffmpeg);
    cmd.kill_on_drop(true);
    cmd.arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-fflags")
        .arg("+genpts+nobuffer+discardcorrupt")
        .arg("-flags")
        .arg("low_delay");

    if is_http_url(url) {
        cmd.arg("-reconnect")
            .arg("1")
            .arg("-reconnect_streamed")
            .arg("1")
            .arg("-reconnect_on_network_error")
            .arg("1")
            .arg("-reconnect_on_http_error")
            .arg("5xx,4xx")
            .arg("-reconnect_delay_max")
            .arg("8");

        let mut has_ua = false;
        if let Some((_, ua)) = headers.iter().find(|(k, _)| k.to_lowercase() == "user-agent") {
            cmd.arg("-user_agent").arg(ua);
            has_ua = true;
        }
        if !has_ua {
            cmd.arg("-user_agent").arg(default_ua());
        }
        let mut header_blob = String::new();
        for (k, v) in headers {
            if k.to_lowercase() == "user-agent" {
                continue;
            }
            header_blob.push_str(&format!("{}: {}\r\n", k, v));
        }
        if !header_blob.is_empty() {
            cmd.arg("-headers").arg(header_blob);
        }
    }

    if seek_start_sec > 1.0 {
        cmd.arg("-ss").arg(format!("{:.3}", seek_start_sec));
    }

    cmd.arg("-analyzeduration")
        .arg("8M")
        .arg("-probesize")
        .arg("8M")
        .arg("-i")
        .arg(url)
        .arg("-map")
        .arg("0:v:0")
        .arg("-map")
        .arg(format!("0:a:{}?", audio_track_index.unwrap_or(0)))
        .arg("-map_metadata")
        .arg("-1")
        .arg("-map_chapters")
        .arg("-1");

    if reencode_video {
        let mut vf = scale_filter(profile.max_height);
        if let Some((path, force_style)) = burn_sub {
            vf.push(',');
            vf.push_str(&crate::cast_subs::burn_filter(path, force_style));
            eprintln!("[harbor::transcode] subtitle burn-in filter: {}", vf);
        }
        cmd.arg("-c:v")
            .arg("libx264")
            .arg("-preset")
            .arg("veryfast")
            .arg("-crf")
            .arg("22")
            .arg("-profile:v")
            .arg("high")
            .arg("-level")
            .arg(if profile.max_height > 1080 { "5.1" } else { "4.1" })
            .arg("-pix_fmt")
            .arg("yuv420p")
            .arg("-g")
            .arg("60")
            .arg("-sc_threshold")
            .arg("0")
            .arg("-vf")
            .arg(&vf);
        if let Some(kbps) = profile.max_video_kbps {
            cmd.arg("-maxrate")
                .arg(format!("{}k", kbps))
                .arg("-bufsize")
                .arg(format!("{}k", kbps * 2));
        }
    } else {
        cmd.arg("-c:v")
            .arg("copy")
            .arg("-bsf:v")
            .arg("h264_mp4toannexb");
    }

    if reencode_audio {
        cmd.arg("-c:a")
            .arg("aac")
            .arg("-b:a")
            .arg("192k")
            .arg("-ar")
            .arg("48000")
            .arg("-ac")
            .arg("2");
    } else {
        cmd.arg("-c:a").arg("copy");
    }

    cmd.arg("-f")
        .arg("mpegts")
        .arg("-mpegts_flags")
        .arg("+resend_headers+initial_discontinuity");
    if seek_start_sec <= 1.0 && !reencode_video {
        cmd.arg("-mpegts_copyts").arg("1");
    }
    cmd.arg("pipe:1");

    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    // Log the full command so we can debug what ffmpeg is being asked to do.
    let args_dbg: Vec<String> = cmd
        .as_std()
        .get_args()
        .map(|a| a.to_string_lossy().to_string())
        .collect();
    eprintln!("[harbor::transcode] spawning: {:?} {}", ffmpeg, args_dbg.join(" "));

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[harbor::transcode] spawn failed: {e}");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("ffmpeg spawn failed: {}", e),
            )
                .into_response();
        }
    };

    let stdout = match child.stdout.take() {
        Some(s) => s,
        None => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return (StatusCode::INTERNAL_SERVER_ERROR, "ffmpeg stdout missing").into_response();
        }
    };

    // Drain ffmpeg's stderr line-by-line so users see what's happening / what
    // went wrong. Crucial for diagnosing "video doesn't appear" on the cast device.
    if let Some(stderr) = child.stderr.take() {
        tokio::spawn(async move {
            use tokio::io::AsyncBufReadExt;
            let mut reader = tokio::io::BufReader::new(stderr).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let truncated: String = line.chars().take(MAX_STDERR_LINE_LOG).collect();
                eprintln!("[harbor::transcode][ffmpeg] {truncated}");
            }
        });
    }

    let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        tokio::select! {
            res = child.wait() => {
                match res {
                    Ok(status) => eprintln!("[harbor::transcode] ffmpeg exited: {status}"),
                    Err(e) => eprintln!("[harbor::transcode] ffmpeg wait err: {e}"),
                }
            }
            _ = cancel_rx => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                eprintln!("[harbor::transcode] ffmpeg killed on client disconnect");
            }
        }
    });

    let reader = tokio_util::io::ReaderStream::with_capacity(stdout, 64 * 1024);
    let body = Body::from_stream(TranscodeStream {
        inner: reader,
        _cancel_tx: cancel_tx,
    });

    let mut resp = Response::builder().status(StatusCode::OK);
    if let Some(h) = resp.headers_mut() {
        h.extend(transcode_headers());
    }
    resp.body(body).unwrap_or_else(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, "response build failed").into_response()
    })
}

#[tauri::command]
pub fn cast_ffmpeg_present() -> bool {
    ffmpeg_present()
}

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProbedTrack {
    pub index: u32,
    pub codec: String,
    pub language: Option<String>,
    pub title: Option<String>,
    pub channels: Option<u32>,
    pub forced: bool,
    pub default_track: bool,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProbedMediaTracks {
    pub audio: Vec<ProbedTrack>,
    pub subtitles: Vec<ProbedTrack>,
}

#[derive(Deserialize)]
struct FfprobeJsonRoot {
    #[serde(default)]
    streams: Vec<FfprobeJsonStream>,
}

#[derive(Deserialize)]
struct FfprobeJsonStream {
    #[serde(default)]
    index: u32,
    #[serde(default)]
    codec_type: String,
    #[serde(default)]
    codec_name: String,
    channels: Option<u32>,
    #[serde(default)]
    tags: HashMap<String, String>,
    #[serde(default)]
    disposition: FfprobeDisposition,
}

#[derive(Deserialize, Default)]
struct FfprobeDisposition {
    #[serde(default)]
    default: i32,
    #[serde(default)]
    forced: i32,
}

fn tag_ci(tags: &HashMap<String, String>, key: &str) -> Option<String> {
    tags.iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(key))
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn parse_ffprobe_tracks_json(raw: &str) -> Result<ProbedMediaTracks, String> {
    let parsed: FfprobeJsonRoot =
        serde_json::from_str(raw).map_err(|e| format!("ffprobe json error: {e}"))?;
    let mut out = ProbedMediaTracks::default();
    for s in parsed.streams {
        let track = ProbedTrack {
            index: s.index,
            codec: s.codec_name.trim().to_lowercase(),
            language: tag_ci(&s.tags, "language"),
            title: tag_ci(&s.tags, "title"),
            channels: s.channels,
            forced: s.disposition.forced != 0,
            default_track: s.disposition.default != 0,
        };
        match s.codec_type.trim().to_ascii_lowercase().as_str() {
            "audio" => out.audio.push(track),
            "subtitle" => out.subtitles.push(track),
            _ => {}
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn probe_media_tracks(
    url: String,
    headers: Option<HashMap<String, String>>,
) -> Result<ProbedMediaTracks, String> {
    let lower = url.trim().to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("unsupported stream URL scheme".to_string());
    }
    let headers = headers.unwrap_or_default();
    validate_headers(&headers)?;
    let ffprobe = locate_ffprobe().ok_or_else(|| "ffprobe not found".to_string())?;

    let mut cmd = tokio::process::Command::new(&ffprobe);
    cmd.kill_on_drop(true);
    cmd.arg("-v").arg("error");
    let mut has_ua = false;
    if let Some((_, ua)) = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("user-agent")) {
        cmd.arg("-user_agent").arg(ua);
        has_ua = true;
    }
    if !has_ua {
        cmd.arg("-user_agent").arg(default_ua());
    }
    let mut header_blob = String::new();
    for (k, v) in &headers {
        if k.eq_ignore_ascii_case("user-agent") {
            continue;
        }
        header_blob.push_str(&format!("{}: {}\r\n", k, v));
    }
    if !header_blob.is_empty() {
        cmd.arg("-headers").arg(header_blob);
    }
    cmd.arg("-analyzeduration")
        .arg("6M")
        .arg("-probesize")
        .arg("6M")
        .arg("-print_format")
        .arg("json")
        .arg("-show_entries")
        .arg("stream=index,codec_type,codec_name,channels:stream_tags=language,title:stream_disposition=default,forced")
        .arg("--")
        .arg(url.trim());
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let output = tokio::time::timeout(std::time::Duration::from_secs(8), cmd.output())
        .await
        .map_err(|_| "ffprobe timed out".to_string())?
        .map_err(|e| format!("ffprobe spawn: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let msg = stderr.trim();
        return Err(if msg.is_empty() {
            "ffprobe failed".to_string()
        } else {
            msg.chars().take(240).collect()
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_ffprobe_tracks_json(&stdout)
}

#[cfg(test)]
mod tests {
    use super::{
        handle_transcode, lists_subtitles_filter, parse_ffprobe_tracks_json, validate_headers,
        TranscodeProfile,
    };
    use axum::http::StatusCode;
    use std::collections::HashMap;

    #[test]
    fn subtitles_filter_is_detected_only_when_listed() {
        let slim = "Filters:\n  T.. = Timeline support\n .. scale             V->V       Scale the input video size.\n";
        let full = format!("{slim} .. subtitles         V->V       Render text subtitles onto input video using the libass library.\n");
        assert!(!lists_subtitles_filter(slim));
        assert!(lists_subtitles_filter(&full));
    }

    #[test]
    fn validates_headers_against_crlf_injection() {
        let mut ok = HashMap::new();
        ok.insert("Referer".to_string(), "https://example.com".to_string());
        assert!(validate_headers(&ok).is_ok());

        for bad_val in ["a\r\nX-Injected: 1", "a\nb", "a\rb", "a\0b"] {
            let mut bad = HashMap::new();
            bad.insert("Referer".to_string(), bad_val.to_string());
            assert!(validate_headers(&bad).is_err());
        }
        let mut bad_key = HashMap::new();
        bad_key.insert("Bad:Key".to_string(), "val".to_string());
        assert!(validate_headers(&bad_key).is_err());
    }

    #[test]
    fn transcode_head_returns_ok_with_dlna_streaming_headers() {
        let resp = super::handle_transcode_head();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.headers().get("content-type").unwrap(), "video/mp2t");
        assert_eq!(resp.headers().get("transfermode.dlna.org").unwrap(), "Streaming");
        let features = resp.headers().get("contentfeatures.dlna.org").unwrap().to_str().unwrap();
        assert!(features.contains("DLNA.ORG_OP=00"));
        assert!(features.contains("DLNA.ORG_CI=1"));
        assert!(!features.contains("DLNA.ORG_PN=MPEG_TS;"));
    }

    #[tokio::test]
    async fn handle_transcode_rejects_crlf_headers() {
        let mut bad = HashMap::new();
        bad.insert("Referer".to_string(), "https://x\r\nEvil: 1".to_string());
        let resp = handle_transcode("https://example.com/v.mp4", &bad, &TranscodeProfile::default(), None, 0.0, None).await;
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn parses_ffprobe_audio_and_subtitle_tracks_json() {
        let json = r#"{
          "streams": [
            { "index": 0, "codec_type": "video", "codec_name": "hevc" },
            {
              "index": 1,
              "codec_type": "audio",
              "codec_name": "eac3",
              "channels": 6,
              "tags": { "language": "fre", "title": "VFF 5.1" },
              "disposition": { "default": 1, "forced": 0 }
            },
            {
              "index": 2,
              "codec_type": "audio",
              "codec_name": "truehd",
              "channels": 8,
              "tags": { "LANGUAGE": "eng", "Title": "Atmos" },
              "disposition": { "default": 0, "forced": 0 }
            },
            {
              "index": 3,
              "codec_type": "subtitle",
              "codec_name": "subrip",
              "tags": { "language": "fre", "title": "Forcés" },
              "disposition": { "default": 1, "forced": 1 }
            }
          ]
        }"#;
        let parsed = parse_ffprobe_tracks_json(json).unwrap();
        assert_eq!(parsed.audio.len(), 2);
        assert_eq!(parsed.audio[0].language.as_deref(), Some("fre"));
        assert_eq!(parsed.audio[0].title.as_deref(), Some("VFF 5.1"));
        assert_eq!(parsed.audio[0].channels, Some(6));
        assert!(parsed.audio[0].default_track);
        assert_eq!(parsed.audio[1].language.as_deref(), Some("eng"));
        assert_eq!(parsed.subtitles.len(), 1);
        assert_eq!(parsed.subtitles[0].codec, "subrip");
        assert!(parsed.subtitles[0].forced);
    }

    #[test]
    fn reencode_audio_activates_on_video_reencode_or_seek_even_for_aac() {
        let copy_profile = TranscodeProfile {
            max_height: 1080,
            force_h264: false,
            force_aac: false,
            force_stereo: false,
            max_video_kbps: None,
        };
        assert!(super::should_reencode_audio(&copy_profile, Some("aac"), true, 0.0));
        assert!(super::should_reencode_audio(&copy_profile, Some("aac"), false, 15.0));
        assert!(!super::should_reencode_audio(&copy_profile, Some("aac"), false, 0.0));
    }
}
