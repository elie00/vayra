use std::collections::HashMap;
use std::ffi::CString;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use libmpv2::events::{Event, EventContext, PropertyData};
use libmpv2::mpv_node::MpvNode;
use libmpv2::{Format, Mpv, MpvInitializer};

mod startup;
use startup::StartupCache;

fn mpv_argv_command(mpv: &Mpv, argv: &[&str]) -> Result<(), String> {
    let cstrings: Vec<CString> = argv
        .iter()
        .map(|s| CString::new(*s).map_err(|e| format!("cstring: {}", e)))
        .collect::<Result<Vec<_>, _>>()?;
    let mut ptrs: Vec<*const std::os::raw::c_char> = cstrings.iter().map(|c| c.as_ptr()).collect();
    ptrs.push(std::ptr::null());
    let rc = unsafe {
        libmpv2_sys::mpv_command(mpv.ctx.as_ptr(), ptrs.as_mut_ptr())
    };
    if rc < 0 {
        return Err(format!("mpv_command rc={}", rc));
    }
    Ok(())
}
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
use tauri::Manager;
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Serialize, Deserialize)]
pub struct MpvProbe {
    pub available: bool,
    pub binary: Option<String>,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvStartArgs {
    pub url: String,
    pub start_at_sec: Option<f64>,
    pub startup_subtitle_lang: Option<String>,
    pub subtitles: Option<Vec<MpvSub>>,
    pub anime4k: Option<bool>,
    pub hdr_to_sdr: Option<bool>,
    pub embed: Option<bool>,
    pub anime4k_shaders: Option<Vec<String>>,
    pub d3d11_flip: Option<bool>,
    pub mac_edr: Option<bool>,
    pub is_live: Option<bool>,
    pub headers: Option<HashMap<String, String>>,
    pub extra_options: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvGeometry {
    pub css_left: f64,
    pub css_top: f64,
    pub css_width: f64,
    pub css_height: f64,
    pub css_view_w: f64,
    pub css_view_h: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MpvSub {
    pub url: String,
    pub lang: Option<String>,
}

pub struct MpvState {
    inner: Arc<Mutex<Option<MpvSession>>>,
}

struct MpvSession {
    mpv: Arc<Mpv>,
    startup: StartupCache,
    #[cfg(any(windows, target_os = "linux"))]
    embedded: bool,
}

impl MpvState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
        }
    }
}

/// Local files and loopback streams (like the local torrent engine cache) are
/// already backed by local disk, so writing mpv's cache-on-disk duplicates I/O.
fn is_local_or_loopback_source(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    if lower.starts_with("http://127.0.0.1:")
        || lower.starts_with("http://localhost:")
        || lower.starts_with("http://[::1]:")
        || lower.starts_with("file://")
    {
        return true;
    }
    !lower.starts_with("http://") && !lower.starts_with("https://")
}

/// mpv deletes its on-disk cache when it closes a file, but a crash or a kill
/// leaves the whole buffer — up to half a gigabyte per playback — sitting in the
/// cache directory with nothing left to claim it.
fn sweep_stale_cache(dir: &std::path::Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let stale = entry
            .metadata()
            .and_then(|m| m.modified())
            .map(|t| t.elapsed().map(|d| d.as_secs() > 3600).unwrap_or(false))
            .unwrap_or(false);
        if stale {
            let _ = std::fs::remove_file(&path);
        }
    }
}

const OBSERVED_PROPS: &[(&str, u64, PropertyKind)] = &[
    ("time-pos", 1, PropertyKind::Double),
    ("duration", 2, PropertyKind::Double),
    ("pause", 3, PropertyKind::Flag),
    ("eof-reached", 4, PropertyKind::Flag),
    ("track-list", 5, PropertyKind::Node),
    ("volume", 6, PropertyKind::Double),
    ("mute", 7, PropertyKind::Flag),
    ("chapter-list", 8, PropertyKind::Node),
    ("sub-delay", 9, PropertyKind::Double),
    ("audio-delay", 10, PropertyKind::Double),
    ("sub-text", 11, PropertyKind::String),
    ("sub-start", 12, PropertyKind::Double),
    ("af", 13, PropertyKind::String),
    ("dwidth", 14, PropertyKind::Int64),
    ("dheight", 15, PropertyKind::Int64),
    ("video-params/gamma", 16, PropertyKind::String),
    ("demuxer-cache-duration", 17, PropertyKind::Double),
    // `cache-pause` makes mpv pause itself when the buffer runs dry, which looks
    // exactly like a pause the viewer asked for unless this says otherwise.
    ("paused-for-cache", 18, PropertyKind::Flag),
    ("sub-text/ass", 19, PropertyKind::String),
];

#[derive(Clone, Copy)]
enum PropertyKind {
    Double,
    Flag,
    Int64,
    String,
    Node,
}

impl PropertyKind {
    fn fmt(&self) -> Format {
        match self {
            PropertyKind::Double => Format::Double,
            PropertyKind::Flag => Format::Flag,
            PropertyKind::Int64 => Format::Int64,
            PropertyKind::String => Format::String,
            PropertyKind::Node => Format::Node,
        }
    }
}

#[cfg(unix)]
fn force_c_numeric_locale() {
    unsafe {
        libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
    }
}

#[cfg(not(unix))]
fn force_c_numeric_locale() {}

#[tauri::command]
pub async fn mpv_probe(_app: AppHandle) -> MpvProbe {
    force_c_numeric_locale();
    match Mpv::new() {
        Ok(mpv) => {
            let version = mpv
                .get_property::<String>("mpv-version")
                .ok()
                .or_else(|| Some("libmpv (embedded)".to_string()));
            MpvProbe {
                available: true,
                binary: Some("embedded libmpv".into()),
                version,
                error: None,
            }
        }
        Err(e) => MpvProbe {
            available: false,
            binary: None,
            version: None,
            error: Some(format!("libmpv init failed: {}", e)),
        },
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct AudioDevice {
    pub name: String,
    pub description: String,
}

fn read_audio_devices(mpv: &Mpv) -> Vec<AudioDevice> {
    let node = match mpv.get_property::<MpvNode>("audio-device-list") {
        Ok(n) => n,
        Err(_) => return Vec::new(),
    };
    let mut out = Vec::new();
    if let Some(arr) = node.array() {
        for item in arr {
            let mut name = String::new();
            let mut description = String::new();
            if let Some(map) = item.map() {
                for (k, v) in map {
                    match k.as_str() {
                        "name" => name = v.str().unwrap_or_default().to_string(),
                        "description" => description = v.str().unwrap_or_default().to_string(),
                        _ => {}
                    }
                }
            }
            if !name.is_empty() && name != "auto" {
                out.push(AudioDevice { name, description });
            }
        }
    }
    out
}

#[tauri::command]
pub async fn mpv_audio_devices(state: State<'_, MpvState>) -> Result<Vec<AudioDevice>, String> {
    let existing = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone())
    };
    if let Some(mpv) = existing {
        return Ok(read_audio_devices(&mpv));
    }
    force_c_numeric_locale();
    let mpv = Mpv::new().map_err(|e| format!("mpv init: {}", e))?;
    Ok(read_audio_devices(&mpv))
}

fn apply_pre_init(
    init: &MpvInitializer,
    args: &MpvStartArgs,
    embed_hwnd: Option<&str>,
) -> Result<(), String> {
    let set = |k: &str, v: &str| -> Result<(), String> {
        init.set_property(k, v).map_err(|e| format!("set {}={}: {}", k, v, e))
    };
    set("title", "Harbor")?;
    set("audio-client-name", "Harbor")?;
    set("terminal", "no")?;
    set("msg-level", "all=warn")?;
    let mut user_agent = "VLC/3.0.20 LibVLC/3.0.20".to_string();
    let mut header_fields: Vec<String> = Vec::new();
    if let Some(headers) = &args.headers {
        for (k, v) in headers {
            if k.eq_ignore_ascii_case("user-agent") {
                user_agent = v.clone();
            } else {
                header_fields.push(format!("{}: {}", k, v));
            }
        }
    }
    set("user-agent", &user_agent)?;
    if !header_fields.is_empty() {
        set("http-header-fields", &header_fields.join(","))?;
    }
    let on_mac_embed = cfg!(target_os = "macos") && embed_hwnd.is_some();
    if on_mac_embed {
        set("hwdec", "videotoolbox-copy")?;
        set("force-window", "no")?;
    } else if cfg!(target_os = "linux") {
        set("hwdec", "auto-safe")?;
        if args.embed.unwrap_or(false) {
            set("force-window", "no")?;
        } else {
            set("force-window", "yes")?;
        }
    } else if cfg!(windows) {
        set("hwdec", "auto-copy")?;
        set("force-window", "immediate")?;
    } else {
        set("hwdec", "auto")?;
        set("force-window", "immediate")?;
    }
    if args.embed.unwrap_or(false) && (cfg!(target_os = "macos") || cfg!(target_os = "linux")) {
        // libmpv normally wakes the render callback ahead of the target
        // presentation time and blocks inside render() until that time. Both
        // platform render APIs run on the application UI thread, so that wait
        // also stalls the WebKit overlay. Wake at the target time instead.
        set("video-timing-offset", "0")?;
    }
    set("input-default-bindings", "no")?;
    set("input-media-keys", "no")?;
    set("input-cursor", "no")?;
    set("osc", "no")?;
    set("osd-level", "0")?;
    set("cursor-autohide", "200")?;
    set("volume-max", "600")?;
    let _ = init.set_property("background-color", "#000000");
    let _ = init.set_property("background", "color");
    // Windows gets one session from now_playing.rs, whose commands go through the
    // player's own controls so casts and watch rooms follow. mpv's would be a second.
    let _ = init.set_property("media-controls", if cfg!(windows) { "no" } else { "yes" });

    if let Some(hwnd) = embed_hwnd {
        #[cfg(windows)]
        {
            let hwnd_i64: i64 = hwnd.parse().map_err(|e| format!("parse wid {}: {}", hwnd, e))?;
            init.set_property("wid", hwnd_i64).map_err(|e| format!("set wid={}: {}", hwnd_i64, e))?;
            if args.d3d11_flip.unwrap_or(false) && args.hdr_to_sdr.unwrap_or(false) {
                set("d3d11-flip", "no")?;
            }
        }
        #[cfg(not(windows))]
        {
            let _ = hwnd;
        }
    } else if !args.embed.unwrap_or(false) {
        set("ontop", "yes")?;
        set("border", "no")?;
    }

    let opt = |k: &str, v: &str| {
        let _ = init.set_property(k, v);
    };
    let display_hdr = {
        #[cfg(windows)]
        {
            embed_hwnd
                .and_then(|h| h.parse::<isize>().ok())
                .map(monitor_hdr_active)
                .unwrap_or(true)
        }
        #[cfg(not(windows))]
        {
            true
        }
    };
    for (k, v) in resolve_hdr_pipeline_options(
        args.hdr_to_sdr.unwrap_or(false),
        display_hdr,
        cfg!(windows),
        cfg!(target_os = "macos"),
    ) {
        opt(k, v);
    }
    #[cfg(windows)]
    if !args.hdr_to_sdr.unwrap_or(false) && display_hdr && embed_hwnd.is_some() {
        opt("gpu-api", "d3d11");
    }
    opt("sub-codepage", "utf8:cp1252");

    if let Some(shaders) = &args.anime4k_shaders {
        let cleaned: Vec<&str> = shaders.iter().filter(|s| !s.is_empty()).map(|s| s.as_str()).collect();
        if !cleaned.is_empty() {
            let sep = if cfg!(windows) { ";" } else { ":" };
            let joined = cleaned.join(sep);
            opt("glsl-shaders", &joined);
        }
    }

    if let Some(start) = args.start_at_sec {
        if start > 0.0 {
            set("start", &format!("{}", start))?;
        }
    }
    Ok(())
}

