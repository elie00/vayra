use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;
use uuid::Uuid;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const PROGRESS_TICK_MS: u64 = 2000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DvrStartArgs {
    pub url: String,
    pub output_dir: String,
    pub filename: String,
    pub duration_sec: f64,
    pub channel_name: String,
    pub program_title: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DvrSession {
    pub id: String,
    pub output_path: String,
    pub channel_name: String,
    pub program_title: Option<String>,
    pub started_at_ms: i64,
    pub planned_duration_sec: f64,
    pub bytes_written: u64,
    pub elapsed_sec: f64,
    pub state: String,
    pub error: Option<String>,
}

struct ActiveRecording {
    child: Child,
    output_path: PathBuf,
    channel_name: String,
    program_title: Option<String>,
    started_at: Instant,
    started_at_ms: i64,
    planned_duration_sec: f64,
}

pub struct DvrState {
    inner: Arc<Mutex<HashMap<String, ActiveRecording>>>,
    allowed_dirs: Arc<std::sync::Mutex<HashSet<PathBuf>>>,
}

impl DvrState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
            allowed_dirs: Arc::new(std::sync::Mutex::new(HashSet::new())),
        }
    }
}

fn sanitize_filename(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => out.push('_'),
            c if c.is_control() => out.push('_'),
            c => out.push(c),
        }
    }
    let trimmed = out.trim().trim_end_matches(['.', ' ']).to_string();
    if trimmed.is_empty() {
        return "recording".into();
    }
    // Windows refuses these names, even with an extension after them.
    let stem = trimmed.split('.').next().unwrap_or_default().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'));
    if reserved { format!("_{trimmed}") } else { trimmed }
}

#[cfg(test)]
mod filename_tests {
    use super::sanitize_filename;

    #[test]
    fn names_are_valid_on_windows() {
        assert_eq!(sanitize_filename("Match: A/B?"), "Match_ A_B_");
        assert_eq!(sanitize_filename("Soir ."), "Soir");
        assert_eq!(sanitize_filename("con"), "_con");
        assert_eq!(sanitize_filename("LPT1.direct"), "_LPT1.direct");
        assert_eq!(sanitize_filename("Console"), "Console");
        assert_eq!(sanitize_filename("..."), "recording");
    }
}

fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[tauri::command]
pub async fn dvr_start(
    app: AppHandle,
    state: State<'_, DvrState>,
    args: DvrStartArgs,
) -> Result<String, String> {
    // Same lookup as thumbnails: the mpv.exe shipped beside the app comes first.
    let mpv_bin = crate::thumbs::locate_mpv().ok_or_else(|| "mpv binary not found on system".to_string())?;
    let out_dir = PathBuf::from(&args.output_dir);
    if !out_dir.exists() {
        std::fs::create_dir_all(&out_dir).map_err(|e| format!("create dir: {}", e))?;
    }
    if let Ok(canon_dir) = out_dir.canonicalize() {
        state
            .allowed_dirs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(canon_dir);
    }
    let base = sanitize_filename(&args.filename);
    let output_path = out_dir.join(format!("{}.ts", base));

    let mut cmd = Command::new(&mpv_bin);
    cmd.kill_on_drop(true);
    cmd.arg("--no-terminal")
        .arg("--quiet")
        .arg("--idle=no")
        .arg("--force-window=no")
        .arg("--vo=null")
        .arg("--ao=null")
        .arg("--cache=yes")
        .arg("--network-timeout=60")
        .arg("--user-agent=VLC/3.0.20 LibVLC/3.0.20")
        .arg(format!("--stream-record={}", output_path.display()))
        // "--" : tout ce qui suit est un fichier/URL, pas une option mpv. L'URL vient
        // d'une playlist d'addon (potentiellement non fiable) ; sans ce séparateur,
        // une "URL" comme --script=… serait interprétée comme option (exécution Lua).
        .arg("--")
        .arg(&args.url);
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let child = cmd.spawn().map_err(|e| format!("spawn mpv: {}", e))?;

    let id = Uuid::new_v4().to_string();
    let started_at = Instant::now();
    let started_at_ms = now_ms();

    {
        let mut g = state.inner.lock().await;
        g.insert(
            id.clone(),
            ActiveRecording {
                child,
                output_path: output_path.clone(),
                channel_name: args.channel_name.clone(),
                program_title: args.program_title.clone(),
                started_at,
                started_at_ms,
                planned_duration_sec: args.duration_sec,
            },
        );
    }

    let app_for_progress = app.clone();
    let state_arc = state.inner.clone();
    let id_for_progress = id.clone();
    let output_path_for_progress = output_path.clone();
    let channel_for_progress = args.channel_name.clone();
    let program_for_progress = args.program_title.clone();
    let planned_for_progress = args.duration_sec;

    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(PROGRESS_TICK_MS)).await;
            let still_active = {
                let g = state_arc.lock().await;
                g.contains_key(&id_for_progress)
            };
            if !still_active {
                break;
            }
            let bytes = tokio::fs::metadata(&output_path_for_progress)
                .await
                .map(|m| m.len())
                .unwrap_or(0);
            let elapsed = started_at.elapsed().as_secs_f64();
            let payload = DvrSession {
                id: id_for_progress.clone(),
                output_path: output_path_for_progress.to_string_lossy().to_string(),
                channel_name: channel_for_progress.clone(),
                program_title: program_for_progress.clone(),
                started_at_ms,
                planned_duration_sec: planned_for_progress,
                bytes_written: bytes,
                elapsed_sec: elapsed,
                state: "recording".into(),
                error: None,
            };
            let _ = app_for_progress.emit("dvr://progress", &payload);
            if elapsed >= planned_for_progress {
                let _ = finalize(&app_for_progress, &state_arc, &id_for_progress, None).await;
                break;
            }
        }
    });

    let app_for_done = app.clone();
    let state_arc_done = state.inner.clone();
    let id_for_done = id.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(PROGRESS_TICK_MS)).await;
            let exit = {
                let mut g = state_arc_done.lock().await;
                if let Some(rec) = g.get_mut(&id_for_done) {
                    match rec.child.try_wait() {
                        Ok(Some(status)) => Some(status.success()),
                        Ok(None) => None,
                        Err(_) => Some(false),
                    }
                } else {
                    return;
                }
            };
            if let Some(ok) = exit {
                let msg = if ok { None } else { Some("mpv exited unexpectedly".into()) };
                let _ = finalize(&app_for_done, &state_arc_done, &id_for_done, msg).await;
                return;
            }
        }
    });

    Ok(id)
}

