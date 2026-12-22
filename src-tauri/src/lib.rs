// Modules multiplateformes (cœur : streaming, torrent, proxy, auth, réglages…).
mod app_log;
mod cast_hls;
mod cast_subs;
mod cf_relay;
mod download;
mod fd_limit;
mod user_files;
mod fonts;
mod http_fetch;
mod local_lib;
mod power;
mod profile_dir;
mod credential_queue;
mod settings_store;
mod settings_history;
mod stream_proxy;
mod streams;
mod stremio_auth;
mod now_playing;
mod connect_link;
mod connect_seal;
mod torrent_engine;
mod torrent_links;
mod trailer;
mod transcode;
mod web_server;

// Modules desktop-only : mpv, cast, fenêtres/overlays… stubbés sur Android
// pour garder la liste generate_handler! identique.
#[cfg(desktop)]
mod song_id;
#[cfg(mobile)]
#[path = "mobile_stubs/song_id.rs"]
mod song_id;
#[cfg(desktop)]
mod sub_extract;
#[cfg(mobile)]
#[path = "mobile_stubs/sub_extract.rs"]
mod sub_extract;
#[cfg(desktop)]
mod subsync;
#[cfg(mobile)]
#[path = "mobile_stubs/subsync.rs"]
mod subsync;
#[cfg(desktop)]
mod anime4k;
#[cfg(mobile)]
#[path = "mobile_stubs/anime4k.rs"]
mod anime4k;
#[cfg(desktop)]
mod browser;
#[cfg(mobile)]
#[path = "mobile_stubs/browser.rs"]
mod browser;
#[cfg(desktop)]
mod cast;
#[cfg(mobile)]
#[path = "mobile_stubs/cast.rs"]
mod cast;
#[cfg(desktop)]
mod cast_server;
#[cfg(desktop)]
mod credential_chunks;
#[cfg(mobile)]
#[path = "mobile_stubs/cast_server.rs"]
mod cast_server;
#[cfg(desktop)]
mod connect;
#[cfg(mobile)]
#[path = "mobile_stubs/connect.rs"]
mod connect;
#[cfg(desktop)]
mod discord_rp;
#[cfg(mobile)]
#[path = "mobile_stubs/discord_rp.rs"]
mod discord_rp;
#[cfg(desktop)]
mod dlna;
#[cfg(mobile)]
#[path = "mobile_stubs/dlna.rs"]
mod dlna;
#[cfg(desktop)]
mod dvr;
#[cfg(mobile)]
#[path = "mobile_stubs/dvr.rs"]
mod dvr;
#[cfg(all(desktop, not(target_os = "macos")))]
mod fullscreen;
#[cfg(target_os = "macos")]
#[path = "fullscreen_mac.rs"]
mod fullscreen;
#[cfg(mobile)]
#[path = "mobile_stubs/fullscreen.rs"]
mod fullscreen;
#[cfg(desktop)]
mod hdr_overlay;
#[cfg(mobile)]
#[path = "mobile_stubs/hdr_overlay.rs"]
mod hdr_overlay;
#[cfg(desktop)]
mod modal_overlay;
#[cfg(mobile)]
#[path = "mobile_stubs/modal_overlay.rs"]
mod modal_overlay;
#[cfg(desktop)]
mod mpv;
mod playback_metrics;
#[cfg(mobile)]
#[path = "mobile_stubs/mpv.rs"]
mod mpv;
#[cfg(desktop)]
mod proc_mem;
#[cfg(mobile)]
#[path = "mobile_stubs/proc_mem.rs"]
mod proc_mem;
#[cfg(desktop)]
mod pip;
#[cfg(mobile)]
#[path = "mobile_stubs/pip.rs"]
mod pip;
#[cfg(desktop)]
mod svp;
#[cfg(mobile)]
#[path = "mobile_stubs/svp.rs"]
mod svp;
#[cfg(desktop)]
mod thumbs;
#[cfg(mobile)]
#[path = "mobile_stubs/thumbs.rs"]
mod thumbs;
#[cfg(desktop)]
mod tray;
#[cfg(mobile)]
#[path = "mobile_stubs/tray.rs"]
mod tray;
#[cfg(desktop)]
mod webview_helpers;
#[cfg(mobile)]
#[path = "mobile_stubs/webview_helpers.rs"]
mod webview_helpers;