fn apply_extra_mpv_options(mpv: &Mpv, raw: &str) {
    for line in raw.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with("//") {
            continue;
        }
        let (key, value) = if let Some((k, v)) = line.split_once('=') {
            (k.trim(), v.trim())
        } else if let Some((k, v)) = line.split_once(char::is_whitespace) {
            (k.trim(), v.trim())
        } else {
            (line, "yes")
        };
        let key = key.trim_start_matches("--").trim();
        if key.is_empty() {
            continue;
        }
        if mpv_property_blocked(key) {
            eprintln!("[harbor::mpv] extra option {} blocked", key);
            continue;
        }
        match mpv.set_property(key, value) {
            Ok(()) => eprintln!("[harbor::mpv] extra option set {}={}", key, value),
            Err(e) => eprintln!("[harbor::mpv] extra option {}={} rejected: {:?}", key, value, e),
        }
    }
}

#[tauri::command]
pub async fn mpv_start(
    app: AppHandle,
    state: State<'_, MpvState>,
    args: MpvStartArgs,
) -> Result<(), String> {
    let mut g = state.inner.lock().await;
    if let Some(prev) = g.take() {
        #[cfg(target_os = "macos")]
        {
            // Attente ASYNC du teardown sur le main thread : un oneshot tokio + timeout
            // rend la main au runtime au lieu de bloquer un worker (l'ancien recv_timeout
            // synchrone gelait un thread du runtime jusqu'a 4s).
            let (tx, rx) = tokio::sync::oneshot::channel::<()>();
            let _ = app.run_on_main_thread(move || {
                let _ = crate::mpv_render_mac::uninstall();
                let _ = prev.mpv.command("quit", &[]);
                drop(prev);
                let _ = tx.send(());
            });
            let _ = tokio::time::timeout(std::time::Duration::from_millis(4000), rx).await;
        }
        #[cfg(target_os = "linux")]
        {
            let (tx, rx) = tokio::sync::oneshot::channel::<()>();
            let _ = app.run_on_main_thread(move || {
                let _ = crate::mpv_render_linux::uninstall();
                let _ = prev.mpv.command("quit", &[]);
                drop(prev);
                let _ = tx.send(());
            });
            let _ = tokio::time::timeout(std::time::Duration::from_millis(4000), rx).await;
        }
        #[cfg(all(not(target_os = "macos"), not(target_os = "linux")))]
        {
            let _ = prev.mpv.command("quit", &[]);
            drop(prev);
        }
    }

    let want_embed = args.embed.unwrap_or(false);
    let embed_hwnd = if want_embed { get_main_hwnd_str(&app) } else { None };
    eprintln!("[harbor::mpv] start url={} want_embed={} embed_hwnd={:?}",
        args.url, want_embed, embed_hwnd);
    let embed_hwnd_for_init = embed_hwnd.clone();
    let args_for_init = args.clone();
    let init_err: Arc<std::sync::Mutex<Option<String>>> = Arc::new(std::sync::Mutex::new(None));
    let init_err_cap = init_err.clone();

    force_c_numeric_locale();
    let mpv = Mpv::with_initializer(move |init| {
        if let Err(e) = apply_pre_init(&init, &args_for_init, embed_hwnd_for_init.as_deref()) {
            eprintln!("[harbor::mpv] pre-init failed: {}", e);
            if let Ok(mut g) = init_err_cap.lock() {
                *g = Some(e);
            }
            return Err(libmpv2::Error::Raw(-1));
        }
        Ok(())
    })
    .map_err(|e| {
        let msg = if let Ok(g) = init_err.lock() {
            g.clone().unwrap_or_else(|| format!("mpv init: {}", e))
        } else {
            format!("mpv init: {}", e)
        };
        eprintln!("[harbor::mpv] init error: {}", msg);
        msg
    })?;

    let mpv = Arc::new(mpv);

    unsafe {
        libmpv2_sys::mpv_request_log_messages(mpv.ctx.as_ptr(), c"warn".as_ptr());
    }
    {
        if let Ok(dir) = crate::profile_dir::data_dir(&app) {
            let _ = std::fs::create_dir_all(&dir);
            let logp = dir.join("harbor-mpv.log");
            let _ = mpv.set_property("log-file", logp.to_string_lossy().as_ref());
        }
    }
    let use_render_api = (cfg!(target_os = "macos") || cfg!(target_os = "linux")) && want_embed;
    if !use_render_api {
        if let Err(e) = mpv.set_property("vo", "gpu-next,") {
            eprintln!("[harbor::mpv] vo set FAILED: {:?}", e);
        }
    } else {
        if let Err(e) = mpv.set_property("vo", "libmpv") {
            eprintln!("[harbor::mpv] vo=libmpv FAILED: {:?}", e);
        }
        let _ = mpv.set_property("force-window", "no");
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[derive(Copy, Clone, PartialEq, Eq)]
    enum RenderInstallState {
        Pending,
        Installed,
        Cancelled,
    }

    #[cfg(target_os = "macos")]
    if use_render_api {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "main window missing for render API install".to_string())?;
        let ns_window_ptr = window
            .ns_window()
            .map_err(|e| format!("ns_window: {:?}", e))? as i64;
        let mac_edr = args.mac_edr.unwrap_or(false);
        let install_state = Arc::new(std::sync::Mutex::new(RenderInstallState::Pending));
        let install_state_main = install_state.clone();
        let mpv_for_main = mpv.clone();
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
        let _ = app.run_on_main_thread(move || {
            let _keep_alive = &mpv_for_main;
            if *install_state_main.lock().unwrap_or_else(|e| e.into_inner())
                == RenderInstallState::Cancelled
            {
                let _ = tx.send(Err("cancelled".into()));
                return;
            }
            let res = match std::ptr::NonNull::new(mpv_for_main.ctx.as_ptr()) {
                Some(p) => crate::mpv_render_mac::install(p, ns_window_ptr, mac_edr),
                None => Err("null mpv ctx".into()),
            };
            let mut uninstall_needed = false;
            if res.is_ok() {
                let mut st = install_state_main.lock().unwrap_or_else(|e| e.into_inner());
                if *st == RenderInstallState::Cancelled {
                    uninstall_needed = true;
                } else {
                    *st = RenderInstallState::Installed;
                }
            }
            if uninstall_needed {
                let _ = crate::mpv_render_mac::uninstall();
                let _ = tx.send(Err("cancelled".into()));
                return;
            }
            let _ = tx.send(res);
        });
        match tokio::time::timeout(std::time::Duration::from_millis(3000), rx).await {
            Ok(Ok(Ok(()))) => eprintln!("[harbor::mpv_mac] install OK"),
            Ok(Ok(Err(e))) => {
                eprintln!("[harbor::mpv_mac] install failed: {}", e);
                return Err(format!("mac render install: {}", e));
            }
            Ok(Err(_)) | Err(_) => {
                let was_installed = {
                    let mut st = install_state.lock().unwrap_or_else(|e| e.into_inner());
                    if *st == RenderInstallState::Installed {
                        true
                    } else {
                        *st = RenderInstallState::Cancelled;
                        false
                    }
                };
                if was_installed {
                    let mpv_keep = mpv.clone();
                    let _ = app.run_on_main_thread(move || {
                        let _keep = &mpv_keep;
                        let _ = crate::mpv_render_mac::uninstall();
                    });
                }
                eprintln!("[harbor::mpv_mac] install timed out");
                return Err("mac render install timeout".into());
            }
        }
    }

    #[cfg(target_os = "linux")]
    if use_render_api {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "main window missing for render API install".to_string())?;
        let install_state = Arc::new(std::sync::Mutex::new(RenderInstallState::Pending));
        let install_state_main = install_state.clone();
        let mpv_for_main = mpv.clone();
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
        let _ = app.run_on_main_thread(move || {
            let _keep_alive = &mpv_for_main;
            if *install_state_main.lock().unwrap_or_else(|e| e.into_inner())
                == RenderInstallState::Cancelled
            {
                let _ = tx.send(Err("cancelled".into()));
                return;
            }
            let res = (|| {
                let p = std::ptr::NonNull::new(mpv_for_main.ctx.as_ptr())
                    .ok_or_else(|| "null mpv ctx".to_string())?;
                crate::mpv_render_linux::prepare(p)?;
                let gtk_window = window.gtk_window().map_err(|e| format!("gtk_window: {:?}", e))?;
                let vbox = window.default_vbox().map_err(|e| format!("default_vbox: {:?}", e))?;
                crate::mpv_render_linux::install(&gtk_window, &vbox)
            })();
            let mut uninstall_needed = false;
            if res.is_ok() {
                let mut st = install_state_main.lock().unwrap_or_else(|e| e.into_inner());
                if *st == RenderInstallState::Cancelled {
                    uninstall_needed = true;
                } else {
                    *st = RenderInstallState::Installed;
                }
            }
            if uninstall_needed {
                let _ = crate::mpv_render_linux::uninstall();
                let _ = tx.send(Err("cancelled".into()));
                return;
            }
            let _ = tx.send(res);
        });
        match tokio::time::timeout(std::time::Duration::from_millis(3000), rx).await {
            Ok(Ok(Ok(()))) => eprintln!("[harbor::mpv_linux] install OK"),
            Ok(Ok(Err(e))) => {
                eprintln!("[harbor::mpv_linux] install failed: {}", e);
                return Err(format!("linux render install: {}", e));
            }
            Ok(Err(_)) | Err(_) => {
                let was_installed = {
                    let mut st = install_state.lock().unwrap_or_else(|e| e.into_inner());
                    if *st == RenderInstallState::Installed {
                        true
                    } else {
                        *st = RenderInstallState::Cancelled;
                        false
                    }
                };
                if was_installed {
                    let mpv_keep = mpv.clone();
                    let _ = app.run_on_main_thread(move || {
                        let _keep = &mpv_keep;
                        let _ = crate::mpv_render_linux::uninstall();
                    });
                }
                eprintln!("[harbor::mpv_linux] install timed out");
                return Err("linux render install timeout".into());
            }
        }
    }
    let is_live = args.is_live.unwrap_or(false);
    let local_or_loopback = is_local_or_loopback_source(&args.url);
    if is_live {
        let _ = mpv.set_property("cache", "yes");
        let _ = mpv.set_property("cache-secs", "30");
        let _ = mpv.set_property("cache-pause", "yes");
        let _ = mpv.set_property("cache-pause-initial", "no");
        let _ = mpv.set_property("demuxer-max-bytes", "64MiB");
        let _ = mpv.set_property("demuxer-max-back-bytes", "16MiB");
        let _ = mpv.set_property("demuxer-readahead-secs", "20");
        let _ = mpv.set_property("network-timeout", "60");
        let _ = mpv.set_property("stream-lavf-o", "reconnect=1,reconnect_streamed=1,reconnect_delay_max=5,reconnect_on_network_error=1");
        let _ = mpv.set_property("stream-buffer-size", "1MiB");
    } else {
        let _ = mpv.set_property("cache", "yes");
        // Five minutes and half a gigabyte of read-ahead meant a paused episode
        // kept pulling — and writing to disk — long after the viewer had stepped
        // away. Two minutes still rides out a P2P stall without downloading the
        // rest of the episode to sit on it.
        let _ = mpv.set_property("cache-secs", "120");
        let _ = mpv.set_property("cache-pause", "yes");
        let _ = mpv.set_property("demuxer-max-bytes", "256MiB");
        let _ = mpv.set_property("demuxer-max-back-bytes", "32MiB");
        let _ = mpv.set_property("demuxer-readahead-secs", "120");
        if !local_or_loopback {
            if let Ok(base) = crate::profile_dir::cache_dir(&app) {
                let dir = base.join("mpv-cache");
                let _ = std::fs::create_dir_all(&dir);
                let sweep_dir = dir.clone();
                std::thread::spawn(move || sweep_stale_cache(&sweep_dir));
                if let Some(s) = dir.to_str() {
                    let _ = mpv.set_property("cache-dir", s);
                }
            }
            let _ = mpv.set_property("cache-on-disk", "yes");
        } else {
            let _ = mpv.set_property("cache-on-disk", "no");
        }
        // A connection that died while the video sat paused is only noticed once
        // this elapses: at ten minutes, pressing play left the viewer staring at a
        // still frame long enough to assume the button had not worked. A minute is
        // still far more patience than a stream that is coming back needs.
        let _ = mpv.set_property("network-timeout", "60");
        let _ = mpv.set_property("stream-lavf-o", "reconnect=1,reconnect_streamed=1,reconnect_delay_max=10,reconnect_on_network_error=1");
        // Keep low-level stream read buffer nimble (2MiB) so initial probe and
        // seeks flush minimal bytes while demuxer-max-bytes handles 256MiB cache.
        let _ = mpv.set_property("stream-buffer-size", "2MiB");
    }
    if want_embed {
        let _ = mpv.set_property("sub-visibility", "no");
        let _ = mpv.set_property("secondary-sub-visibility", "no");
    }

    if let Some(fonts) = crate::fonts::locate_fonts_dir(&app) {
        if let Some(s) = fonts.to_str() {
            let _ = mpv.set_property("sub-fonts-dir", s);
        }
    }
    let _ = mpv.set_property("sub-font-provider", "auto");
    let _ = mpv.set_property("sub-font", "Noto Sans JP");
    let _ = mpv.set_property("embeddedfonts", "yes");
    let _ = mpv.set_property("sub-codepage", "utf8:cp1252");

    if let Some(subs) = &args.subtitles {
        for s in subs {
            let _ = mpv_argv_command(&mpv, &["sub-add", &s.url, "auto"]);
        }
    }

    if let Some(extra) = args.extra_options.as_deref() {
        apply_extra_mpv_options(&mpv, extra);
    }

    if is_live {
        for (k, v) in [
            ("scale", "bilinear"),
            ("dscale", "bilinear"),
            ("cscale", "bilinear"),
            ("dither", "no"),
            ("deband", "no"),
            ("correct-downscaling", "no"),
            ("linear-downscaling", "no"),
            ("sigmoid-upscaling", "no"),
            ("hdr-compute-peak", "no"),
            ("interpolation", "no"),
        ] {
            let _ = mpv.set_property(k, v);
        }
    }

    let mpv_arc = mpv;

    let event_ctx = EventContext::new(mpv_arc.ctx);
    for (name, id, kind) in OBSERVED_PROPS {
        if let Err(e) = event_ctx.observe_property(name, kind.fmt(), *id) {
            eprintln!("[mpv] observe {} failed: {}", name, e);
        }
    }
    let startup = StartupCache::new(&mpv_arc, is_live);
    spawn_event_loop(
        app.clone(), mpv_arc.clone(), event_ctx, want_embed,
        args.mac_edr.unwrap_or(false), startup,
    );

    eprintln!("[harbor::mpv] loadfile {}", args.url);
    let hint = args.startup_subtitle_lang.as_deref().filter(|lang| {
        lang.len() == 2 && lang.bytes().all(|b| b.is_ascii_lowercase())
            && crate::torrent_engine::parse_stream_url(&args.url).is_some()
    });
    let loaded = if let Some(lang) = hint {
        let options = format!("slang={lang},sid=auto");
        startup.command(&mpv_arc, &["loadfile", &args.url, "replace", "0", &options])
    } else {
        startup.command(&mpv_arc, &["loadfile", &args.url, "replace"])
    };
    if let Err(e) = loaded {
        eprintln!("[harbor::mpv] loadfile FAILED: {}", e);
        #[cfg(target_os = "macos")]
        if use_render_api {
            let mpv_keep = mpv_arc.clone();
            let _ = app.run_on_main_thread(move || {
                let _keep = &mpv_keep;
                let _ = crate::mpv_render_mac::uninstall();
            });
        }
        #[cfg(target_os = "linux")]
        if use_render_api {
            let mpv_keep = mpv_arc.clone();
            let _ = app.run_on_main_thread(move || {
                let _keep = &mpv_keep;
                let _ = crate::mpv_render_linux::uninstall();
            });
        }
        return Err(format!("loadfile: {}", e));
    }
    eprintln!("[harbor::mpv] loadfile OK");

    *g = Some(MpvSession {
        mpv: mpv_arc,
        startup,
        #[cfg(windows)]
        embedded: embed_hwnd.is_some(),
        #[cfg(target_os = "linux")]
        embedded: use_render_api,
    });
    drop(g);

    #[cfg(not(windows))]
    let _ = embed_hwnd;
    Ok(())
}