async fn finalize(
    app: &AppHandle,
    state: &Arc<Mutex<HashMap<String, ActiveRecording>>>,
    id: &str,
    error: Option<String>,
) -> Result<(), String> {
    let mut g = state.lock().await;
    if let Some(mut rec) = g.remove(id) {
        let _ = rec.child.kill().await;
        let bytes = tokio::fs::metadata(&rec.output_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);
        let elapsed = rec.started_at.elapsed().as_secs_f64();
        let payload = DvrSession {
            id: id.to_string(),
            output_path: rec.output_path.to_string_lossy().to_string(),
            channel_name: rec.channel_name.clone(),
            program_title: rec.program_title.clone(),
            started_at_ms: rec.started_at_ms,
            planned_duration_sec: rec.planned_duration_sec,
            bytes_written: bytes,
            elapsed_sec: elapsed,
            state: if error.is_some() { "error".into() } else { "done".into() },
            error: error.clone(),
        };
        let topic = if error.is_some() { "dvr://error" } else { "dvr://done" };
        let _ = app.emit(topic, &payload);
    }
    Ok(())
}

#[tauri::command]
pub async fn dvr_stop(
    app: AppHandle,
    state: State<'_, DvrState>,
    id: String,
) -> Result<(), String> {
    finalize(&app, &state.inner, &id, None).await
}