// VARA/VEYA sync-CLIENT: stateless bridge between the standalone broker process
// and THIS app's frontend (desktop). Stubbed on Android for handler parity.
#[cfg(desktop)]
mod vara_client;
#[cfg(mobile)]
#[path = "mobile_stubs/vara_client.rs"]
mod vara_client;

// Découverte cast bas niveau : uniquement consommée par `cast`, donc desktop-only sans stub.
#[cfg(desktop)]
mod roku;
#[cfg(desktop)]
mod airplay;

// Rendu mpv natif par plateforme.
#[cfg(target_os = "macos")]
mod mpv_render_mac;
#[cfg(target_os = "linux")]
mod mpv_render_linux;
#[cfg(target_os = "macos")]
mod pip_mac;

pub(crate) fn shutdown_services(app: &tauri::AppHandle) {
    #[cfg(desktop)]
    {
        dvr::shutdown(app);
        mpv::shutdown(app);
    }
    cast_server::stop();
    torrent_engine::stop();
    discord_rp::shutdown(app);
}

pub static CLOSE_FLUSH_DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static CLOSE_IN_PROGRESS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(all(desktop, not(target_os = "macos")))]
fn emit_window_fullscreen_state(window: &tauri::Window) {
    use tauri::Emitter;
    let event = if window.is_fullscreen().unwrap_or(false) {
        "fs://entered"
    } else {
        "fs://exited"
    };
    let _ = window.emit(event, ());
}

#[tauri::command]
fn vayra_flush_done() {
    CLOSE_FLUSH_DONE.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
fn close_aux_windows(app: tauri::AppHandle) {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        for (label, window) in app.webview_windows() {
            if label != "main" {
                let _ = window.close();
            }
        }
    }
    #[cfg(not(desktop))]
    let _ = &app;
}

#[tauri::command]
async fn deeplink_set_stremio(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_deep_link::DeepLinkExt;
    if enabled {
        app.deep_link()
            .register("stremio")
            .map_err(|e| format!("register stremio: {}", e))?;
    } else {
        let _ = app.deep_link().unregister("stremio");
    }
    Ok(())
}

#[tauri::command]
async fn deeplink_is_stremio_registered(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_deep_link::DeepLinkExt;
    app.deep_link()
        .is_registered("stremio")
        .map_err(|e| e.to_string())
}

const MAX_TEMP_SUBTITLE_BYTES: usize = 16 * 1024 * 1024;
static TEMP_SUBTITLE_SEQUENCE: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);

fn valid_subtitle_extension(extension: &str) -> bool {
    matches!(extension, "srt" | "vtt")
}

#[tauri::command]
fn write_subtitle_temp_file(extension: String, contents: String) -> Result<String, String> {
    use std::io::Write;

    if !valid_subtitle_extension(&extension) {
        return Err("unsupported subtitle extension".into());
    }
    if contents.len() > MAX_TEMP_SUBTITLE_BYTES {
        return Err("subtitle file is too large".into());
    }

    let directory = std::env::temp_dir().join("vayra-subs");
    std::fs::create_dir_all(&directory).map_err(|_| "could not create subtitle temp folder")?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "system clock is unavailable")?
        .as_nanos();

    for _ in 0..8 {
        let sequence = TEMP_SUBTITLE_SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let target = directory.join(format!(
            "vayra-subtitle-{}-{now}-{sequence}.{extension}",
            std::process::id()
        ));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut file) => {
                if file.write_all(contents.as_bytes()).is_err() {
                    let _ = std::fs::remove_file(&target);
                    return Err("could not write subtitle temp file".into());
                }
                return Ok(target.to_string_lossy().into_owned());
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("could not create subtitle temp file".into()),
        }
    }
    Err("could not allocate subtitle temp file".into())
}

#[cfg(test)]
mod subtitle_temp_file_tests {
    use super::{valid_subtitle_extension, write_subtitle_temp_file};

    #[test]
    fn only_expected_subtitle_extensions_are_allowed() {
        assert!(valid_subtitle_extension("srt"));
        assert!(valid_subtitle_extension("vtt"));
        assert!(!valid_subtitle_extension("../txt"));
        assert!(!valid_subtitle_extension("ass"));
    }