#[cfg(windows)]
fn reassert_hdr_colorspace(mpv: &Arc<Mpv>) {
    let _ = mpv.set_property("target-peak", "10000");
    std::thread::sleep(Duration::from_millis(60));
    let _ = mpv.set_property("target-peak", "auto");
}

#[cfg(target_os = "macos")]
fn apply_mac_edr(app: &AppHandle, mpv: &Arc<Mpv>, active: bool) {
    let primaries = mpv
        .get_property::<String>("video-params/primaries")
        .unwrap_or_default();
    let bt2020 = primaries == "bt.2020";
    if active {
        let _ = mpv.set_property("icc-profile-auto", "no");
        let _ = mpv.set_property("target-prim", if bt2020 { "bt.2020" } else { "display-p3" });
        let _ = mpv.set_property("target-trc", "pq");
        let _ = mpv.set_property("target-peak", "auto");
    } else {
        let _ = mpv.set_property("target-trc", "auto");
        let _ = mpv.set_property("target-prim", "auto");
        let _ = mpv.set_property("target-peak", "auto");
    }
    let _ = app.run_on_main_thread(move || {
        crate::mpv_render_mac::set_hdr_active(active, bt2020);
    });
}

fn spawn_event_loop(
    app: AppHandle,
    mpv_keepalive: Arc<Mpv>,
    mut ctx: EventContext,
    embedded: bool,
    mac_edr: bool,
    startup: StartupCache,
) {
    std::thread::spawn(move || {
        let mut last_timepos: Option<std::time::Instant> = None;
        let mut load_timer = crate::playback_metrics::LoadTimer::default();
        let mut restore_by = None;
        #[cfg(windows)]
        let reassert_gen = Arc::new(std::sync::atomic::AtomicU64::new(0));
        #[cfg(not(windows))]
        let _ = embedded;
        #[cfg(not(target_os = "macos"))]
        let _ = mac_edr;
        loop {
            let res = ctx.wait_event(0.5);
            // A missed restart or a decoder needing more data must not leave the
            // small startup window in place for the rest of the episode.
            if restore_by.is_some_and(|deadline| std::time::Instant::now() >= deadline)
                && !matches!(&res, Some(Ok(Event::EndFile(_) | Event::StartFile | Event::Shutdown)))
            {
                startup.restore(&mpv_keepalive);
                restore_by = None;
            }
            match res {
                Some(Ok(event)) => {
                    let mut shutdown = false;
                    if matches!(event, Event::Shutdown) {
                        shutdown = true;
                    }
                    if let Event::EndFile(reason) = &event {
                        let peak = crate::playback_metrics::peak_memory_mb()
                            .map_or("?".to_string(), |mb| mb.to_string());
                        eprintln!("[harbor::mpv] end-file reason={:?}, peak memory {} MB", reason, peak);
                    }
                    match &event {
                        Event::StartFile => {
                            restore_by = None;
                            load_timer.on_start(std::time::Instant::now());
                        }
                        Event::EndFile(_) => restore_by = None,
                        Event::FileLoaded => {
                            let now = std::time::Instant::now();
                            load_timer.on_loaded(now);
                            if startup.is_limited(&mpv_keepalive) {
                                restore_by = Some(now + Duration::from_secs(5));
                            }
                        }
                        Event::PlaybackRestart => {
                            if let Some(line) = load_timer.on_restart(std::time::Instant::now()) {
                                eprintln!("{line}");
                            }
                            if restore_by.take().is_some() {
                                startup.restore(&mpv_keepalive);
                            }
                        }
                        _ => {}
                    }
                    if let Event::PropertyChange { name, .. } = &event {
                        if *name == "time-pos" {
                            let now = std::time::Instant::now();
                            if let Some(prev) = last_timepos {
                                if now.duration_since(prev).as_millis() < 200 {
                                    continue;
                                }
                            }
                            last_timepos = Some(now);
                        }
                    }
                    #[cfg(windows)]
                    if embedded {
                        if let Event::PropertyChange { name, .. } = &event {
                            if *name == "video-params/gamma" {
                                let gen = reassert_gen
                                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
                                    + 1;
                                let gen_arc = reassert_gen.clone();
                                let mpv2 = mpv_keepalive.clone();
                                let app3 = app.clone();
                                std::thread::spawn(move || {
                                    std::thread::sleep(Duration::from_millis(250));
                                    if gen_arc.load(std::sync::atomic::Ordering::Relaxed) != gen {
                                        return;
                                    }
                                    let gamma = mpv2
                                        .get_property::<String>("video-params/gamma")
                                        .unwrap_or_default();
                                    if gamma != "pq" && gamma != "hlg" {
                                        return;
                                    }
                                    let hdr = app3
                                        .get_webview_window("main")
                                        .and_then(|w| w.hwnd().ok())
                                        .map(|h| monitor_hdr_active(h.0 as isize))
                                        .unwrap_or(false);
                                    if hdr {
                                        reassert_hdr_colorspace(&mpv2);
                                    }
                                });
                            }
                        }
                    }
                    #[cfg(target_os = "macos")]
                    if mac_edr {
                        if let Event::PropertyChange { name, .. } = &event {
                            if *name == "video-params/gamma" {
                                let gamma = mpv_keepalive
                                    .get_property::<String>("video-params/gamma")
                                    .unwrap_or_default();
                                let active = gamma == "pq" || gamma == "hlg";
                                apply_mac_edr(&app, &mpv_keepalive, active);
                            }
                        }
                    }
                    let payload = event_to_payload(event);
                    if let Some(p) = payload {
                        let _ = app.emit("mpv://event", p);
                    }
                    if shutdown {
                        break;
                    }
                }
                Some(Err(e)) => {
                    eprintln!("[mpv] event err: {}", e);
                    if matches!(e, libmpv2::Error::Raw(-13 | -16)) {
                        let _ = app.emit("mpv://event", json!({ "event": "end-file", "reason": "error" }));
                    }
                }
                None => {}
            }
        }
        drop(mpv_keepalive);
    });
}