#[tauri::command]
pub async fn dvr_list(state: State<'_, DvrState>) -> Result<Vec<DvrSession>, String> {
    let g = state.inner.lock().await;
    let mut out = Vec::with_capacity(g.len());
    for (id, rec) in g.iter() {
        let bytes = tokio::fs::metadata(&rec.output_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);
        out.push(DvrSession {
            id: id.clone(),
            output_path: rec.output_path.to_string_lossy().to_string(),
            channel_name: rec.channel_name.clone(),
            program_title: rec.program_title.clone(),
            started_at_ms: rec.started_at_ms,
            planned_duration_sec: rec.planned_duration_sec,
            bytes_written: bytes,
            elapsed_sec: rec.started_at.elapsed().as_secs_f64(),
            state: "recording".into(),
            error: None,
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn dvr_default_dir(app: AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let base = app
        .path()
        .video_dir()
        .or_else(|_| app.path().download_dir())
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("no base dir: {}", e))?;
    let dir = base.join("Harbor DVR");
    if !dir.exists() {
        let _ = std::fs::create_dir_all(&dir);
    }
    Ok(dir.to_string_lossy().to_string())
}

fn default_dvr_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for base in [
        app.path().video_dir().ok(),
        app.path().download_dir().ok(),
        app.path().app_data_dir().ok(),
    ]
    .into_iter()
    .flatten()
    {
        if let Ok(canon) = base.join("Harbor DVR").canonicalize() {
            dirs.push(canon);
        }
    }
    dirs
}

fn validate_reveal_target(path: &str, allowed_roots: &[PathBuf]) -> Result<PathBuf, String> {
    if path.is_empty() || path.contains('\0') {
        return Err("invalid path".to_string());
    }
    let raw = Path::new(path);
    if !raw.is_absolute() {
        return Err("path must be absolute".to_string());
    }
    if raw.components().any(|c| c == Component::ParentDir) {
        return Err("parent directory traversal is not allowed".to_string());
    }
    let canon = raw
        .canonicalize()
        .map_err(|e| format!("invalid DVR path: {}", e))?;
    let target_dir = if canon.is_dir() {
        canon.clone()
    } else {
        let ext = canon
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase());
        if ext.as_deref() != Some("ts") {
            return Err("DVR reveal only allows .ts recordings or DVR directories".to_string());
        }
        canon
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| "DVR path has no parent directory".to_string())?
    };
    if !allowed_roots
        .iter()
        .any(|root| target_dir.starts_with(root))
    {
        return Err("path is outside allowed DVR directories".to_string());
    }
    Ok(target_dir)
}

#[tauri::command]
pub async fn dvr_reveal(
    app: AppHandle,
    state: State<'_, DvrState>,
    path: String,
) -> Result<(), String> {
    let mut roots = default_dvr_candidates(&app);
    {
        let extra = state.allowed_dirs.lock().unwrap_or_else(|e| e.into_inner());
        roots.extend(extra.iter().cloned());
    }
    let target_dir = validate_reveal_target(&path, &roots)?;
    let target = target_dir.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("explorer").arg(&target).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(&target).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(&target).spawn();
    }
    Ok(())
}

pub(crate) fn shutdown(app: &AppHandle) {
    let Some(state) = app.try_state::<DvrState>() else {
        return;
    };
    let mut drained = Vec::new();
    for _ in 0..20 {
        if let Ok(mut g) = state.inner.try_lock() {
            drained.extend(g.drain());
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    for (_, mut rec) in drained {
        let _ = rec.child.start_kill();
        let _ = rec.child.try_wait();
    }
}

#[cfg(test)]
mod reveal_tests {
    use super::validate_reveal_target;

    #[test]
    fn reveal_validates_dvr_directory_and_ts_extension() {
        let base = std::env::temp_dir().join("vayra-dvr-reveal-test");
        let _ = std::fs::remove_dir_all(&base);
        let dvr_dir = base.join("Harbor DVR");
        let outside = base.join("Outside");
        std::fs::create_dir_all(&dvr_dir).unwrap();
        std::fs::create_dir_all(&outside).unwrap();

        let rec = dvr_dir.join("channel.ts");
        let bad_ext = dvr_dir.join("notes.txt");
        let outside_ts = outside.join("other.ts");
        std::fs::write(&rec, b"ts").unwrap();
        std::fs::write(&bad_ext, b"txt").unwrap();
        std::fs::write(&outside_ts, b"ts").unwrap();

        let roots = vec![dvr_dir.canonicalize().unwrap()];
        assert_eq!(
            validate_reveal_target(&rec.to_string_lossy(), &roots).unwrap(),
            roots[0]
        );
        assert_eq!(
            validate_reveal_target(&dvr_dir.to_string_lossy(), &roots).unwrap(),
            roots[0]
        );
        assert!(validate_reveal_target(&bad_ext.to_string_lossy(), &roots).is_err());
        assert!(validate_reveal_target(&outside_ts.to_string_lossy(), &roots).is_err());
        assert!(validate_reveal_target("relative.ts", &roots).is_err());

        #[cfg(unix)]
        {
            let link = dvr_dir.join("escape.ts");
            std::os::unix::fs::symlink(&outside_ts, &link).unwrap();
            assert!(validate_reveal_target(&link.to_string_lossy(), &roots).is_err());
        }

        let _ = std::fs::remove_dir_all(&base);
    }
}