    #[test]
    fn creates_a_new_file_only_inside_the_subtitle_temp_folder() {
        let path = write_subtitle_temp_file("srt".into(), "subtitle".into()).unwrap();
        let target = std::path::PathBuf::from(path);
        assert_eq!(target.parent().and_then(|p| p.file_name()), Some("vayra-subs".as_ref()));
        assert_eq!(target.extension(), Some("srt".as_ref()));
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "subtitle");
        std::fs::remove_file(target).unwrap();
    }
}

#[cfg(windows)]
fn make_main_transparent(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("[harbor::transparent] main window missing");
        return;
    };
    let res = window.with_webview(|webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Controller2, COREWEBVIEW2_COLOR,
        };
        use windows::core::Interface;
        let controller = webview.controller();
        match controller.cast::<ICoreWebView2Controller2>() {
            Ok(controller2) => {
                let color = COREWEBVIEW2_COLOR { A: 0, R: 0, G: 0, B: 0 };
                match controller2.SetDefaultBackgroundColor(color) {
                    Ok(()) => eprintln!("[harbor::transparent] SetDefaultBackgroundColor OK (alpha=0)"),
                    Err(e) => eprintln!("[harbor::transparent] SetDefaultBackgroundColor FAILED: {:?}", e),
                }
            }
            Err(e) => eprintln!("[harbor::transparent] cast to Controller2 FAILED: {:?}", e),
        }
    });
    if let Err(e) = res {
        eprintln!("[harbor::transparent] with_webview FAILED: {:?}", e);
    }
}

#[cfg(windows)]
const HARBOR_MAXGUARD_SUBCLASS_ID: usize = 0x4842_4D47;

#[cfg(windows)]
unsafe extern "system" fn maxguard_subclass_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
    _id: usize,
    _data: usize,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::Shell::DefSubclassProc;
    use windows::Win32::UI::WindowsAndMessaging::{MINMAXINFO, WM_GETMINMAXINFO};
    let res = DefSubclassProc(hwnd, msg, wparam, lparam);
    if msg == WM_GETMINMAXINFO {
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(monitor, &mut mi).as_bool() {
            let mmi = &mut *(lparam.0 as *mut MINMAXINFO);
            mmi.ptMaxPosition.x = mi.rcWork.left - mi.rcMonitor.left;
            mmi.ptMaxPosition.y = mi.rcWork.top - mi.rcMonitor.top;
            mmi.ptMaxSize.x = mi.rcWork.right - mi.rcWork.left;
            mmi.ptMaxSize.y = mi.rcWork.bottom - mi.rcWork.top;
        }
    }
    res
}

#[cfg(windows)]
fn install_maximize_guard(app: &tauri::AppHandle) {
    use tauri::Manager;
    use windows::Win32::UI::Shell::SetWindowSubclass;
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("[harbor::maxguard] main window missing");
        return;
    };
    let Ok(hwnd) = window.hwnd() else {
        eprintln!("[harbor::maxguard] hwnd unavailable");
        return;
    };
    unsafe {
        let _ = SetWindowSubclass(hwnd, Some(maxguard_subclass_proc), HARBOR_MAXGUARD_SUBCLASS_ID, 0);
    }
    eprintln!("[harbor::maxguard] WM_GETMINMAXINFO work-area guard installed");
}

// The single-instance plugin's hidden window is WS_VISIBLE, so Windows takes it
// for the process's main window: a polite close request (taskkill without /F,
// tools that end apps cleanly) reaches it rather than VAYRA's window. It used to
// destroy itself, which left VAYRA open but no longer single-instance: the next
// launch found the mutex, not the window, and started a second copy. The request
// now goes to the main window, which closes the app the usual way.
#[cfg(windows)]
const VAYRA_SIW_SUBCLASS_ID: usize = 0x5653_4957;