fn event_to_payload(event: Event) -> Option<Value> {
    match event {
        Event::PropertyChange { name, change, .. } => {
            let data = match change {
                PropertyData::Str(s) => Value::String(s.to_string()),
                PropertyData::OsdStr(s) => Value::String(s.to_string()),
                PropertyData::Flag(b) => Value::Bool(b),
                PropertyData::Int64(i) => json!(i),
                PropertyData::Double(f) => json!(f),
                PropertyData::Node(n) => mpv_node_to_json(n),
            };
            Some(json!({ "event": "property-change", "name": name, "data": data }))
        }
        Event::EndFile(reason) => {
            let reason = match reason {
                0 => "eof",
                2 => "stop",
                3 => "quit",
                4 => "error",
                5 => "redirect",
                _ => "other",
            };
            Some(json!({ "event": "end-file", "reason": reason }))
        }
        Event::FileLoaded => Some(json!({ "event": "file-loaded" })),
        Event::PlaybackRestart => Some(json!({ "event": "playback-restart" })),
        Event::Seek => Some(json!({ "event": "seek" })),
        Event::Shutdown => Some(json!({ "event": "shutdown" })),
        Event::LogMessage { prefix, level, text, .. } => {
            Some(json!({ "event": "log", "prefix": prefix, "level": level, "text": text }))
        }
        _ => None,
    }
}

fn mpv_node_to_json(node: MpvNode) -> Value {
    match node {
        MpvNode::None => Value::Null,
        MpvNode::String(s) => Value::String(s),
        MpvNode::Flag(b) => Value::Bool(b),
        MpvNode::Int64(i) => json!(i),
        MpvNode::Double(f) => json!(f),
        MpvNode::ArrayIter(it) => Value::Array(it.map(mpv_node_to_json).collect()),
        MpvNode::MapIter(it) => {
            let mut obj = serde_json::Map::new();
            for (k, v) in it {
                obj.insert(k, mpv_node_to_json(v));
            }
            Value::Object(obj)
        }
    }
}

#[tauri::command]
pub async fn mpv_command(
    state: State<'_, MpvState>,
    cmd: Vec<Value>,
) -> Result<(), String> {
    let (mpv, startup) = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| (s.mpv.clone(), s.startup)).ok_or_else(|| "mpv not started".to_string())?
    };
    if cmd.is_empty() {
        return Err("empty command".into());
    }
    let head = cmd[0].as_str().ok_or_else(|| "first arg must be string".to_string())?;
    if !MPV_ALLOWED_COMMANDS.contains(&head) {
        return Err(format!("mpv command not allowed: {}", head));
    }
    let tail: Vec<String> = cmd[1..].iter().map(value_to_arg).collect();
    let mut argv: Vec<&str> = Vec::with_capacity(tail.len() + 1);
    argv.push(head);
    for s in &tail {
        argv.push(s.as_str());
    }
    startup.command(&mpv, &argv)
}

const MPV_ALLOWED_COMMANDS: &[&str] = &[
    "af", "seek", "stop", "frame-step", "frame-back-step", "loadfile",
];

fn mpv_property_blocked(name: &str) -> bool {
    let n = name.trim().trim_start_matches('-').to_ascii_lowercase();
    const BLOCKED: &[&str] = &[
        "script",
        "input-",
        "load-scripts",
        "ytdl-raw",
        "ytdl-path",
        "screenshot-directory",
        "screenshot-template",
        "sub-add",
        "log-file",
        "stream-record",
        "dump-stats",
        "config-dir",
        "audio-file",
    ];
    BLOCKED.iter().any(|b| n.starts_with(b))
}

fn value_to_arg(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Bool(b) => if *b { "yes".into() } else { "no".into() },
        Value::Number(n) => n.to_string(),
        Value::Null => String::new(),
        _ => v.to_string(),
    }
}

#[tauri::command]
pub async fn mpv_set_property(
    state: State<'_, MpvState>,
    name: String,
    value: Value,
) -> Result<(), String> {
    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
    };
    if mpv_property_blocked(&name) {
        return Err(format!("mpv property not allowed: {}", name));
    }
    let str_val = value_to_arg(&value);
    mpv.set_property(&name, str_val.as_str()).map_err(|e| format!("set {}: {}", name, e))
}

#[tauri::command]
pub async fn mpv_get_property(
    state: State<'_, MpvState>,
    name: String,
) -> Result<Value, String> {
    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
    };
    let s = mpv
        .get_property::<String>(&name)
        .map_err(|e| format!("get {}: {}", name, e))?;
    Ok(match s.parse::<f64>() {
        Ok(n) if n.is_finite() => serde_json::json!(n),
        _ => Value::String(s),
    })
}