#[cfg(windows)]
unsafe extern "system" fn siw_subclass_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
    _id: usize,
    main: usize,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::DefSubclassProc;
    use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};
    if msg == WM_CLOSE {
        let _ = PostMessageW(Some(HWND(main as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0));
        return LRESULT(0);
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

#[cfg(windows)]
fn install_single_instance_close_guard(app: &tauri::AppHandle) {
    use tauri::Manager;
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::SetWindowSubclass;
    use windows::Win32::UI::WindowsAndMessaging::FindWindowW;
    let Some(main) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else {
        eprintln!("[harbor::siw] main window missing");
        return;
    };
    // Names built by tauri-plugin-single-instance (without its `semver` feature).
    let id = &app.config().identifier;
    let class = HSTRING::from(format!("{id}-sic"));
    let title = HSTRING::from(format!("{id}-siw"));
    let Ok(siw) = (unsafe { FindWindowW(&class, &title) }) else {
        eprintln!("[harbor::siw] single-instance window not found");
        return;
    };
    unsafe {
        let _ = SetWindowSubclass(siw, Some(siw_subclass_proc), VAYRA_SIW_SUBCLASS_ID, main.0 as usize);
    }
    eprintln!("[harbor::siw] close requests forwarded to the main window");
}

// Bring the main window to the foreground on Windows (e.g. restoring from the
// tray). `set_focus()` alone doesn't reliably raise a window the OS considers
// background, so restore-if-minimized then explicitly foreground the HWND.
#[cfg(windows)]
pub(crate) fn force_show_foreground(window: &tauri::WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
    }
}

#[tauri::command]
fn vayra_set_webview_memory_low(app: tauri::AppHandle, low: bool) {
    #[cfg(windows)]
    {
        use tauri::Manager;
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let _ = window.with_webview(move |webview| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows::core::Interface;
            let controller = webview.controller();
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(w3) = core.cast::<ICoreWebView2_19>() {
                    let level = if low {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                    } else {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                    };
                    let _ = w3.SetMemoryUsageTargetLevel(level);
                }
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (&app, low);
    }
}

#[tauri::command]
fn vayra_set_webview_visible(app: tauri::AppHandle, visible: bool) {
    #[cfg(windows)]
    {
        use tauri::Manager;
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let _ = window.with_webview(move |webview| unsafe {
            let _ = webview.controller().SetIsVisible(visible);
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (&app, visible);
    }
}

#[tauri::command]
fn vayra_try_suspend_webview(app: tauri::AppHandle) {
    #[cfg(windows)]
    {
        use tauri::Manager;
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let _ = window.with_webview(move |webview| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
            use webview2_com::TrySuspendCompletedHandler;
            use windows::core::Interface;
            let controller = webview.controller();
            let _ = controller.SetIsVisible(false);
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(c3) = core.cast::<ICoreWebView2_3>() {
                    let handler = TrySuspendCompletedHandler::create(Box::new(|_hr, _ok| Ok(())));
                    let _ = c3.TrySuspend(&handler);
                }
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = &app;
    }
}

#[tauri::command]
fn vayra_resume_webview(app: tauri::AppHandle) {
    #[cfg(windows)]
    {
        use tauri::Manager;
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let _ = window.with_webview(move |webview| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
            use windows::core::Interface;
            let controller = webview.controller();
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(c3) = core.cast::<ICoreWebView2_3>() {
                    let _ = c3.Resume();
                }
            }
            let _ = controller.SetIsVisible(true);
        });
    }
    #[cfg(not(windows))]
    {
        let _ = &app;
    }
}

#[cfg(desktop)]
fn ensure_window_on_screen(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (pos, size) = match (window.outer_position(), window.outer_size()) {
        (Ok(p), Ok(s)) => (p, s),
        _ => return,
    };
    let monitors = match window.available_monitors() {
        Ok(m) if !m.is_empty() => m,
        _ => return,
    };
    let ww = size.width as i32;
    let wh = size.height as i32;
    let on_screen = monitors.iter().any(|m| {
        let mp = m.position();
        let ms = m.size();
        pos.x < mp.x + ms.width as i32
            && pos.x + ww > mp.x
            && pos.y < mp.y + ms.height as i32
            && pos.y + wh > mp.y
    });
    if on_screen {
        return;
    }
    let target = window
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| monitors.into_iter().next());
    let Some(mon) = target else {
        return;
    };
    let mp = mon.position();
    let ms = mon.size();
    let cx = mp.x + (ms.width as i32 - ww).max(0) / 2;
    let cy = mp.y + (ms.height as i32 - wh).max(0) / 2;
    let _ = window.set_position(tauri::PhysicalPosition::new(cx, cy));
    eprintln!("[harbor::window] launched off-screen; recentered to {},{}", cx, cy);
}

/// Initialise `rustls-platform-verifier` (utilisé par `librqbit` -> `reqwest 0.13`)
/// avec le contexte Android de `ndk-context` avant le démarrage du moteur P2P.
#[cfg(target_os = "android")]
fn init_android_tls_verifier() {
    let ctx = ndk_context::android_context();
    if ctx.vm().is_null() || ctx.context().is_null() {
        eprintln!("[tls-verifier] android context unavailable");
        return;
    }
    // SAFETY: `ndk-context` détient une référence valide à la JavaVM et au Context Android.
    let vm = unsafe { jni22::JavaVM::from_raw(ctx.vm().cast()) };
    let res = vm.attach_current_thread_for_scope(|env| -> Result<(), jni22::errors::Error> {
        // SAFETY: `JObject` dans jni 0.22 n'a pas d'effet de bord au Drop ; `init_with_env`
        // crée sa propre référence globale via `new_global_ref`.
        let context = unsafe { jni22::objects::JObject::from_raw(env, ctx.context().cast()) };
        rustls_platform_verifier::android::init_with_env(env, context)
    });
    match res {
        Ok(()) => eprintln!("[tls-verifier] android platform verifier ready"),
        Err(e) => eprintln!("[tls-verifier] init failed: {e}"),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(target_os = "macos", windows))]
    app_log::redirect_stderr_to_log();
    app_log::init_tracing();
    fd_limit::raise();
    #[cfg(target_os = "linux")]
    mpv_render_linux::enforce_nvidia_x11();
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    trailer::sweep_cache();
    let proxy_state = tauri::async_runtime::block_on(stream_proxy::ProxyState::start())
        .unwrap_or_else(|e| {
            eprintln!("[stream-proxy] failed to start: {}", e);
            stream_proxy::ProxyState::placeholder()
        });
    let mpv_state = mpv::MpvState::new();
    let pip_state = pip::PipState::new();
    let fullscreen_state = fullscreen::FullscreenState::new();
    let thumbs_state = thumbs::ThumbsState::new();
    let dvr_state = dvr::DvrState::new();
    let vara_client_state = vara_client::VaraClientState::new();
    let modal_overlay_state = modal_overlay::ModalOverlayState::new();
    let app_builder = tauri::Builder::default();

    // Dev-only per-instance override. When `VAYRA_DATA_DIR` is set we skip the
    // single-instance guard so a SECOND desktop process can run side by side
    // (for VARA/VEYA two-instance testing). When the env var is UNSET this
    // branch always registers `single_instance`, so release behavior is byte
    // -for-byte identical to before.
    #[cfg(desktop)]
    let vayra_dev_data_dir = profile_dir::dev_data_dir();
    // Tauri ignores an absolute `dataDirectory`, so without this a dev instance
    // shares the real profile's WebView2 storage (localStorage included).
    // WebView2 reads this variable when it creates its environment and lets it
    // replace the folder wry passes. An explicit value set by the caller wins.
    #[cfg(windows)]
    if let Some(dir) = &vayra_dev_data_dir {
        if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
            std::env::set_var(
                "WEBVIEW2_USER_DATA_FOLDER",
                std::path::Path::new(dir).join("webview"),
            );
        }
    }
    #[cfg(desktop)]
    let app_builder = if vayra_dev_data_dir.is_none() {
        app_builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            use tauri::{Emitter, Manager};
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            if let Some(url) = args
                .iter()
                .find(|a| a.starts_with("harbor://") || a.starts_with("vayra://"))
            {
                let _ = app.emit("vayra:stremio-deeplink", url.clone());
            }
            #[cfg(windows)]
            if let Some(link) = torrent_links::link_from_args(&args) {
                let _ = app.emit(torrent_links::LINK_EVENT, link);
            }
        }))
    } else {
        app_builder
    };

    let app_builder = app_builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_clipboard_manager::init());

    #[cfg(desktop)]
    let app_builder = app_builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(desktop)]
    let app_builder = {
        let mut ws_builder = tauri_plugin_window_state::Builder::default().with_state_flags(
            tauri_plugin_window_state::StateFlags::SIZE
                | tauri_plugin_window_state::StateFlags::POSITION
                | tauri_plugin_window_state::StateFlags::MAXIMIZED
                | tauri_plugin_window_state::StateFlags::FULLSCREEN,
        );
        // The window-state plugin joins its filename onto the real profile's
        // `app_config_dir`; an absolute filename replaces that folder, so a dev
        // instance keeps its window state under `VAYRA_DATA_DIR`. Unset, the
        // default filename is used (unchanged).
        if let Some(dir) = profile_dir::dev_data_dir() {
            ws_builder = ws_builder
                .with_filename(dir.join(".window-state.json").to_string_lossy().into_owned());
        }
        app_builder.plugin(ws_builder.build())
    };

    let app_builder = app_builder
        .manage(proxy_state)
        .manage(mpv_state)
        .manage(pip_state)
        .manage(fullscreen_state)
        .manage(thumbs_state)
        .manage(dvr_state)
        .manage(vara_client_state)
        .manage(modal_overlay_state)
        .manage(discord_rp::DiscordState::new())
        .manage(download::DownloadState::new())
        .manage(stremio_auth::PendingAuthKey::default());

    #[cfg(target_os = "macos")]
    let app_builder = app_builder.register_uri_scheme_protocol("stremio", |ctx, request| {
        use tauri::Emitter;
        let url = request.uri().to_string();
        let _ = ctx.app_handle().emit("vayra:stremio-deeplink", url);
        tauri::http::Response::builder()
            .status(200)
            .header("content-type", "text/html; charset=utf-8")
            .body(b"<!doctype html><meta charset=\"utf-8\"><title>VAYRA</title>".to_vec())
            .unwrap()
    });

    let app_builder = app_builder
        .setup(move |app| {
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(e) = app.deep_link().register_all() {
                    eprintln!("[harbor::deep-link] register_all failed: {:?}", e);
                }
            }
            #[cfg(windows)]
            make_main_transparent(app.handle());
            #[cfg(windows)]
            install_maximize_guard(app.handle());
            #[cfg(windows)]
            install_single_instance_close_guard(app.handle());
            #[cfg(windows)]
            {
                use tauri::Manager;
                if let Ok(res) = app.path().resource_dir() {
                    let mpv = res.join("mpv.exe");
                    if mpv.exists() {
                        thumbs::set_bundled_mpv(mpv);
                    }
                }
            }
            #[cfg(desktop)]
            ensure_window_on_screen(app.handle());
            #[cfg(target_os = "macos")]
            {
                use tauri::Manager;
                if let Some(window) = app.handle().get_webview_window("main") {
                    if let Ok(ns_window) = window.ns_window() {
                        let ns_window_ptr = ns_window as i64;
                        if let Err(e) = mpv_render_mac::install_window_rounding(ns_window_ptr) {
                            eprintln!("[harbor::mac] rounding failed: {}", e);
                        }
                        // App setup runs on the main thread; Tauri owns this window.
                        let native = unsafe { &*ns_window.cast::<objc2_app_kit::NSWindow>() };
                        fullscreen::install(app.handle(), native);
                        if let Err(e) = mpv_render_mac::make_resizable(ns_window_ptr) {
                            eprintln!("[harbor::mac] resizable failed: {}", e);
                        }
                    }
                }
            }
            cast_server::ensure_started_on_setup(app.handle());
            #[cfg(target_os = "android")]
            init_android_tls_verifier();
            torrent_engine::ensure_started_on_setup(app.handle());
            #[cfg(desktop)]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || discord_rp::run_loop(handle));
            }
            #[cfg(desktop)]
            if let Err(e) = tray::build(app.handle()) {
                eprintln!("[harbor::tray] build failed: {:?}", e);
            }
            Ok(())
        });

    #[cfg(desktop)]
    let app_builder = app_builder.on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            #[cfg(not(target_os = "macos"))]
            if matches!(
                event,
                tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::Moved(_)
                    | tauri::WindowEvent::Focused(_)
                    | tauri::WindowEvent::ScaleFactorChanged { .. }
            ) {
                emit_window_fullscreen_state(window);
            }
            use tauri::Manager;
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if tray::close_to_tray() {
                        api.prevent_close();
                        let _ = window.hide();
                    } else if !CLOSE_IN_PROGRESS.swap(true, std::sync::atomic::Ordering::SeqCst) {
                        use tauri::Emitter;
                        api.prevent_close();
                        CLOSE_FLUSH_DONE.store(false, std::sync::atomic::Ordering::SeqCst);
                        let _ = window.emit("vayra://app-closing", ());
                        let w = window.clone();
                        std::thread::spawn(move || {
                            for _ in 0..24 {
                                if CLOSE_FLUSH_DONE.load(std::sync::atomic::Ordering::SeqCst) {
                                    break;
                                }
                                std::thread::sleep(std::time::Duration::from_millis(50));
                            }
                            let _ = w.destroy();
                        });
                    }
                }
                tauri::WindowEvent::Focused(focused) => {
                    use tauri::Emitter;
                    let minimized = if *focused {
                        false
                    } else {
                        window.is_minimized().unwrap_or(false)
                            || !window.is_visible().unwrap_or(true)
                    };
                    let _ = window.emit(
                        "vayra://window-activity",
                        serde_json::json!({ "focused": *focused, "minimized": minimized }),
                    );
                }
                tauri::WindowEvent::Destroyed => {
                    shutdown_services(window.app_handle());
                }
                _ => {}
            }
        });

    app_builder
        .invoke_handler(tauri::generate_handler![
            vayra_flush_done,
            close_aux_windows,
            power::power_inhibit,
            vayra_set_webview_memory_low,
            vayra_set_webview_visible,
            vayra_try_suspend_webview,
            vayra_resume_webview,
            write_subtitle_temp_file,
            song_id::recognize_now_playing,
            sub_extract::subtitle_extract,
            subsync::sync_subtitle,
            subsync::moviehash::compute_moviehash,
            cast_server::stop_stremio_sidecar,
            cast_server::cast_server_stop,
            web_server::web_serve_start,
            web_server::web_serve_stop,
            web_server::web_serve_status,
            web_server::web_serve_token,
            anime4k::anime4k_download,
            anime4k::anime4k_dir,
            svp::svp_status,
            svp::svp_launch,
            svp::svp_apply,
            settings_store::settings_read,
            settings_store::settings_write,
            settings_history::settings_history_record,
            settings_history::settings_history_list,
            settings_store::settings_secrets_read,
            settings_store::settings_secrets_write,
            settings_store::auth_secret_read,
            settings_store::auth_secret_write,
            proc_mem::vayra_process_memory,
            trailer::fetch_trailer,
            download::download_start,
            download::download_cancel,
            download::download_remove_file,
            download::download_file_exists,
            download::download_file_valid,
            download::download_available_space,
            download::download_write_subtitle_sidecar,
            user_files::vayra_list_dir_files,
            user_files::vayra_read_text_file,
            user_files::vayra_write_text_file,
            user_files::vayra_download_to_file,
            stream_proxy::proxy_register,
            stream_proxy::proxy_unregister,
            stream_proxy::proxy_gc_idle,
            cf_relay::cf_list_accounts,
            cf_relay::cf_deploy_relay,
            cf_relay::cf_delete_relay,
            cf_relay::cf_relay_status,
            mpv::mpv_probe,
            mpv::mpv_audio_devices,
            mpv::mpv_start,
            mpv::mpv_command,
            mpv::mpv_set_property,
            mpv::mpv_get_property,
            mpv::mpv_set_geometry,
            mpv::mpv_force_below,
            mpv::mpv_export_log,
            app_log::app_log_web,
            mpv::mpv_set_hdr_stage,
            mpv::display_hdr_active,
            webview_helpers::webview_reapply_transparency,
            mpv::mpv_on_pip_changed,
            mpv::mpv_screenshot_data_url,
            mpv::mpv_save_screenshot,
            mpv::mpv_gif_start,
            mpv::mpv_gif_stop,
            mpv::mpv_gif_abort,
            mpv::mpv_clip_save,
            modal_overlay::modal_overlay_open,
            modal_overlay::modal_overlay_close,
            modal_overlay::modal_overlay_emit_state,
            modal_overlay::modal_overlay_emit_action,
            modal_overlay::modal_overlay_sync,
            modal_overlay::modal_overlay_get_pending,
            hdr_overlay::hdr_overlay_open,
            hdr_overlay::hdr_overlay_close,
            hdr_overlay::hdr_overlay_hide,
            hdr_overlay::hdr_overlay_sync,
            hdr_overlay::hdr_overlay_emit_props,
            hdr_overlay::hdr_overlay_emit_action,
            mpv::mpv_sub_add,
            mpv::sub_download,
            mpv::mpv_stop,
            pip::pip_open,
            pip::pip_get_session,
            pip::pip_close,
            pip::pip_publish_state,
            pip::window_pip_enter,
            pip::window_pip_exit,
            #[cfg(target_os = "macos")]
            fullscreen::window_fullscreen_status,
            fullscreen::window_fullscreen_enter,
            fullscreen::window_fullscreen_exit,
            browser::browser_open,
            browser::browser_close,
            thumbs::thumbs_set_url,
            thumbs::thumbs_spawn_eager,
            thumbs::thumbs_get,
            thumbs::thumbs_stop,
            dvr::dvr_start,
            dvr::dvr_stop,
            dvr::dvr_list,
            dvr::dvr_default_dir,
            dvr::dvr_reveal,
            vara_client::vayra_sync_join,
            vara_client::vayra_sync_leave,
            vara_client::vayra_sync_send,
            vara_client::vayra_sync_publish,
            http_fetch::vayra_fetch,
            http_fetch::vayra_fetch_cancel,
            discord_rp::discord_set_presence,
            discord_rp::discord_clear,
            discord_rp::discord_set_enabled,
            cast::cast_discover,
            dlna::lan_ip,
            cast::cast_load,
            cast::cast_play,
            cast::cast_pause,
            cast::cast_seek,
            cast::cast_set_volume,
            cast::cast_volume_step,
            cast::cast_stop,
            cast::cast_status,
            cast_server::cast_server_status,
            cast_server::cast_server_restart,
            torrent_engine::torrent_engine_status,
            torrent_engine::torrent_engine_add,
            torrent_engine::torrent_engine_select,
            torrent_engine::torrent_engine_select_many,
            torrent_engine::torrent_engine_release,
            torrent_engine::torrent_engine_stats,
            torrent_engine::torrent_engine_remove,
            torrent_engine::torrent_engine_forget_unused,
            torrent_engine::torrent_engine_prefetch,
            torrent_engine::torrent_engine_preload,
            torrent_engine::torrent_engine_cached_files,
            torrent_engine::torrent_engine_port_status,
            torrent_engine::torrent_engine_selftest,
            torrent_engine::torrent_engine_restart,
            torrent_engine::torrent_engine_hard_reset,
            torrent_engine::torrent_engine_get_options,
            torrent_engine::torrent_engine_default_dir,
            torrent_engine::torrent_engine_set_options,
            torrent_engine::torrent_engine_lan_status,
            torrent_engine::torrent_engine_lan_start,
            torrent_engine::torrent_engine_lan_stop,
            transcode::cast_ffmpeg_present,
            transcode::probe_media_tracks,
            streams::streams_run_pipeline,
            streams::streams_parse,
            streams::streams_core_version,
            local_lib::vayra_scan_folder,
            tray::tray_set_prefs,
            tray::tray_set_custom_themes,
            stremio_auth::stremio_auth_start,
            stremio_auth::stremio_auth_take_key,
            deeplink_set_stremio,
            deeplink_is_stremio_registered,
            now_playing::now_playing_update,
            now_playing::now_playing_clear,
            playback_metrics::playback_metrics_snapshot,
            connect::connect_start,
            connect::connect_stop,
            connect::connect_rotate,
            connect::connect_status,
            connect::connect_revoke_phone,
            connect::connect_firewall,
            connect::connect_publish,
            connect::connect_publish_addons,
            connect::connect_publish_history,
            connect_link::connect_link_read,
            connect_link::connect_link_pair,
            connect_link::connect_link_start,
            connect_link::connect_link_send,
            connect_link::connect_link_send_history,
            connect_link::connect_link_forget,
            torrent_links::torrent_file_magnet,
            torrent_links::torrent_links_default,
            torrent_links::torrent_links_make_default,
            torrent_links::torrent_links_launch_link,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