#[tauri::command]
pub async fn mpv_set_geometry(
    app: AppHandle,
    state: State<'_, MpvState>,
    geom: MpvGeometry,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let embedded = {
            let g = state.inner.lock().await;
            g.as_ref().map(|s| s.embedded).unwrap_or(false)
        };
        if embedded {
            return position_embedded_mpv_child(
                &app,
                geom.css_left,
                geom.css_top,
                geom.css_width,
                geom.css_height,
                geom.css_view_w,
                geom.css_view_h,
            );
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = &state;
        let x = geom.css_left;
        let y = geom.css_top;
        let w = geom.css_view_w;
        let h = geom.css_view_h;
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let _ = app.run_on_main_thread(move || {
            let _ = crate::mpv_render_mac::resize_to(x, y, w, h);
            let _ = tx.send(());
        });
        let _ = tokio::time::timeout(std::time::Duration::from_millis(300), rx).await;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        let embedded = {
            let g = state.inner.lock().await;
            g.as_ref().map(|s| s.embedded).unwrap_or(false)
        };
        if embedded {
            let x = geom.css_left;
            let y = geom.css_top;
            let w = geom.css_width;
            let h = geom.css_height;
            let css_view_w = geom.css_view_w;
            let css_view_h = geom.css_view_h;
            let (tx, rx) = tokio::sync::oneshot::channel::<()>();
            let _ = app.run_on_main_thread(move || {
                let _ = crate::mpv_render_linux::resize_to(x, y, w, h, css_view_w, css_view_h);
                let _ = tx.send(());
            });
            let _ = tokio::time::timeout(std::time::Duration::from_millis(300), rx).await;
            return Ok(());
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        #[cfg(all(not(windows), not(target_os = "linux")))]
        let _ = app;

        let mpv = {
            let g = state.inner.lock().await;
            g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
        };
        let geo = format!(
            "{}x{}+{}+{}",
            geom.css_width as i32, geom.css_height as i32, geom.css_left as i32, geom.css_top as i32
        );
        mpv.set_property("geometry", geo.as_str()).map_err(|e| format!("geometry: {}", e))
    }
}

#[tauri::command]
pub fn mpv_export_log(app: AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let src = crate::profile_dir::data_dir(&app)?.join("harbor-mpv.log");
    if !src.exists() {
        return Err("No player log yet. Play something first, then export.".into());
    }
    let dl = app.path().download_dir().map_err(|e| e.to_string())?;
    let dst = dl.join("harbor-mpv-log.txt");
    // mpv logs every loadfile URL in full; a debrid link carries its token, and this
    // export is meant to be attached to bug reports.
    let raw = std::fs::read(&src).map_err(|e| format!("read: {}", e))?;
    let text = crate::app_log::redact_text(&String::from_utf8_lossy(&raw));
    std::fs::write(&dst, text).map_err(|e| format!("write: {}", e))?;
    Ok(dst.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn mpv_force_below(_app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        if MPV_HDR_STAGE.load(std::sync::atomic::Ordering::Relaxed)
            && _app
                .get_webview_window(crate::hdr_overlay::HDR_OVERLAY_LABEL)
                .is_some()
        {
            return Ok(());
        }
        use windows::Win32::Foundation::{HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumChildWindows, GetClassNameW, SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE,
            SWP_NOSIZE,
        };
        let window = _app
            .get_webview_window("main")
            .ok_or_else(|| "main window missing".to_string())?;
        let parent_hwnd = window.hwnd().map_err(|e| format!("hwnd: {}", e))?;

        struct EnumState {
            mpv_hwnds: Vec<isize>,
        }
        let mut state = EnumState { mpv_hwnds: Vec::new() };
        let state_ptr = &mut state as *mut EnumState;

        unsafe extern "system" fn enum_proc(
            hwnd: HWND,
            lparam: LPARAM,
        ) -> windows::core::BOOL {
            let mut class_buf = [0u16; 256];
            let class_len = GetClassNameW(hwnd, &mut class_buf);
            let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
            let s = lparam.0 as *mut EnumState;
            if class_name == "mpv" || class_name.starts_with("mpv ") {
                (*s).mpv_hwnds.push(hwnd.0 as isize);
            }
            windows::core::BOOL(1)
        }

        unsafe {
            let _ = EnumChildWindows(
                Some(parent_hwnd),
                Some(enum_proc),
                LPARAM(state_ptr as isize),
            );
            for h in state.mpv_hwnds {
                let _ = SetWindowPos(
                    HWND(h as *mut _),
                    Some(HWND_BOTTOM),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
                );
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn mpv_set_hdr_stage(_app: AppHandle, active: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        MPV_HDR_STAGE.store(active, std::sync::atomic::Ordering::Relaxed);
        if let Ok(mut guard) = MPV_POS_LAST_RECT.lock() {
            *guard = None;
        }
    }
    #[cfg(not(windows))]
    let _ = active;
    Ok(())
}

/// Pure HDR/SDR pipeline decision shared across Windows HDR/SDR fallback and macOS EDR.
pub(crate) fn resolve_hdr_pipeline_options(
    hdr_to_sdr: bool,
    display_hdr_active: bool,
    is_windows: bool,
    is_macos: bool,
) -> Vec<(&'static str, &'static str)> {
    // Explicit HDR→SDR toggle OR Windows running on an SDR-only monitor:
    // automatically engage perceptual spline tone-mapping instead of washed-out passthrough.
    if hdr_to_sdr || (is_windows && !display_hdr_active) {
        return vec![
            ("tone-mapping", "spline"),
            ("gamut-mapping-mode", "perceptual"),
            ("hdr-compute-peak", "yes"),
            ("hdr-contrast-recovery", "0.30"),
            ("hdr-peak-percentile", "99.995"),
            ("dither-depth", "auto"),
        ];
    }
    if is_windows || is_macos {
        return vec![("target-colorspace-hint", "yes")];
    }
    Vec::new()
}

#[tauri::command]
pub async fn display_hdr_active(_app: AppHandle) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        let window = match _app.get_webview_window("main") {
            Some(w) => w,
            None => return Ok(false),
        };
        let hwnd = match window.hwnd() {
            Ok(h) => h,
            Err(_) => return Ok(false),
        };
        return Ok(monitor_hdr_active(hwnd.0 as isize));
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let window = match _app.get_webview_window("main") {
            Some(w) => w,
            None => return Ok(false),
        };
        let ns_window_ptr = match window.ns_window() {
            Ok(ptr) => ptr as i64,
            Err(_) => return Ok(false),
        };
        let (tx, rx) = tokio::sync::oneshot::channel::<bool>();
        if _app
            .run_on_main_thread(move || {
                let _ = tx.send(crate::mpv_render_mac::window_supports_edr(ns_window_ptr));
            })
            .is_err()
        {
            return Ok(false);
        }
        Ok(rx.await.unwrap_or(false))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Ok(false)
    }
}

#[cfg(windows)]
fn monitor_hdr_active(hwnd_raw: isize) -> bool {
    use windows::core::Interface;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Dxgi::Common::DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020;
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, IDXGIOutput6, DXGI_ERROR_NOT_FOUND,
    };
    use windows::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;

    let hwnd = HWND(hwnd_raw as *mut _);
    let target_monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    let mut win_rect = RECT::default();
    let have_win_rect = unsafe { GetWindowRect(hwnd, &mut win_rect).is_ok() };

    let factory: IDXGIFactory1 = match unsafe { CreateDXGIFactory1() } {
        Ok(f) => f,
        Err(_) => return false,
    };

    let mut adapter_idx = 0u32;
    loop {
        let adapter = match unsafe { factory.EnumAdapters1(adapter_idx) } {
            Ok(a) => a,
            Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
            Err(_) => break,
        };
        adapter_idx += 1;

        let mut output_idx = 0u32;
        loop {
            let output = match unsafe { adapter.EnumOutputs(output_idx) } {
                Ok(o) => o,
                Err(_) => break,
            };
            output_idx += 1;

            let output6: IDXGIOutput6 = match output.cast() {
                Ok(o) => o,
                Err(_) => continue,
            };
            let desc = match unsafe { output6.GetDesc1() } {
                Ok(d) => d,
                Err(_) => continue,
            };

            let monitor_matches = !target_monitor.is_invalid()
                && desc.Monitor.0 as isize == target_monitor.0 as isize;
            let rect_matches = have_win_rect && {
                let d = desc.DesktopCoordinates;
                let cx = (win_rect.left + win_rect.right) / 2;
                let cy = (win_rect.top + win_rect.bottom) / 2;
                cx >= d.left && cx < d.right && cy >= d.top && cy < d.bottom
            };
            if monitor_matches || rect_matches {
                return desc.ColorSpace == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020;
            }
        }
    }
    false
}

#[tauri::command]
pub async fn mpv_save_screenshot(
    state: State<'_, MpvState>,
    path: String,
) -> Result<String, String> {
    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
    };
    if let Some(parent) = std::path::Path::new(&path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = mpv.set_property("screenshot-format", "png");
    let _ = mpv.set_property("screenshot-png-compression", "3");
    let _ = mpv.set_property("screenshot-sw", "yes");
    mpv_argv_command(&mpv, &["screenshot-to-file", path.as_str(), "video"])
        .map_err(|e| format!("screenshot-to-file: {}", e))?;
    let target = std::path::Path::new(&path).to_path_buf();
    let mut waited = 0u64;
    while waited < 3000 {
        if target.exists() {
            if let Ok(meta) = std::fs::metadata(&target) {
                if meta.len() > 0 {
                    return Ok(path);
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
        waited += 40;
    }
    Err("screenshot did not finish writing".to_string())
}

struct GifSession {
    dir: PathBuf,
    stop: Arc<std::sync::atomic::AtomicBool>,
    handle: tokio::task::JoinHandle<()>,
    captured_ms: Arc<std::sync::atomic::AtomicU64>,
}

static GIF_SESSION: std::sync::OnceLock<std::sync::Mutex<Option<GifSession>>> =
    std::sync::OnceLock::new();

fn gif_slot() -> &'static std::sync::Mutex<Option<GifSession>> {
    GIF_SESSION.get_or_init(|| std::sync::Mutex::new(None))
}

const GIF_FRAME_INTERVAL_MS: u64 = 50;
const GIF_MAX_FRAMES: u32 = 600;
const GIF_FALLBACK_FPS: f64 = 12.0;

#[derive(Serialize)]
pub struct GifResult {
    path: String,
    frames: u32,
}

#[tauri::command]
pub async fn mpv_gif_start(state: State<'_, MpvState>) -> Result<(), String> {
    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
    };
    {
        let g = gif_slot().lock().map_err(|e| format!("gif lock: {}", e))?;
        if g.is_some() {
            return Err("already recording".into());
        }
    }
    let dir = std::env::temp_dir().join(format!("harbor-gif-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("create temp dir: {}", e))?;
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop_task = stop.clone();
    let dir_task = dir.clone();
    let captured_ms = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let captured_task = captured_ms.clone();
    let handle = tokio::spawn(async move {
        let started = std::time::Instant::now();
        let _ = mpv.set_property("screenshot-format", "jpg");
        let _ = mpv.set_property("screenshot-jpeg-quality", "92");
        let _ = mpv.set_property("screenshot-sw", "yes");
        let mut frame: u32 = 0;
        while !stop_task.load(std::sync::atomic::Ordering::Relaxed) && frame < GIF_MAX_FRAMES {
            let path = dir_task.join(format!("f{:05}.jpg", frame));
            let p = path.to_string_lossy().to_string();
            if mpv_argv_command(&mpv, &["screenshot-to-file", p.as_str(), "video"]).is_ok() {
                frame += 1;
                captured_task
                    .store(started.elapsed().as_millis() as u64, std::sync::atomic::Ordering::Relaxed);
            }
            tokio::time::sleep(Duration::from_millis(GIF_FRAME_INTERVAL_MS)).await;
        }
    });
    *gif_slot().lock().map_err(|e| format!("gif lock: {}", e))? =
        Some(GifSession { dir, stop, handle, captured_ms });
    Ok(())
}

#[tauri::command]
pub async fn mpv_gif_abort() -> Result<(), String> {
    let session = { gif_slot().lock().map_err(|e| format!("gif lock: {}", e))?.take() };
    if let Some(session) = session {
        session.stop.store(true, std::sync::atomic::Ordering::Relaxed);
        let _ = session.handle.await;
        let _ = std::fs::remove_dir_all(&session.dir);
    }
    Ok(())
}

#[tauri::command]
pub async fn mpv_gif_stop(out_path: String) -> Result<GifResult, String> {
    let session = { gif_slot().lock().map_err(|e| format!("gif lock: {}", e))?.take() };
    let Some(session) = session else {
        return Err("not recording".into());
    };
    session.stop.store(true, std::sync::atomic::Ordering::Relaxed);
    let _ = session.handle.await;
    tokio::time::sleep(Duration::from_millis(300)).await;

    let mut frames: Vec<PathBuf> = std::fs::read_dir(&session.dir)
        .map_err(|e| format!("read temp dir: {}", e))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("jpg"))
        .collect();
    frames.sort();
    if frames.is_empty() {
        let _ = std::fs::remove_dir_all(&session.dir);
        return Err("no frames captured".into());
    }

    let window_ms = session.captured_ms.load(std::sync::atomic::Ordering::Relaxed);
    let n = frames.len() as f64;
    let fps = if n >= 2.0 && window_ms >= 200 {
        (n / (window_ms as f64 / 1000.0)).clamp(2.0, 30.0)
    } else {
        GIF_FALLBACK_FPS
    };
    let dur = 1.0_f64 / fps;

    let ffmpeg = crate::transcode::locate_ffmpeg().ok_or_else(|| "ffmpeg not found".to_string())?;

    let list_path = session.dir.join("frames.txt");
    let mut list = String::new();
    for f in &frames {
        let name = f.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        list.push_str(&format!("file '{}'\nduration {:.4}\n", name, dur));
    }
    if let Some(last) = frames.last() {
        let name = last.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        list.push_str(&format!("file '{}'\n", name));
    }
    std::fs::write(&list_path, list).map_err(|e| format!("write list: {}", e))?;

    if let Some(parent) = std::path::Path::new(&out_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let palette = session.dir.join("palette.png");
    let list_str = list_path.to_string_lossy().to_string();
    let palette_str = palette.to_string_lossy().to_string();
    let vf_pal = format!("fps={:.3},scale=640:-2:flags=lanczos,palettegen=stats_mode=diff", fps);
    let lavfi = format!(
        "fps={:.3},scale=640:-2:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3",
        fps
    );

    let pass1 = run_gif_ffmpeg(
        &ffmpeg,
        &["-y", "-f", "concat", "-safe", "0", "-i", &list_str, "-vf", &vf_pal, &palette_str],
    )
    .await;
    if let Err(e) = pass1 {
        let _ = std::fs::remove_dir_all(&session.dir);
        return Err(format!("palettegen: {}", e));
    }
    let pass2 = run_gif_ffmpeg(
        &ffmpeg,
        &[
            "-y", "-f", "concat", "-safe", "0", "-i", &list_str, "-i", &palette_str, "-lavfi",
            &lavfi, out_path.as_str(),
        ],
    )
    .await;
    let _ = std::fs::remove_dir_all(&session.dir);
    if let Err(e) = pass2 {
        return Err(format!("paletteuse: {}", e));
    }
    Ok(GifResult { path: out_path, frames: frames.len() as u32 })
}

async fn run_gif_ffmpeg(ffmpeg: &std::path::Path, args: &[&str]) -> Result<(), String> {
    let mut cmd = tokio::process::Command::new(ffmpeg);
    cmd.kill_on_drop(true);
    cmd.args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let status = tokio::time::timeout(Duration::from_secs(120), cmd.status())
        .await
        .map_err(|_| "ffmpeg timed out after 120s".to_string())?
        .map_err(|e| format!("spawn ffmpeg: {}", e))?;
    if !status.success() {
        return Err(format!("ffmpeg exit {:?}", status.code()));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct ClipResult {
    path: String,
    duration: f64,
}

fn validate_clip_out_path(raw: &str) -> Result<PathBuf, String> {
    use std::path::Component;
    if raw.is_empty() || raw.contains('\0') {
        return Err("invalid clip output path".to_string());
    }
    if raw.trim_start().starts_with('-') {
        return Err("clip output path must not start with '-'".to_string());
    }
    let path = PathBuf::from(raw);
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase());
    if ext.as_deref() != Some("mp4") {
        return Err("clip output path must end in .mp4".to_string());
    }
    for comp in path.components() {
        match comp {
            Component::ParentDir => {
                return Err("parent directory traversal is not allowed in clip output path".to_string());
            }
            Component::Normal(seg) => {
                let s = seg.to_string_lossy().to_ascii_lowercase();
                if matches!(s.as_str(), ".ssh" | ".gnupg" | ".aws" | ".kube" | ".docker" | ".git") {
                    return Err("clip output path targets a restricted directory".to_string());
                }
            }
            _ => {}
        }
    }
    let norm = raw.replace('\\', "/").to_ascii_lowercase();
    for blocked in [
        "/etc",
        "/private/etc",
        "/system",
        "/bin",
        "/sbin",
        "/usr",
        "/var/db",
        "/private/var/db",
    ] {
        if norm == blocked || norm.starts_with(&format!("{}/", blocked)) {
            return Err("clip output path targets a system directory".to_string());
        }
    }
    if let Ok(meta) = std::fs::symlink_metadata(&path) {
        if meta.file_type().is_symlink() {
            return Err("refusing to overwrite symlink for clip output".to_string());
        }
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let mut cur = parent.to_path_buf();
            while !cur.as_os_str().is_empty() {
                match std::fs::canonicalize(&cur) {
                    Ok(canon) => {
                        let canon_str = canon.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
                        let stripped = canon_str
                            .strip_prefix("//?/")
                            .unwrap_or(&canon_str);
                        for blocked in [
                            "/etc",
                            "/private/etc",
                            "/system",
                            "/bin",
                            "/sbin",
                            "/usr",
                            "/var/db",
                            "/private/var/db",
                        ] {
                            if stripped == blocked || stripped.starts_with(&format!("{}/", blocked)) {
                                return Err("clip output resolves into a system directory".to_string());
                            }
                        }
                        break;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                        if !cur.pop() {
                            break;
                        }
                    }
                    Err(e) => return Err(format!("invalid clip output folder: {}", e)),
                }
            }
        }
    }
    Ok(path)
}

#[tauri::command]
pub async fn mpv_clip_save(
    state: State<'_, MpvState>,
    with_subs: bool,
    before_sec: f64,
    out_path: String,
) -> Result<ClipResult, String> {
    let validated_out = validate_clip_out_path(&out_path)?;
    let out_path_str = validated_out.to_string_lossy().to_string();

    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
    };
    let src = mpv
        .get_property::<String>("path")
        .map_err(|e| format!("no source path: {}", e))?;
    let pos: f64 = mpv
        .get_property::<String>("time-pos")
        .map_err(|e| format!("no position: {}", e))?
        .trim()
        .parse()
        .map_err(|_| "bad position".to_string())?;
    let start = (pos - before_sec).max(0.0);
    let dur = pos - start;
    if dur < 0.5 {
        return Err("not enough playback to clip yet".into());
    }

    let sub_external = if with_subs {
        mpv.get_property::<String>("current-tracks/sub/external-filename")
            .ok()
            .filter(|s| !s.trim().is_empty())
    } else {
        None
    };
    let sub_id = if with_subs {
        mpv.get_property::<String>("sid")
            .ok()
            .filter(|s| s.trim() != "no" && !s.trim().is_empty())
    } else {
        None
    };

    let mpv_bin = crate::thumbs::locate_mpv().ok_or_else(|| "mpv binary not found".to_string())?;
    if let Some(parent) = validated_out.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    let _ = std::fs::remove_file(&validated_out);

    let mut cmd = tokio::process::Command::new(&mpv_bin);
    cmd.kill_on_drop(true);
    cmd.arg("--no-terminal")
        .arg("--really-quiet")
        .arg("--no-config")
        .arg("--load-scripts=no")
        .arg("--cache=yes")
        .arg("--network-timeout=60")
        .arg(format!("--start={:.3}", start))
        .arg(format!("--length={:.3}", dur))
        .arg(format!("--o={}", out_path_str))
        .arg("--of=mp4")
        .arg("--ovc=libx264")
        .arg("--ovcopts=preset=veryfast,crf=18")
        .arg("--oac=aac")
        .arg("--oacopts=b=192k");
    if with_subs {
        if let Some(ext) = &sub_external {
            cmd.arg(format!("--sub-files={}", ext));
        } else if let Some(id) = &sub_id {
            cmd.arg(format!("--sid={}", id));
        }
        cmd.arg("--sub-visibility=yes");
        cmd.arg("--sub-codepage=utf8:cp1252");
    } else {
        cmd.arg("--sid=no").arg("--no-sub");
    }
    cmd.arg("--").arg(&src);
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let status = match tokio::time::timeout(Duration::from_secs(300), cmd.status()).await {
        Ok(Ok(status)) => status,
        Ok(Err(e)) => {
            let _ = std::fs::remove_file(&validated_out);
            return Err(format!("spawn mpv encode: {}", e));
        }
        Err(_) => {
            let _ = std::fs::remove_file(&validated_out);
            return Err("clip encode timed out after 300s".to_string());
        }
    };
    if !status.success() {
        let _ = std::fs::remove_file(&validated_out);
        return Err(format!("clip encode failed (mpv exit {:?})", status.code()));
    }
    match std::fs::metadata(&validated_out) {
        Ok(m) if m.len() > 0 => Ok(ClipResult { path: out_path_str, duration: dur }),
        _ => Err("clip output missing".into()),
    }
}

#[tauri::command]
pub async fn mpv_screenshot_data_url(
    state: State<'_, MpvState>,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
    };
    let temp = std::env::temp_dir().join(format!("harbor-cw-{}.jpg", Uuid::new_v4()));
    let path_str = temp.to_string_lossy().to_string();
    let _ = mpv.set_property("screenshot-format", "jpg");
    let _ = mpv.set_property("screenshot-jpeg-quality", "72");
    let _ = mpv.set_property("screenshot-sw", "yes");
    mpv_argv_command(&mpv, &["screenshot-to-file", path_str.as_str(), "video"])
        .map_err(|e| format!("screenshot-to-file: {}", e))?;
    let mut waited = 0u64;
    while waited < 1500 {
        if temp.exists() {
            if let Ok(meta) = std::fs::metadata(&temp) {
                if meta.len() > 0 {
                    break;
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
        waited += 40;
    }
    if !temp.exists() {
        return Err("screenshot file missing".to_string());
    }
    let bytes = std::fs::read(&temp).map_err(|e| format!("read: {}", e))?;
    let _ = std::fs::remove_file(&temp);
    if bytes.is_empty() {
        return Err("screenshot empty".to_string());
    }
    let encoded = B64.encode(&bytes);
    Ok(format!("data:image/jpeg;base64,{}", encoded))
}

#[tauri::command]
pub async fn mpv_on_pip_changed(
    _app: AppHandle,
    state: State<'_, MpvState>,
    entering: bool,
) -> Result<(), String> {
    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone())
    };
    if let Some(m) = mpv {
        let _ = m.set_property("ontop", if entering { "yes" } else { "no" });
    }
    Ok(())
}

#[tauri::command]
pub async fn mpv_sub_add(
    state: State<'_, MpvState>,
    url: String,
    lang: Option<String>,
    title: Option<String>,
    select: Option<bool>,
) -> Result<(), String> {
    let mpv = {
        let g = state.inner.lock().await;
        g.as_ref().map(|s| s.mpv.clone()).ok_or_else(|| "mpv not started".to_string())?
    };
    let flag = if select.unwrap_or(true) { "select" } else { "auto" };
    let title_input = title.filter(|s| !s.is_empty()).unwrap_or_default();
    let lang_owned = lang.filter(|s| !s.is_empty()).unwrap_or_default();
    let title_for_mpv = if !title_input.is_empty() {
        title_input
    } else if !lang_owned.is_empty() {
        lang_owned.clone()
    } else {
        "Subtitle".to_string()
    };
    let cmd_name = std::ffi::CString::new("sub-add").map_err(|e| format!("cstring: {}", e))?;
    let url_c = std::ffi::CString::new(url.as_str()).map_err(|e| format!("cstring url: {}", e))?;
    let flag_c = std::ffi::CString::new(flag).map_err(|e| format!("cstring flag: {}", e))?;
    let title_c = std::ffi::CString::new(title_for_mpv.as_str()).map_err(|e| format!("cstring title: {}", e))?;
    let lang_c = if lang_owned.is_empty() {
        None
    } else {
        Some(std::ffi::CString::new(lang_owned.as_str()).map_err(|e| format!("cstring lang: {}", e))?)
    };
    let mut ptrs: Vec<*const std::os::raw::c_char> = vec![
        cmd_name.as_ptr(),
        url_c.as_ptr(),
        flag_c.as_ptr(),
        title_c.as_ptr(),
    ];
    if let Some(ref lc) = lang_c {
        ptrs.push(lc.as_ptr());
    }
    ptrs.push(std::ptr::null());
    let rc = unsafe { libmpv2_sys::mpv_command(mpv.ctx.as_ptr(), ptrs.as_mut_ptr()) };
    if rc < 0 {
        return Err(format!("sub-add failed: mpv_command rc={}", rc));
    }
    Ok(())
}

const MAX_SUB_BYTES: usize = 16 * 1024 * 1024;
const SUB_CACHE_MAX_AGE_SECS: u64 = 24 * 60 * 60;

fn sub_cache_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("harbor-subs");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn sweep_stale_sub_cache(dir: &std::path::Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let stale = entry
            .metadata()
            .and_then(|m| m.modified())
            .map(|t| t.elapsed().map(|d| d.as_secs() > SUB_CACHE_MAX_AGE_SECS).unwrap_or(false))
            .unwrap_or(false);
        if stale {
            let _ = std::fs::remove_file(&path);
        }
    }
}

fn gunzip_bounded(raw: &[u8], max_bytes: usize) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let decoder = flate2::read::GzDecoder::new(raw);
    let mut limited = decoder.take((max_bytes + 1) as u64);
    let mut decoded = Vec::with_capacity(raw.len().saturating_mul(4).min(max_bytes));
    limited
        .read_to_end(&mut decoded)
        .map_err(|e| format!("gunzip: {}", e))?;
    if decoded.len() > max_bytes {
        return Err(format!("subtitle exceeds {} byte limit", max_bytes));
    }
    Ok(decoded)
}

fn sub_extension(url: &str, content_type: Option<&str>) -> &'static str {
    let lower = url.to_lowercase();
    if lower.ends_with(".vtt") || content_type.is_some_and(|c| c.contains("vtt")) {
        return "vtt";
    }
    if lower.ends_with(".ass") || lower.ends_with(".ssa") {
        return "ass";
    }
    "srt"
}

#[tauri::command]
pub async fn sub_download(url: String) -> Result<String, String> {
    use futures_util::StreamExt;
    let parsed = url::Url::parse(&url).map_err(|e| format!("invalid url: {}", e))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!("unsupported url scheme: {}", parsed.scheme()));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .gzip(true)
        .build()
        .map_err(|e| format!("client: {}", e))?;
    let res = client
        .get(parsed)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        )
        .header("Accept", "*/*")
        .send()
        .await
        .map_err(|e| format!("fetch: {}", e))?;
    if !res.status().is_success() {
        return Err(format!("status {}", res.status()));
    }
    if let Some(len) = res.content_length() {
        if len > MAX_SUB_BYTES as u64 {
            return Err(format!("subtitle exceeds {} byte limit", MAX_SUB_BYTES));
        }
    }
    let ct = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_lowercase());
    let ext = sub_extension(&url, ct.as_deref());
    let mut stream = res.bytes_stream();
    let mut raw: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("read: {}", e))?;
        if raw.len().saturating_add(chunk.len()) > MAX_SUB_BYTES {
            return Err(format!("subtitle exceeds {} byte limit", MAX_SUB_BYTES));
        }
        raw.extend_from_slice(&chunk);
    }
    let bytes: Vec<u8> = if raw.len() >= 2 && raw[0] == 0x1f && raw[1] == 0x8b {
        gunzip_bounded(&raw, MAX_SUB_BYTES)?
    } else {
        raw
    };
    let dir = sub_cache_dir();
    sweep_stale_sub_cache(&dir);
    let id = Uuid::new_v4();
    let path = dir.join(format!("{}.{}", id, ext));
    std::fs::write(&path, &bytes).map_err(|e| format!("write: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn mpv_stop(app: AppHandle, state: State<'_, MpvState>) -> Result<(), String> {
    let mut g = state.inner.lock().await;
    if let Some(session) = g.take() {
        #[cfg(target_os = "macos")]
        {
            let (tx, rx) = tokio::sync::oneshot::channel::<()>();
            let _ = app.run_on_main_thread(move || {
                let _ = crate::mpv_render_mac::uninstall();
                let _ = session.mpv.command("quit", &[]);
                drop(session);
                let _ = tx.send(());
            });
            let _ = tokio::time::timeout(std::time::Duration::from_millis(4000), rx).await;
        }
        #[cfg(target_os = "linux")]
        {
            let (tx, rx) = tokio::sync::oneshot::channel::<()>();
            let _ = app.run_on_main_thread(move || {
                let _ = crate::mpv_render_linux::uninstall();
                let _ = session.mpv.command("quit", &[]);
                drop(session);
                let _ = tx.send(());
            });
            let _ = tokio::time::timeout(std::time::Duration::from_millis(4000), rx).await;
        }
        #[cfg(all(not(target_os = "macos"), not(target_os = "linux")))]
        {
            let _ = session.mpv.command("quit", &[]);
            drop(session);
        }
    }
    #[cfg(windows)]
    {
        if let Ok(mut guard) = MPV_POS_LAST_RECT.lock() {
            *guard = None;
        }
        MPV_POS_LAST_COUNT.store(usize::MAX, std::sync::atomic::Ordering::Relaxed);
    }
    let _ = app;
    Ok(())
}

pub(crate) fn shutdown(app: &AppHandle) {
    if let Ok(mut gif_g) = gif_slot().lock() {
        if let Some(session) = gif_g.take() {
            session.stop.store(true, std::sync::atomic::Ordering::Relaxed);
            session.handle.abort();
            let _ = std::fs::remove_dir_all(&session.dir);
        }
    }
    let Some(state) = app.try_state::<MpvState>() else {
        return;
    };
    let mut session = None;
    for _ in 0..20 {
        if let Ok(mut g) = state.inner.try_lock() {
            session = g.take();
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    if let Some(session) = session {
        #[cfg(target_os = "macos")]
        {
            let _ = crate::mpv_render_mac::uninstall();
        }
        #[cfg(target_os = "linux")]
        {
            let _ = crate::mpv_render_linux::uninstall();
        }
        let _ = session.mpv.command("quit", &[]);
        drop(session);
    }
}

#[cfg(windows)]
fn get_main_hwnd_str(app: &AppHandle) -> Option<String> {
    let window = app.get_webview_window("main")?;
    let hwnd = window.hwnd().ok()?;
    let raw: isize = hwnd.0 as isize;
    Some(raw.to_string())
}

#[cfg(target_os = "macos")]
static MAC_NSVIEW_CACHE: std::sync::OnceLock<i64> = std::sync::OnceLock::new();

#[cfg(target_os = "macos")]
fn get_main_hwnd_str(app: &AppHandle) -> Option<String> {
    if let Some(&v) = MAC_NSVIEW_CACHE.get() {
        if v == 0 {
            return None;
        }
        return Some(v.to_string());
    }
    use std::sync::mpsc;
    let window = app.get_webview_window("main")?;
    let (tx, rx) = mpsc::sync_channel::<i64>(1);
    window
        .with_webview(move |webview| {
            let raw = webview.inner() as i64;
            let _ = tx.send(raw);
        })
        .ok()?;
    let v = rx.recv_timeout(Duration::from_millis(2000)).ok()?;
    let _ = MAC_NSVIEW_CACHE.set(v);
    eprintln!("[harbor::mpv] mac: captured NSView wid={:#x}", v);
    if v == 0 {
        return None;
    }
    Some(v.to_string())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn get_main_hwnd_str(_app: &AppHandle) -> Option<String> {
    None
}

#[cfg(windows)]
const HARBOR_MPV_SUBCLASS_ID: usize = 0xA1B2C3D4;

#[cfg(windows)]
unsafe extern "system" fn mpv_subclass_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
    _id: usize,
    _data: usize,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::LRESULT;
    use windows::Win32::UI::Shell::DefSubclassProc;
    use windows::Win32::UI::WindowsAndMessaging::{HTTRANSPARENT, WM_APPCOMMAND, WM_NCHITTEST};
    if msg == WM_NCHITTEST {
        return LRESULT(HTTRANSPARENT as isize);
    }
    if msg == WM_APPCOMMAND {
        return LRESULT(1);
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

#[cfg(windows)]
static MPV_POS_LAST_COUNT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(usize::MAX);

#[cfg(windows)]
static MPV_POS_LAST_RECT: std::sync::Mutex<Option<(isize, i32, i32, u32, u32)>> =
    std::sync::Mutex::new(None);

#[cfg(windows)]
static MPV_HDR_STAGE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(windows)]
fn position_embedded_mpv_child(
    app: &AppHandle,
    css_left: f64,
    css_top: f64,
    css_width: f64,
    css_height: f64,
    css_view_w: f64,
    css_view_h: f64,
) -> Result<(), String> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::Shell::{RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::Graphics::Gdi::{RedrawWindow, RDW_ALLCHILDREN, RDW_INVALIDATE, RDW_UPDATENOW};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetClassNameW, GetWindowLongW, GetWindowTextW, SetWindowLongW,
        SetWindowPos, GWL_EXSTYLE, HWND_BOTTOM, HWND_TOP, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SWP_SHOWWINDOW, WS_EX_TRANSPARENT,
    };
    let hdr_stage = MPV_HDR_STAGE.load(std::sync::atomic::Ordering::Relaxed)
        && app
            .get_webview_window(crate::hdr_overlay::HDR_OVERLAY_LABEL)
            .is_some();
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window missing".to_string())?;
    let parent_hwnd = window.hwnd().map_err(|e| format!("hwnd: {}", e))?;

    let (x, y, w, h) = {
        use windows::Win32::Foundation::RECT;
        use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
        let mut rc = RECT::default();
        let ok = unsafe { GetClientRect(parent_hwnd, &mut rc).is_ok() };
        let (cw, ch) = (rc.right, rc.bottom);
        if !(ok && cw > 0 && ch > 0 && css_view_w > 0.5 && css_view_h > 0.5) {
            (0i32, 0i32, cw.max(1) as u32, ch.max(1) as u32)
        } else {
            let sx = cw as f64 / css_view_w;
            let sy = ch as f64 / css_view_h;
            let mut x = (css_left * sx).round() as i32;
            let mut y = (css_top * sy).round() as i32;
            let mut w = (css_width * sx).round() as i32;
            let mut h = (css_height * sy).round() as i32;
            if x.abs() <= 2 {
                w += x;
                x = 0;
            }
            if y.abs() <= 2 {
                h += y;
                y = 0;
            }
            if (x + w - cw).abs() <= 4 || css_left + css_width >= css_view_w - 2.0 {
                w = cw - x;
            }
            if (y + h - ch).abs() <= 4 || css_top + css_height >= css_view_h - 2.0 {
                h = ch - y;
            }
            (x, y, w.max(1) as u32, h.max(1) as u32)
        }
    };

    struct EnumState {
        mpv_hwnds: Vec<isize>,
        all_classes: Vec<(isize, String, String)>,
    }
    let mut state = EnumState { mpv_hwnds: Vec::new(), all_classes: Vec::new() };
    let state_ptr = &mut state as *mut EnumState;

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let mut class_buf = [0u16; 256];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
        let mut title_buf = [0u16; 256];
        let title_len = GetWindowTextW(hwnd, &mut title_buf);
        let title = String::from_utf16_lossy(&title_buf[..title_len as usize]);
        let s = lparam.0 as *mut EnumState;
        (*s).all_classes.push((hwnd.0 as isize, class_name.clone(), title.clone()));
        let is_mpv = class_name == "mpv" || class_name.starts_with("mpv ") || (class_name.is_empty() && title.starts_with("Harbor"));
        if is_mpv {
            (*s).mpv_hwnds.push(hwnd.0 as isize);
        }
        BOOL(1)
    }

    unsafe {
        let _ = EnumChildWindows(
            Some(parent_hwnd),
            Some(enum_proc),
            LPARAM(state_ptr as isize),
        );
    }

    let prev_count = MPV_POS_LAST_COUNT.swap(state.mpv_hwnds.len(), std::sync::atomic::Ordering::Relaxed);
    if prev_count != state.mpv_hwnds.len() {
        eprintln!("[harbor::mpv] enumerated {} children of main hwnd:", state.all_classes.len());
        for (h, cls, title) in &state.all_classes {
            eprintln!("  hwnd={:#x} class={:?} title={:?}", h, cls, title);
        }
        eprintln!("[harbor::mpv] mpv child matches found: {} (was {})", state.mpv_hwnds.len(), prev_count);
        eprintln!("[harbor::mpv] requested rect x={} y={} w={} h={}", x, y, w, h);
    }

    let found = state.mpv_hwnds;
    if let Some(&first) = found.first() {
        for &leftover in found.iter().skip(1) {
            let target = HWND(leftover as *mut _);
            unsafe {
                let _ = SetWindowPos(
                    target,
                    Some(HWND_BOTTOM),
                    -32000,
                    -32000,
                    1,
                    1,
                    SWP_NOACTIVATE | SWP_HIDEWINDOW,
                );
            }
        }
        let new_rect = (first, x, y, w, h);
        let prev_rect = {
            let mut guard = MPV_POS_LAST_RECT.lock().unwrap_or_else(|e| e.into_inner());
            let prev = *guard;
            *guard = Some(new_rect);
            prev
        };
        let first_position = prev_rect.map(|r| r.0) != Some(first);
        let rect_unchanged = prev_rect == Some(new_rect);
        let target = HWND(first as *mut _);
        let z = if hdr_stage { HWND_TOP } else { HWND_BOTTOM };
        unsafe {
            if first_position {
                let cur_ex = GetWindowLongW(target, GWL_EXSTYLE);
                let want_ex = if hdr_stage {
                    cur_ex & !(WS_EX_TRANSPARENT.0 as i32)
                } else {
                    cur_ex | WS_EX_TRANSPARENT.0 as i32
                };
                if cur_ex != want_ex {
                    SetWindowLongW(target, GWL_EXSTYLE, want_ex);
                }
                if hdr_stage {
                    let _ = RemoveWindowSubclass(target, Some(mpv_subclass_proc), HARBOR_MPV_SUBCLASS_ID);
                } else {
                    let _ =
                        SetWindowSubclass(target, Some(mpv_subclass_proc), HARBOR_MPV_SUBCLASS_ID, 0);
                }
                let _ = SetWindowPos(
                    target,
                    Some(z),
                    x,
                    y,
                    w as i32,
                    h as i32,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            } else if rect_unchanged {
                let _ = SetWindowPos(
                    target,
                    Some(z),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
                );
            } else {
                let _ = SetWindowPos(
                    target,
                    Some(z),
                    x,
                    y,
                    w as i32,
                    h as i32,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
            let _ = RedrawWindow(
                Some(target),
                None,
                None,
                RDW_INVALIDATE | RDW_UPDATENOW | RDW_ALLCHILDREN,
            );
        }
    }
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::{
        gunzip_bounded, is_local_or_loopback_source, mpv_property_blocked, validate_clip_out_path,
    };

    #[test]
    fn identifies_local_and_loopback_streams_to_skip_redundant_disk_cache() {
        assert!(is_local_or_loopback_source("http://127.0.0.1:49152/stream/abc/0"));
        assert!(is_local_or_loopback_source("http://localhost:11470/hash/0"));
        assert!(is_local_or_loopback_source("/Users/eybo/Movies/film.mkv"));
        assert!(is_local_or_loopback_source("file:///Users/eybo/Movies/film.mkv"));
        assert!(!is_local_or_loopback_source("https://cdn.debrid.example/video.mkv"));
        assert!(!is_local_or_loopback_source("http://192.168.1.20:8080/live.ts"));
    }

    #[test]
    fn blocks_dangerous_mpv_properties() {
        for prop in [
            "script",
            "--script",
            "script-opts",
            "input-conf",
            "load-scripts",
            "ytdl-raw-options",
            "ytdl-path",
            "screenshot-directory",
            "screenshot-template",
            "sub-add",
            "log-file",
            "stream-record",
            "dump-stats",
            "config-dir",
            "audio-file",
            "audio-files",
        ] {
            assert!(mpv_property_blocked(prop), "expected {} to be blocked", prop);
        }
        assert!(!mpv_property_blocked("pause"));
        assert!(!mpv_property_blocked("inverse-tone-mapping"));
        assert!(!mpv_property_blocked("volume"));
    }

    #[test]
    fn validates_clip_output_path_and_blocks_traversal() {
        let dir = std::env::temp_dir().join("vayra-clip-test");
        std::fs::create_dir_all(&dir).unwrap();
        let valid = dir.join("clip.mp4");
        assert!(validate_clip_out_path(&valid.to_string_lossy()).is_ok());

        assert!(validate_clip_out_path("-evil.mp4").is_err());
        assert!(validate_clip_out_path("/etc/passwd").is_err());
        assert!(validate_clip_out_path("/etc/clip.mp4").is_err());
        assert!(validate_clip_out_path(&format!("{}/../escape.mp4", dir.display())).is_err());
        assert!(validate_clip_out_path(&dir.join("clip.sh").to_string_lossy()).is_err());
        assert!(validate_clip_out_path(&dir.join(".ssh/clip.mp4").to_string_lossy()).is_err());
    }

    #[test]
    fn gunzip_bounded_rejects_oversized_payloads() {
        use flate2::write::GzEncoder;
        use flate2::Compression;
        use std::io::Write;

        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(&vec![b'A'; 1024]).unwrap();
        let gz = enc.finish().unwrap();

        assert_eq!(gunzip_bounded(&gz, 1024).unwrap().len(), 1024);
        assert!(gunzip_bounded(&gz, 512).is_err());
    }

    #[test]
    fn hdr_pipeline_falls_back_to_sdr_tonemap_on_windows_sdr_and_keeps_passthrough_on_hdr() {
        let win_sdr = super::resolve_hdr_pipeline_options(false, false, true, false);
        assert!(win_sdr.contains(&("tone-mapping", "spline")));
        assert!(win_sdr.contains(&("hdr-compute-peak", "yes")));

        let win_hdr = super::resolve_hdr_pipeline_options(false, true, true, false);
        assert_eq!(win_hdr, vec![("target-colorspace-hint", "yes")]);

        let mac_hdr = super::resolve_hdr_pipeline_options(false, true, false, true);
        assert_eq!(mac_hdr, vec![("target-colorspace-hint", "yes")]);

        let explicit_sdr = super::resolve_hdr_pipeline_options(true, true, false, true);
        assert!(explicit_sdr.contains(&("tone-mapping", "spline")));
    }
}
