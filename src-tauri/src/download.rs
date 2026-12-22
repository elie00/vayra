use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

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
    Done { received: u64, receipt: DownloadReceipt },
    Receipt { receipt: DownloadReceipt },
    Error { message: String },
    Canceled { received: u64 },
}

#[derive(Debug)]
enum DownloadEnd {
    Canceled(u64),
    Failed(String),
}

const EMIT_INTERVAL_MS: u128 = 250;
const EMIT_BYTES: u64 = 4 * 1024 * 1024;
const MIN_VIDEO_BYTES: u64 = 512 * 1024;
const MULTISEG_MIN_BYTES: u64 = 16 * 1024 * 1024;
const MULTISEG_LARGE_THRESHOLD: u64 = 100 * 1024 * 1024;
const MULTISEG_WORKERS_SMALL: usize = 4;
const MULTISEG_WORKERS_LARGE: usize = 6;
const MULTISEG_WRITE_BUF: usize = 512 * 1024;
const MULTISEG_PROBE_TIMEOUT: Duration = Duration::from_secs(8);
const MULTISEG_PERSIST_MS: u128 = 2_000;
const BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
struct SegmentState {
    start: u64,
    end: u64,
    cursor: u64,
}

#[derive(Serialize, Deserialize, Default)]
struct ResumeIdentity {
    validator: Option<String>,
    total: Option<u64>,
    #[serde(default)]
    segments: Option<Vec<SegmentState>>,
}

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

// A name alone is never permission to delete a file. Receipts travel with
// the download record and cover both artifacts of an interrupted transfer.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DownloadReceipt {
    file: Option<String>,
    part: Option<String>,
    resume: Option<String>,
}

fn fingerprint(meta: &std::fs::Metadata) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}:{:?}:{}:{}:{}", meta.dev(), meta.ino(), meta.created().ok(), meta.len(), meta.mtime(), meta.mtime_nsec())
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        format!("{}:{}:{}", meta.creation_time(), meta.last_write_time(), meta.file_size())
    }
}

// A Windows directory entry can have stale timestamps while the writer is
// open. Compare the volume and file ID from both handles, including for a
// same-length replacement made in the same clock tick.
fn handle_stamp(file: &std::fs::File, expected: Option<&str>) -> std::io::Result<String> {
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(std::io::Error::other("Expected a regular file"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION};
        // Read old receipts with the old format only until the next save.
        if expected.is_some_and(|id| !id.starts_with("win2:")) {
            return Ok(fingerprint(&meta));
        }
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: file owns the live handle and info is writable for the entire call.
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
            .map_err(std::io::Error::other)?;
        // NTFS can inherit a recently deleted destination's creation time
        // on rename. Only the volume, file ID and size survive that move.
        if info.nFileIndexHigh == 0 && info.nFileIndexLow == 0 {
            return Err(std::io::Error::other("File identity unavailable"));
        }
        Ok(format!("win2:{}:{}:{}:{}:{}", info.dwVolumeSerialNumber,
            info.nFileIndexHigh, info.nFileIndexLow, info.nFileSizeHigh, info.nFileSizeLow))
    }
    #[cfg(unix)]
    {
        let _ = expected;
        Ok(fingerprint(&meta))
    }
}

fn current_stamp(path: &str, expected: Option<&str>) -> Result<Option<String>, String> {
    #[cfg(windows)]
    let stamp = {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES};
        std::fs::OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES.0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
            .open(path)
            .and_then(|file| handle_stamp(&file, expected))
    };
    #[cfg(unix)]
    let stamp = {
        let _ = expected;
        std::fs::symlink_metadata(path).and_then(|meta| {
            if meta.is_file() { Ok(fingerprint(&meta)) }
            else { Err(std::io::Error::other("Expected a regular file")) }
        })
    };
    match stamp {
        Ok(id) => Ok(Some(id)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn file_stamp(path: &str) -> Result<Option<String>, String> {
    current_stamp(path, None)
}

fn verify_ownership(path: &str, expected: &Option<String>) -> Result<bool, String> {
    let current = current_stamp(path, expected.as_deref())?;
    if current.is_some() && &current != expected {
        return Err("File identity changed or unavailable. The file was preserved.".into());
    }
    Ok(current.is_some())
}

fn legacy_file_stamp(
    path: &str,
    expected_bytes: Option<u64>,
    allow_any_regular: bool,
) -> Result<Option<String>, String> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => {
            if allow_any_regular || expected_bytes.is_some_and(|n| n > 0 && meta.len() == n) {
                file_stamp(path)
            } else {
                Err("File identity changed or unavailable. The file was preserved.".into())
            }
        }
        Ok(_) => Err("The download path no longer points to a regular file".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn artifact_paths(dest: &str) -> [String; 2] {
    [format!("{dest}.part"), format!("{dest}.part.vayra-resume.json")]
}

struct TransferFiles {
    dest: String,
    data: std::fs::File,
    sidecar: std::fs::File,
}

impl TransferFiles {
    fn claim(dest: &str, previous: &DownloadReceipt) -> Result<Self, String> {
        if let Some(parent) = Path::new(dest).parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let [part, resume] = artifact_paths(dest);
        let open = |path: &str, stamp: &Option<String>| {
            let exists = verify_ownership(path, stamp)?;
            let mut opts = std::fs::OpenOptions::new();
            opts.read(true).write(true).create_new(!exists);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.custom_flags(libc::O_NOFOLLOW);
            }
            let file = opts.open(path).map_err(|e| e.to_string())?;
            if exists && Some(handle_stamp(&file, stamp.as_deref()).map_err(|e| e.to_string())?) != *stamp {
                return Err("Download file changed".into());
            }
            Ok(file)
        };
        verify_ownership(&resume, &previous.resume)?;
        let data = open(&part, &previous.part)?;
        let sidecar = match open(&resume, &previous.resume) {
            Ok(file) => file,
            Err(e) => {
                if previous.part.is_none() && verify_ownership(&part, &handle_stamp(&data, None).ok()) == Ok(true) {
                    let _ = std::fs::remove_file(part);
                }
                return Err(e);
            }
        };
        Ok(Self { dest: dest.to_owned(), data, sidecar })
    }

    // All writes go through the two descriptors claimed at the start. Reopening
    // either by name after a network wait could truncate an unrelated file.
    async fn writer(file: &std::fs::File, offset: u64) -> Result<tokio::fs::File, DownloadEnd> {
        let handle = file.try_clone().map_err(io_failure)?;
        let mut output = tokio::fs::File::from_std(handle);
        output.set_len(offset).await.map_err(io_failure)?;
        output.seek(std::io::SeekFrom::Start(offset)).await.map_err(io_failure)?;
        Ok(output)
    }

    async fn save_identity(&self, bytes: &[u8]) -> Result<(), DownloadEnd> {
        let mut writer = Self::writer(&self.sidecar, 0).await?;
        writer.write_all(bytes).await.map_err(io_failure)?;
        writer.flush().await.map_err(io_failure)
    }

    fn discard(&self, include_data: bool) {
        let [part, resume] = artifact_paths(&self.dest);
        let receipt = self.receipt();
        if include_data && verify_ownership(&part, &receipt.part) == Ok(true) {
            let _ = std::fs::remove_file(part);
        }
        if verify_ownership(&resume, &receipt.resume) == Ok(true) {
            let _ = std::fs::remove_file(resume);
        }
    }

    fn receipt(&self) -> DownloadReceipt {
        DownloadReceipt {
            file: None,
            part: handle_stamp(&self.data, None).ok(),
            resume: handle_stamp(&self.sidecar, None).ok(),
        }
    }
}

fn io_failure(error: std::io::Error) -> DownloadEnd {
    DownloadEnd::Failed(format!("Download I/O: {error}"))
}

fn publish_download(files: &TransferFiles) -> Result<DownloadReceipt, DownloadEnd> {
    let [part, _] = artifact_paths(&files.dest);
    let stamp = Some(handle_stamp(&files.data, None).map_err(io_failure)?);
    if !verify_ownership(&part, &stamp).map_err(DownloadEnd::Failed)? {
        return Err(DownloadEnd::Failed("Missing download".into()));
    }
    // Never overwrite another file or delete a partial after a collision.
    #[cfg(windows)]
    {
        use windows::{core::HSTRING, Win32::Storage::FileSystem::MoveFileW};
        // MoveFileW never replaces a destination. Avoid changing the attributes
        // of a still-open part on a failed move, so a retry uses the same file.
        let from = HSTRING::from(part.as_str());
        let to = HSTRING::from(files.dest.as_str());
        // SAFETY: both UTF-16 strings remain alive until MoveFileW returns.
        unsafe { MoveFileW(&from, &to) }
            .map_err(|e| DownloadEnd::Failed(format!("Cannot save download: {e}")))?;
    }
    #[cfg(unix)]
    {
        let mut path = tempfile::TempPath::try_from_path(&part).map_err(io_failure)?;
        path.disable_cleanup(true);
        path.persist_noclobber(&files.dest).map_err(|e| DownloadEnd::Failed(format!("Cannot save download: {}", e.error)))?;
    }
    if !verify_ownership(&files.dest, &stamp).map_err(DownloadEnd::Failed)? {
        return Err(DownloadEnd::Failed("Download moved after saving".into()));
    }
    files.discard(false);
    Ok(DownloadReceipt { file: stamp, ..Default::default() })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferOptions {
    max_bytes: Option<u64>,
    receipt: Option<DownloadReceipt>,
}

#[tauri::command]
pub async fn download_start(
    state: State<'_, DownloadState>,
    id: String,
    url: String,
    dest: String,
    headers: Option<HashMap<String, String>>,
    options: TransferOptions,
    on_event: Channel<DownloadEvent>,
) -> Result<(), String> {
    let TransferOptions { max_bytes, receipt } = options;
    let target = dest.clone();
    let files = tokio::task::spawn_blocking(move || TransferFiles::claim(&target, &receipt.unwrap_or_default()))
        .await.map_err(|e| e.to_string())??;
    let cancel = Arc::new(AtomicBool::new(false));
    state.tasks.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), DownloadTask {
        cancel: cancel.clone(),
        folder: Path::new(&dest).parent().unwrap_or(Path::new("")).to_owned(),
    });

    let outcome = run_download(&url, &files, &headers.unwrap_or_default(), &cancel, &on_event, max_bytes).await;
    state.tasks.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);

    if outcome.is_err() {
        let _ = on_event.send(DownloadEvent::Receipt { receipt: files.receipt() });
    }
    drop(files);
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
    receipt: Option<DownloadReceipt>,
    expected_bytes: Option<u64>,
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

    remove_download_files(&dest, &receipt.unwrap_or_default(), expected_bytes).await?;
    let tasks = state.tasks.clone();
    let cleanup = tokio::task::spawn_blocking(move || {
        // Collect active folders under lock, then release the mutex before doing
        // filesystem canonicalization and directory removal.
        let active_folders: Vec<PathBuf> = {
            let tasks = tasks.lock().unwrap_or_else(|e| e.into_inner());
            tasks.values().map(|task| task.folder.clone()).collect()
        };
        remove_empty_download_folder(
            Path::new(&dest),
            Path::new(&root),
            active_folders.iter().map(|p| p.as_path()),
        )
    }).await;
    // The video is already gone. Retrying file deletion after a folder error
    // could remove a different file that has since taken its place.
    Ok(matches!(cleanup, Ok(Ok(()))))
}

async fn remove_download_files(
    dest: &str,
    receipt: &DownloadReceipt,
    expected_bytes: Option<u64>,
) -> Result<(), String> {
    let [part, resume] = artifact_paths(dest);
    let owned_targets: Vec<(&str, Option<String>)> = if receipt.file.is_some() {
        vec![(dest, receipt.file.clone())]
    } else if receipt.part.is_some() || receipt.resume.is_some() {
        vec![
            (part.as_str(), receipt.part.clone()),
            (resume.as_str(), receipt.resume.clone()),
        ]
    } else {
        // Legacy records predate receipts: verify regular-file size or VAYRA's
        // resume sidecar inside the validated download root before unlinking.
        let dest_stamp = legacy_file_stamp(dest, expected_bytes, false)?;
        let resume_stamp = legacy_file_stamp(&resume, None, true)?;
        let part_stamp = legacy_file_stamp(&part, expected_bytes, resume_stamp.is_some())?;
        vec![
            (dest, dest_stamp),
            (part.as_str(), part_stamp),
            (resume.as_str(), resume_stamp),
        ]
    };
    for (path, expected) in &owned_targets {
        verify_ownership(path, expected)?;
    }
    for (path, expected) in owned_targets {
        if verify_ownership(path, &expected)? {
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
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
pub async fn download_file_valid(path: String, expected_bytes: u64, stamp: Option<String>) -> bool {
    if path.ends_with(".part") || expected_bytes == 0 { return false; }
    tokio::task::spawn_blocking(move || {
        std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() == expected_bytes)
            && (stamp.is_none() || verify_ownership(&path, &stamp) == Ok(true))
    }).await.unwrap_or(false)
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

const MAX_SIDECAR_SUBTITLE_BYTES: usize = 4 * 1024 * 1024;
const SIDECAR_SUBTITLE_EXTS: &[&str] = &["srt", "vtt", "ass", "ssa", "sub"];

fn build_sidecar_subtitle_path(video_path: &Path, lang: &str, ext: &str) -> Result<PathBuf, String> {
    let clean_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    if !SIDECAR_SUBTITLE_EXTS.contains(&clean_ext.as_str()) {
        return Err(format!("Unsupported subtitle extension: {}", clean_ext));
    }
    let parent = video_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Video path has no parent directory".to_string())?;
    let stem = video_path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty() && !s.contains('/') && !s.contains('\\'))
        .ok_or_else(|| "Invalid video filename".to_string())?;
    let clean_lang: String = lang
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(12)
        .collect();
    let suffix = if clean_lang.is_empty() {
        "sub".to_string()
    } else {
        clean_lang.to_ascii_lowercase()
    };
    Ok(parent.join(format!("{}.{}.{}", stem, suffix, clean_ext)))
}

#[tauri::command]
pub async fn download_write_subtitle_sidecar(
    video_path: String,
    lang: String,
    ext: String,
    content: String,
) -> Result<String, String> {
    if content.len() > MAX_SIDECAR_SUBTITLE_BYTES {
        return Err("Subtitle file exceeds 4 MiB limit".into());
    }
    let target = build_sidecar_subtitle_path(Path::new(&video_path), &lang, &ext)?;
    let parent = target
        .parent()
        .ok_or_else(|| "Missing subtitle destination directory".to_string())?
        .to_path_buf();
    tokio::fs::create_dir_all(&parent)
        .await
        .map_err(|e| format!("create subtitle dir: {}", e))?;
    let tmp = target.with_extension(format!("{}.tmp", ext.trim().trim_start_matches('.')));
    tokio::fs::write(&tmp, content.as_bytes())
        .await
        .map_err(|e| format!("write subtitle sidecar: {}", e))?;
    tokio::fs::rename(&tmp, &target)
        .await
        .map_err(|e| format!("finalize subtitle sidecar: {}", e))?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn download_cancel(state: State<'_, DownloadState>, id: String) {
    if let Some(task) = state.tasks.lock().unwrap_or_else(|e| e.into_inner()).get(&id) {
        task.cancel.store(true, Ordering::Relaxed);
    }
}

async fn run_download(
    url: &str,
    files: &TransferFiles,
    headers: &HashMap<String, String>,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
    max_bytes: Option<u64>,
) -> Result<(), DownloadEnd> {
    run_download_inner(
        url,
        files,
        headers,
        cancel,
        on_event,
        max_bytes,
        MULTISEG_MIN_BYTES,
        false,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn run_download_inner(
    url: &str,
    files: &TransferFiles,
    headers: &HashMap<String, String>,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
    max_bytes: Option<u64>,
    multiseg_min_bytes: u64,
    allow_multiseg_loopback: bool,
) -> Result<(), DownloadEnd> {
    let mut raw = Vec::new();
    tokio::fs::File::from_std(files.sidecar.try_clone().map_err(io_failure)?)
        .take(1024 * 1024).read_to_end(&mut raw).await.map_err(io_failure)?;
    let saved_identity: ResumeIdentity = serde_json::from_slice(&raw).unwrap_or_default();

    if let Some(cached) = crate::torrent_engine::cached_file_for_stream_url(url) {
        return copy_from_cache(&cached, files, on_event, max_bytes).await;
    }

    let rewritten_url = crate::torrent_engine::rewrite_stream_url_to_current_port(url);
    let request_url = rewritten_url.as_deref().unwrap_or(url);

    if let Some((info_hash, file_idx)) = crate::torrent_engine::parse_stream_url(request_url) {
        if crate::torrent_engine::has_torrent(&info_hash) {
            return download_from_torrent_engine(
                &info_hash, file_idx, files, cancel, on_event, max_bytes,
            )
            .await;
        }
    }

    let start_byte = files.data.metadata().map_err(io_failure)?.len();

    let is_loopback = reqwest::Url::parse(request_url)
        .ok()
        .and_then(|u| u.host_str().map(|h| matches!(h, "127.0.0.1" | "localhost" | "[::1]")))
        .unwrap_or(false);
    let mut client_builder = reqwest::Client::builder()
        .user_agent(BROWSER_UA)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30));
    if is_loopback {
        client_builder = client_builder.no_proxy();
    }
    let client = client_builder
        .build()
        .map_err(|e| DownloadEnd::Failed(format!("client: {}", e)))?;
    let has = |name: &str| headers.keys().any(|k| k.eq_ignore_ascii_case(name));

    let allow_multiseg = (!is_loopback || allow_multiseg_loopback) && !has("range");
    if allow_multiseg && start_byte > 0 {
        if let Some(saved_segments) = saved_identity.segments.clone() {
            let head_probe = probe_head(&client, request_url, headers).await;
            let Ok(probe) = head_probe else {
                return Err(DownloadEnd::Failed(
                    "Source changed or resuming unsupported. The partial file was preserved.".to_string(),
                ));
            };
            if !same_identity(&saved_identity, &probe.validator, probe.total) {
                return Err(DownloadEnd::Failed(
                    "Source changed or resuming unsupported. The partial file was preserved.".to_string(),
                ));
            }
            let total = probe.total.or(saved_identity.total).ok_or_else(|| {
                DownloadEnd::Failed("The source could not confirm the file size".to_string())
            })?;
            if max_bytes.is_some_and(|limit| total > limit) {
                return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
            }
            match run_multisegment_download(
                &client,
                request_url,
                files,
                headers,
                probe.validator,
                total,
                saved_segments,
                false,
                cancel,
                on_event,
            )
            .await
            {
                Ok(()) => return Ok(()),
                Err(MultiSegError::End(end)) => return Err(end),
                Err(MultiSegError::FallbackSingleStream) => {
                    return Err(DownloadEnd::Failed(
                        "Source rejected ranged resume. The partial file was preserved.".to_string(),
                    ));
                }
            }
        }
    } else if allow_multiseg && start_byte == 0 {
        if let Ok(probe) = probe_head(&client, request_url, headers).await {
            if probe.accepts_ranges
                && !is_non_video_content_type(&probe.content_type)
                && probe.total.is_some_and(|t| t >= multiseg_min_bytes)
            {
                let total = probe.total.unwrap();
                if max_bytes.is_some_and(|limit| total > limit) {
                    return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
                }
                let workers = if total >= MULTISEG_LARGE_THRESHOLD {
                    MULTISEG_WORKERS_LARGE
                } else {
                    MULTISEG_WORKERS_SMALL
                };
                let segments = build_segments(total, workers);
                match run_multisegment_download(
                    &client,
                    request_url,
                    files,
                    headers,
                    probe.validator,
                    total,
                    segments,
                    true,
                    cancel,
                    on_event,
                )
                .await
                {
                    Ok(()) => return Ok(()),
                    Err(MultiSegError::End(end)) => return Err(end),
                    Err(MultiSegError::FallbackSingleStream) => {
                        // Retain the claimed inodes when falling back to a single stream.
                        files.data.set_len(0).map_err(io_failure)?;
                        files.sidecar.set_len(0).map_err(io_failure)?;
                    }
                }
            }
        }
    }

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
        let receipt = publish_download(files)?;
        let _ = on_event.send(DownloadEvent::Done { received: start_byte, receipt });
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
    let identity = serde_json::to_vec(&ResumeIdentity { validator, total, segments: None }).map_err(|_| DownloadEnd::Failed("Could not save resume identity".to_string()))?;
    files.save_identity(&identity).await?;
    let file = TransferFiles::writer(&files.data, received).await?;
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
        files.discard(true);
        return Err(DownloadEnd::Failed(format!(
            "source returned only {} bytes, not the video (try a different source)",
            received
        )));
    }

    let receipt = publish_download(files)?;

    eprintln!("[harbor::download] done {} bytes", received);
    let _ = on_event.send(DownloadEvent::Progress { received, total });
    let _ = on_event.send(DownloadEvent::Done { received, receipt });
    Ok(())
}

struct HeadProbe {
    validator: Option<String>,
    total: Option<u64>,
    accepts_ranges: bool,
    content_type: String,
}

enum MultiSegError {
    FallbackSingleStream,
    End(DownloadEnd),
}

fn is_non_video_content_type(content_type: &str) -> bool {
    content_type.starts_with("text/")
        || content_type.contains("html")
        || content_type.contains("json")
        || content_type.contains("xml")
}

async fn probe_head(
    client: &reqwest::Client,
    url: &str,
    headers: &HashMap<String, String>,
) -> Result<HeadProbe, ()> {
    let has = |name: &str| headers.keys().any(|k| k.eq_ignore_ascii_case(name));
    let mut req = client.head(url);
    if !has("accept") {
        req = req.header(reqwest::header::ACCEPT, "*/*");
    }
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    req = req.header(reqwest::header::ACCEPT_ENCODING, "identity");
    let resp = tokio::time::timeout(MULTISEG_PROBE_TIMEOUT, req.send())
        .await
        .map_err(|_| ())?
        .map_err(|_| ())?;
    if !resp.status().is_success() {
        return Err(());
    }
    let accepts_ranges = resp
        .headers()
        .get(reqwest::header::ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().contains("bytes"));
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let total = resp
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok());
    let validator = response_validator(resp.headers());
    Ok(HeadProbe {
        validator,
        total,
        accepts_ranges,
        content_type,
    })
}

fn build_segments(total: u64, workers: usize) -> Vec<SegmentState> {
    let count = (workers as u64).min(total).max(1) as usize;
    let base = total / count as u64;
    let rem = total % count as u64;
    let mut out = Vec::with_capacity(count);
    let mut start = 0u64;
    for i in 0..count {
        let len = base + if (i as u64) < rem { 1 } else { 0 };
        let end = start + len - 1;
        out.push(SegmentState {
            start,
            end,
            cursor: start,
        });
        start = end + 1;
    }
    out
}

fn segments_received(segments: &[SegmentState]) -> u64 {
    segments
        .iter()
        .map(|s| {
            let seg_len = s.end.saturating_sub(s.start).saturating_add(1);
            s.cursor.saturating_sub(s.start).min(seg_len)
        })
        .sum()
}

fn write_all_at_offset(file: &std::fs::File, buf: &[u8], offset: u64) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::FileExt;
        file.write_all_at(buf, offset)
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileExt;
        let mut written = 0usize;
        while written < buf.len() {
            let n = file.seek_write(&buf[written..], offset + written as u64)?;
            if n == 0 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::WriteZero,
                    "failed to write whole buffer",
                ));
            }
            written += n;
        }
        Ok(())
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (file, buf, offset);
        Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "positional writes unsupported on this target",
        ))
    }
}

async fn flush_segment_buffer(
    file: &Arc<std::fs::File>,
    seg_states: &Arc<Mutex<Vec<SegmentState>>>,
    received_total: &Arc<AtomicU64>,
    idx: usize,
    offset: u64,
    buf: Vec<u8>,
) -> Result<u64, String> {
    if buf.is_empty() {
        return Ok(offset);
    }
    let len = buf.len() as u64;
    let f = Arc::clone(file);
    tokio::task::spawn_blocking(move || write_all_at_offset(&f, &buf, offset))
        .await
        .map_err(|e| format!("write join: {}", e))?
        .map_err(|e| format!("write: {}", e))?;
    let next_cursor = offset + len;
    if let Ok(mut guard) = seg_states.lock() {
        if let Some(seg) = guard.get_mut(idx) {
            seg.cursor = next_cursor;
        }
    }
    received_total.fetch_add(len, Ordering::Relaxed);
    Ok(next_cursor)
}

#[allow(clippy::too_many_arguments)]
async fn download_segment_worker(
    idx: usize,
    seg: SegmentState,
    client: reqwest::Client,
    url: String,
    headers: HashMap<String, String>,
    validator: Option<String>,
    file: Arc<std::fs::File>,
    seg_states: Arc<Mutex<Vec<SegmentState>>>,
    received_total: Arc<AtomicU64>,
    cancel: Arc<AtomicBool>,
    abort_all: Arc<AtomicBool>,
) -> Result<(), MultiSegError> {
    let mut cur = seg.cursor;
    if cur > seg.end {
        return Ok(());
    }
    let has = |name: &str| headers.keys().any(|k| k.eq_ignore_ascii_case(name));
    let mut attempt: u32 = 0;

    while cur <= seg.end {
        if cancel.load(Ordering::Relaxed) || abort_all.load(Ordering::Relaxed) {
            return Ok(());
        }
        let mut req = client.get(&url);
        if !has("accept") {
            req = req.header(reqwest::header::ACCEPT, "*/*");
        }
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        req = req.header(reqwest::header::ACCEPT_ENCODING, "identity");
        if let Some(val) = validator.as_ref() {
            req = req.header(reqwest::header::IF_RANGE, val);
        }
        req = req.header(reqwest::header::RANGE, format!("bytes={}-{}", cur, seg.end));

        let resp = tokio::select! {
            biased;
            _ = wait_cancelled(&cancel) => return Ok(()),
            _ = wait_cancelled(&abort_all) => return Ok(()),
            r = req.send() => match r {
                Ok(resp) => resp,
                Err(e) => {
                    attempt += 1;
                    if attempt <= 2 {
                        tokio::time::sleep(Duration::from_millis(350 * attempt as u64)).await;
                        continue;
                    }
                    return Err(MultiSegError::End(DownloadEnd::Failed(format!("request: {}", e))));
                }
            }
        };

        let status = resp.status();
        if status == reqwest::StatusCode::OK
            || status == reqwest::StatusCode::TOO_MANY_REQUESTS
            || status == reqwest::StatusCode::SERVICE_UNAVAILABLE
            || status == reqwest::StatusCode::NOT_IMPLEMENTED
        {
            if received_total.load(Ordering::Acquire) == 0 {
                return Err(MultiSegError::FallbackSingleStream);
            }
            return Err(MultiSegError::End(DownloadEnd::Failed(format!(
                "HTTP {}",
                status.as_u16()
            ))));
        }
        if status != reqwest::StatusCode::PARTIAL_CONTENT {
            return Err(MultiSegError::End(DownloadEnd::Failed(format!(
                "HTTP {}",
                status.as_u16()
            ))));
        }
        let expected_len = seg.end - cur + 1;
        let range_ok = resp
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|h| h.to_str().ok())
            .and_then(|h| valid_partial_range(h, cur, resp.content_length().or(Some(expected_len))))
            .is_some();
        if !range_ok {
            if received_total.load(Ordering::Acquire) == 0 {
                return Err(MultiSegError::FallbackSingleStream);
            }
            return Err(MultiSegError::End(DownloadEnd::Failed(
                "The source returned an invalid segment range".to_string(),
            )));
        }

        let mut stream = resp.bytes_stream();
        let mut buf: Vec<u8> = Vec::with_capacity(MULTISEG_WRITE_BUF);
        let mut stream_err: Option<String> = None;

        loop {
            let next = tokio::select! {
                biased;
                _ = wait_cancelled(&cancel) => break,
                _ = wait_cancelled(&abort_all) => break,
                n = stream.next() => n,
            };
            let Some(chunk_res) = next else { break };
            let bytes = match chunk_res {
                Ok(b) => b,
                Err(e) => {
                    stream_err = Some(format!("stream: {}", e));
                    break;
                }
            };
            let remaining = (seg.end + 1)
                .saturating_sub(cur + buf.len() as u64) as usize;
            if remaining == 0 {
                break;
            }
            let take = bytes.len().min(remaining);
            buf.extend_from_slice(&bytes[..take]);
            if buf.len() >= MULTISEG_WRITE_BUF || cur + buf.len() as u64 > seg.end {
                let to_write = std::mem::take(&mut buf);
                cur = flush_segment_buffer(&file, &seg_states, &received_total, idx, cur, to_write)
                    .await
                    .map_err(|m| MultiSegError::End(DownloadEnd::Failed(m)))?;
            }
            if cur > seg.end {
                break;
            }
        }

        if !buf.is_empty() {
            cur = flush_segment_buffer(&file, &seg_states, &received_total, idx, cur, buf)
                .await
                .map_err(|m| MultiSegError::End(DownloadEnd::Failed(m)))?;
        }

        if cancel.load(Ordering::Relaxed) || abort_all.load(Ordering::Relaxed) {
            return Ok(());
        }
        if let Some(err_msg) = stream_err {
            attempt += 1;
            if attempt <= 2 {
                tokio::time::sleep(Duration::from_millis(350 * attempt as u64)).await;
                continue;
            }
            return Err(MultiSegError::End(DownloadEnd::Failed(err_msg)));
        }
        if cur <= seg.end {
            attempt += 1;
            if attempt <= 2 {
                tokio::time::sleep(Duration::from_millis(350 * attempt as u64)).await;
                continue;
            }
            return Err(MultiSegError::End(DownloadEnd::Failed(
                "The segment ended before completion. Resume the download to continue.".to_string(),
            )));
        }
    }
    Ok(())
}

async fn persist_multiseg_identity(
    files: &TransferFiles,
    validator: &Option<String>,
    total: u64,
    seg_states: &Arc<Mutex<Vec<SegmentState>>>,
) -> Result<(), DownloadEnd> {
    let snapshot = seg_states
        .lock()
        .map(|g| g.clone())
        .map_err(|_| DownloadEnd::Failed("Could not lock resume state".to_string()))?;
    let payload = serde_json::to_vec(&ResumeIdentity {
        validator: validator.clone(),
        total: Some(total),
        segments: Some(snapshot),
    })
    .map_err(|_| DownloadEnd::Failed("Could not save resume identity".to_string()))?;
    files.save_identity(&payload).await
}

#[allow(clippy::too_many_arguments)]
async fn run_multisegment_download(
    client: &reqwest::Client,
    url: &str,
    files: &TransferFiles,
    headers: &HashMap<String, String>,
    validator: Option<String>,
    total: u64,
    segments: Vec<SegmentState>,
    fresh: bool,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
) -> Result<(), MultiSegError> {
    let f = files.data.try_clone().map_err(|e| MultiSegError::End(io_failure(e)))?;
    let std_file = tokio::task::spawn_blocking(move || -> std::io::Result<std::fs::File> {
        if fresh || f.metadata()?.len() < total {
            f.set_len(total)?;
        }
        Ok(f)
    })
    .await
    .map_err(|e| MultiSegError::End(DownloadEnd::Failed(format!("open join: {}", e))))?
    .map_err(|e| MultiSegError::End(DownloadEnd::Failed(format!("open: {}", e))))?;

    let file = Arc::new(std_file);
    let resumed = segments_received(&segments);
    let received_total = Arc::new(AtomicU64::new(resumed));
    let seg_states = Arc::new(Mutex::new(segments.clone()));
    let abort_all = Arc::new(AtomicBool::new(false));

    persist_multiseg_identity(files, &validator, total, &seg_states)
        .await
        .map_err(MultiSegError::End)?;

    let _ = on_event.send(DownloadEvent::Started {
        total: Some(total),
        resumed,
    });
    eprintln!(
        "[harbor::download] multiseg ({} workers) GET {} total={} resumed={}",
        segments.len(),
        log_host(url),
        total,
        resumed
    );

    let mut join_set = tokio::task::JoinSet::new();
    for (idx, seg) in segments.into_iter().enumerate() {
        if seg.cursor > seg.end {
            continue;
        }
        join_set.spawn(download_segment_worker(
            idx,
            seg,
            client.clone(),
            url.to_string(),
            headers.clone(),
            validator.clone(),
            Arc::clone(&file),
            Arc::clone(&seg_states),
            Arc::clone(&received_total),
            Arc::clone(cancel),
            Arc::clone(&abort_all),
        ));
    }

    let mut tick = tokio::time::interval(Duration::from_millis(250));
    let mut last_emitted = resumed;
    let mut last_emit_at = Instant::now();
    let mut last_persist_at = Instant::now();
    let mut failure: Option<MultiSegError> = None;

    while !join_set.is_empty() {
        tokio::select! {
            biased;
            _ = wait_cancelled(cancel) => {
                abort_all.store(true, Ordering::Release);
                while join_set.join_next().await.is_some() {}
                let _ = persist_multiseg_identity(files, &validator, total, &seg_states).await;
                return Err(MultiSegError::End(DownloadEnd::Canceled(received_total.load(Ordering::Relaxed))));
            }
            joined = join_set.join_next() => {
                match joined {
                    Some(Ok(Ok(()))) => {}
                    Some(Ok(Err(err))) => {
                        if failure.is_none() {
                            failure = Some(err);
                            abort_all.store(true, Ordering::Release);
                        }
                    }
                    Some(Err(join_err)) => {
                        if failure.is_none() {
                            failure = Some(MultiSegError::End(DownloadEnd::Failed(format!("worker: {}", join_err))));
                            abort_all.store(true, Ordering::Release);
                        }
                    }
                    None => break,
                }
            }
            _ = tick.tick() => {
                let current = received_total.load(Ordering::Relaxed);
                if current != last_emitted || last_emit_at.elapsed().as_millis() >= EMIT_INTERVAL_MS {
                    let _ = on_event.send(DownloadEvent::Progress {
                        received: current,
                        total: Some(total),
                    });
                    last_emitted = current;
                    last_emit_at = Instant::now();
                }
                if last_persist_at.elapsed().as_millis() >= MULTISEG_PERSIST_MS {
                    let _ = persist_multiseg_identity(files, &validator, total, &seg_states).await;
                    last_persist_at = Instant::now();
                }
            }
        }
    }

    if let Some(err) = failure {
        match err {
            MultiSegError::FallbackSingleStream if fresh && received_total.load(Ordering::Acquire) == 0 => {
                drop(file);
                return Err(MultiSegError::FallbackSingleStream);
            }
            MultiSegError::FallbackSingleStream => {
                let _ = persist_multiseg_identity(files, &validator, total, &seg_states).await;
                return Err(MultiSegError::End(DownloadEnd::Failed(
                    "The source rejected ranged requests mid-transfer. Resume to continue.".to_string(),
                )));
            }
            MultiSegError::End(end) => {
                let _ = persist_multiseg_identity(files, &validator, total, &seg_states).await;
                return Err(MultiSegError::End(end));
            }
        }
    }

    if cancel.load(Ordering::Relaxed) {
        let _ = persist_multiseg_identity(files, &validator, total, &seg_states).await;
        return Err(MultiSegError::End(DownloadEnd::Canceled(
            received_total.load(Ordering::Relaxed),
        )));
    }

    let complete = seg_states
        .lock()
        .map(|g| g.iter().all(|s| s.cursor == s.end + 1))
        .unwrap_or(false);
    let final_received = received_total.load(Ordering::Acquire);
    drop(file);

    if !complete || final_received != total {
        let _ = persist_multiseg_identity(files, &validator, total, &seg_states).await;
        return Err(MultiSegError::End(DownloadEnd::Failed(
            "The video is incomplete. Resume the download to continue.".to_string(),
        )));
    }

    if total < MIN_VIDEO_BYTES {
        files.discard(true);
        return Err(MultiSegError::End(DownloadEnd::Failed(format!(
            "source returned only {} bytes, not the video (try a different source)",
            total
        ))));
    }

    let receipt = publish_download(files).map_err(MultiSegError::End)?;
    eprintln!("[harbor::download] multiseg done {} bytes", total);
    let _ = on_event.send(DownloadEvent::Progress {
        received: total,
        total: Some(total),
    });
    let _ = on_event.send(DownloadEvent::Done { received: total, receipt });
    Ok(())
}

async fn download_from_torrent_engine(
    info_hash: &str,
    file_idx: usize,
    files: &TransferFiles,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
    max_bytes: Option<u64>,
) -> Result<(), DownloadEnd> {
    let total = crate::torrent_engine::ensure_file_downloading(info_hash, file_idx)
        .await
        .map_err(DownloadEnd::Failed)?;
    if max_bytes.is_some_and(|limit| total > limit) {
        return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
    }
    let initial = crate::torrent_engine::poll_file_progress(info_hash, file_idx)
        .map_err(DownloadEnd::Failed)?;
    if let Some(err) = initial.error {
        return Err(DownloadEnd::Failed(err));
    }
    if initial.finished {
        if let Some(cache_path) = initial.cache_path {
            return finalize_from_cache(&cache_path, files, on_event, max_bytes, true).await;
        }
    }

    const P2P_STALL_TIMEOUT: Duration = Duration::from_secs(90);
    let mut last_received = initial.received;
    let mut last_progress_at = Instant::now();
    let mut last_emit = Instant::now();
    let mut missing_cache_ticks: u8 = 0;
    let _ = on_event.send(DownloadEvent::Started {
        total: (total > 0).then_some(total),
        resumed: last_received,
    });
    eprintln!(
        "[harbor::download] native P2P download {} file={} total={} resumed={}",
        info_hash.get(..8).unwrap_or(info_hash),
        file_idx,
        total,
        last_received
    );

    loop {
        tokio::select! {
            biased;
            _ = wait_cancelled(cancel) => return Err(DownloadEnd::Canceled(last_received)),
            _ = tokio::time::sleep(Duration::from_millis(250)) => {}
        }
        let progress = crate::torrent_engine::poll_file_progress(info_hash, file_idx)
            .map_err(DownloadEnd::Failed)?;
        if let Some(err) = progress.error {
            return Err(DownloadEnd::Failed(err));
        }
        let received = progress.received;
        let effective_total = if progress.total > 0 { progress.total } else { total };
        if max_bytes.is_some_and(|limit| received > limit) {
            return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
        }
        if received > last_received {
            last_progress_at = Instant::now();
        }
        if received != last_received || last_emit.elapsed().as_millis() >= EMIT_INTERVAL_MS {
            let _ = on_event.send(DownloadEvent::Progress {
                received,
                total: (effective_total > 0).then_some(effective_total),
            });
            last_received = received;
            last_emit = Instant::now();
        }
        if progress.finished {
            if let Some(cache_path) = progress.cache_path {
                return finalize_from_cache(&cache_path, files, on_event, max_bytes, false).await;
            }
            missing_cache_ticks = missing_cache_ticks.saturating_add(1);
            if missing_cache_ticks >= 20 {
                return Err(DownloadEnd::Failed(
                    "The completed torrent file could not be located in cache".to_string(),
                ));
            }
        } else if last_progress_at.elapsed() >= P2P_STALL_TIMEOUT {
            return Err(DownloadEnd::Failed(
                "Download stalled (no P2P progress for 90s)".to_string(),
            ));
        }
    }
}

/// Save a file the torrent engine already finished by copying it out of its cache
/// instead of streaming it again. On APFS the copy is a clone: instant, and the two
/// files share their space until one of them changes.
async fn copy_from_cache(
    src: &std::path::Path,
    files: &TransferFiles,
    on_event: &Channel<DownloadEvent>,
    max_bytes: Option<u64>,
) -> Result<(), DownloadEnd> {
    finalize_from_cache(src, files, on_event, max_bytes, true).await
}

async fn finalize_from_cache(
    src: &std::path::Path,
    files: &TransferFiles,
    on_event: &Channel<DownloadEvent>,
    max_bytes: Option<u64>,
    emit_started: bool,
) -> Result<(), DownloadEnd> {
    let total = tokio::fs::metadata(src)
        .await
        .map_err(|e| DownloadEnd::Failed(format!("cache: {}", e)))?
        .len();
    if max_bytes.is_some_and(|limit| total > limit) {
        return Err(DownloadEnd::Failed("Download storage limit reached".to_string()));
    }
    if emit_started {
        let _ = on_event.send(DownloadEvent::Started { total: Some(total), resumed: 0 });
    }
    let mut input = tokio::fs::File::open(src).await.map_err(io_failure)?;
    let mut output = TransferFiles::writer(&files.data, 0).await?;
    let copied = tokio::io::copy(&mut input, &mut output).await.map_err(io_failure)?;
    output.flush().await.map_err(io_failure)?;
    drop(output);
    if copied != total {
        files.discard(true);
        return Err(DownloadEnd::Failed("The cached copy changed while it was saved".to_string()));
    }
    let receipt = publish_download(files)?;
    eprintln!("[harbor::download] copied {} bytes from the engine cache", total);
    let _ = on_event.send(DownloadEvent::Progress { received: total, total: Some(total) });
    let _ = on_event.send(DownloadEvent::Done { received: total, receipt });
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

    fn claim_fixture(dest: &str) -> TransferFiles {
        let [part, resume] = artifact_paths(dest);
        let previous = DownloadReceipt {
            file: None,
            part: file_stamp(&part).unwrap(),
            resume: file_stamp(&resume).unwrap(),
        };
        TransferFiles::claim(dest, &previous).unwrap()
    }

    #[tokio::test]
    async fn replaced_part_and_sidecar_are_never_written_or_published() {
        let dir = tempfile::tempdir().unwrap();
        let name = dir.path().join("series.mp4");
        let dest = name.to_str().unwrap();
        let files = claim_fixture(dest);
        let paths = artifact_paths(dest);
        for path in &paths {
            std::fs::rename(path, format!("{path}.moved")).unwrap();
            std::fs::write(path, b"preserve").unwrap();
        }
        let cache = dir.path().join("cache");
        std::fs::write(&cache, b"video").unwrap();
        assert!(files.save_identity(b"metadata").await.is_ok());
        assert!(copy_from_cache(&cache, &files, &Channel::new(|_| Ok(())), None).await.is_err());
        files.discard(true);
        assert!(!name.exists());
        for path in paths {
            assert_eq!(std::fs::read(path).unwrap(), b"preserve");
        }
    }

    #[tokio::test]
    async fn collision_and_replacement_preserve_the_other_file() {
        let root = tempfile::tempdir().unwrap();
        let cache = root.path().join("cache");
        std::fs::write(&cache, b"saved").unwrap();
        let name = root.path().join("episode.mp4");
        let dest = name.to_str().unwrap();
        assert_eq!(file_stamp(dest).unwrap(), None);
        let files = claim_fixture(dest);
        std::fs::write(dest, b"other").unwrap();
        assert!(copy_from_cache(&cache, &files, &Channel::new(|_| Ok(())), None).await.is_err());
        assert_eq!(std::fs::read(dest).unwrap(), b"other");
        std::fs::remove_file(dest).unwrap();
        let receipt = publish_download(&files).unwrap();
        assert!(download_file_valid(dest.to_owned(), 5, receipt.file.clone()).await);
        assert_eq!(std::fs::read(dest).unwrap(), b"saved");
        std::fs::rename(dest, root.path().join("moved")).unwrap();
        std::fs::write(dest, b"other").unwrap();
        verify_dest_inside_root(&name, root.path()).unwrap();
        assert!(!download_file_valid(dest.to_owned(), 5, receipt.file.clone()).await);
        assert!(remove_download_files(dest, &receipt, None).await.is_err());
        assert!(remove_download_files(dest, &DownloadReceipt::default(), None).await.is_err());
        assert_eq!(std::fs::read(dest).unwrap(), b"other");
    }

    #[tokio::test]
    async fn claimed_sidecars_are_checked_before_resume_and_removal() {
        let root = tempfile::tempdir().unwrap();
        let dest = root.path().join("video").to_str().unwrap().to_owned();
        let receipt = TransferFiles::claim(&dest, &DownloadReceipt::default()).unwrap().receipt();
        let [part, resume] = artifact_paths(&dest);
        std::fs::write(&resume, b"replacement").unwrap();
        assert!(TransferFiles::claim(&dest, &receipt).is_err());
        assert!(remove_download_files(&dest, &receipt, None).await.is_err());
        assert!(Path::new(&part).exists());
        assert_eq!(std::fs::read(resume).unwrap(), b"replacement");
    }

    #[tokio::test]
    async fn last_download_removes_only_its_empty_subfolder() {
        let root = fixture_dir("empty-show-folder");
        let folder = root.join("Show");
        std::fs::create_dir(&folder).unwrap();
        let first = folder.join("episode-1.mp4");
        let last = folder.join("episode-2.mp4");
        for file in [&first, &last] { std::fs::write(file, b"video").unwrap(); }
        for file in [&first, &last] {
            remove_download_files(file.to_str().unwrap(), &DownloadReceipt { file: file_stamp(file.to_str().unwrap()).unwrap(), ..Default::default() }, None).await.unwrap();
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
                remove_download_files(video.to_str().unwrap(), &DownloadReceipt { file: file_stamp(video.to_str().unwrap()).unwrap(), ..Default::default() }, None).await.unwrap();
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
    async fn legacy_download_without_receipt_removes_matching_file_and_empty_folder() {
        let root = fixture_dir("legacy-remove-match");
        let show = root.join("Fool Night");
        std::fs::create_dir(&show).unwrap();
        let file = show.join("ep1.mkv");
        std::fs::write(&file, b"legacy-video").unwrap();
        let dest = file.to_str().unwrap();

        remove_download_files(dest, &DownloadReceipt::default(), Some(b"legacy-video".len() as u64)).await.unwrap();
        remove_empty_download_folder(&file, &root, std::iter::empty()).unwrap();
        assert!(!file.exists());
        assert!(!show.exists());
        std::fs::remove_dir(root).unwrap();
    }

    #[tokio::test]
    async fn legacy_download_without_receipt_preserves_mismatched_and_symlink_files() {
        let root = fixture_dir("legacy-remove-mismatch");
        let file = root.join("film.mkv");
        std::fs::write(&file, b"other-content").unwrap();
        let dest = file.to_str().unwrap();

        assert!(remove_download_files(dest, &DownloadReceipt::default(), Some(5)).await.is_err());
        assert!(remove_download_files(dest, &DownloadReceipt::default(), None).await.is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"other-content");
        std::fs::remove_file(&file).unwrap();

        #[cfg(unix)]
        {
            let target = root.join("target.mkv");
            std::fs::write(&target, b"12345").unwrap();
            std::os::unix::fs::symlink(&target, &file).unwrap();
            assert!(remove_download_files(dest, &DownloadReceipt::default(), Some(5)).await.is_err());
            assert!(file.is_symlink() && target.exists());
            std::fs::remove_file(&file).unwrap();
            std::fs::remove_file(&target).unwrap();
        }
        std::fs::remove_dir(root).unwrap();
    }

    #[tokio::test]
    async fn legacy_partial_without_receipt_removes_sidecar_and_part_files() {
        let root = fixture_dir("legacy-remove-partial");
        let file = root.join("episode.mkv");
        let dest = file.to_str().unwrap();
        let [part, resume] = artifact_paths(dest);

        std::fs::write(&part, b"preallocated-part-bytes").unwrap();
        std::fs::write(&resume, br#"{"total":100}"#).unwrap();
        remove_download_files(dest, &DownloadReceipt::default(), Some(10)).await.unwrap();
        assert!(!Path::new(&part).exists() && !Path::new(&resume).exists());

        std::fs::write(&part, b"123456").unwrap();
        remove_download_files(dest, &DownloadReceipt::default(), Some(6)).await.unwrap();
        assert!(!Path::new(&part).exists());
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
            tokio::fs::write(&identity, serde_json::to_vec(&ResumeIdentity { validator: Some("\"one\"".into()), total: Some(MIN_VIDEO_BYTES + 3), segments: None }).unwrap()).await.unwrap();
            let response = format!("HTTP/1.1 206 Partial Content\r\nContent-Type: video/mp4\r\nContent-Length: 3\r\nContent-Range: bytes {}-{}/{}\r\nETag: \"{}\"\r\nConnection: close\r\n\r\nabc", MIN_VIDEO_BYTES, MIN_VIDEO_BYTES + 2, MIN_VIDEO_BYTES + 3, tag);
            let (url, task) = serve_once(response.into_bytes()).await;
            let result = run_download(&url, &claim_fixture(&dest), &HashMap::new(), &Arc::new(AtomicBool::new(false)), &Channel::new(|_| Ok(())), None).await;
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
        let result = run_download(&url, &claim_fixture(&dest), &HashMap::new(), &Arc::new(AtomicBool::new(false)), &Channel::new(|_| Ok(())), Some(32768)).await;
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
        copy_from_cache(&src, &claim_fixture(&dest), &Channel::new(|_| Ok(())), None).await.ok().unwrap();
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
        let result = copy_from_cache(&src, &claim_fixture(&dest), &Channel::new(|_| Ok(())), Some(4)).await;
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
        assert!(download_file_valid(name.clone(), 10, None).await);
        assert!(!download_file_valid(name.clone(), 11, None).await);
        assert!(!download_file_valid(format!("{}.part", name), 10, None).await);
        tokio::fs::remove_file(&path).await.unwrap();
        assert!(!download_file_valid(name, 10, None).await);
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

    async fn serve_range_server(
        payload: Arc<Vec<u8>>,
        allow_head: bool,
        throttle_ms: u64,
    ) -> (
        String,
        Arc<std::sync::atomic::AtomicUsize>,
        tokio::task::JoinHandle<()>,
    ) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/video.mkv", listener.local_addr().unwrap());
        let active_get = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let max_concurrent_get = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let max_clone = Arc::clone(&max_concurrent_get);
        let server_task = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let data = Arc::clone(&payload);
                let active = Arc::clone(&active_get);
                let max_seen = Arc::clone(&max_clone);
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let Ok(n) = socket.read(&mut buf).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let mut lines = req.lines();
                    let req_line = lines.next().unwrap_or("");
                    let method = req_line.split_whitespace().next().unwrap_or("GET");
                    let range_hdr = lines.find_map(|l| {
                        let (k, v) = l.split_once(':')?;
                        k.eq_ignore_ascii_case("range").then(|| v.trim().to_string())
                    });

                    if method.eq_ignore_ascii_case("HEAD") {
                        if !allow_head {
                            let _ = socket
                                .write_all(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
                                .await;
                            return;
                        }
                        let head_resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: video/x-matroska\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nETag: \"ms-v1\"\r\nConnection: close\r\n\r\n",
                            data.len()
                        );
                        let _ = socket.write_all(head_resp.as_bytes()).await;
                        return;
                    }

                    let cur = active.fetch_add(1, Ordering::SeqCst) + 1;
                    max_seen.fetch_max(cur, Ordering::SeqCst);
                    if throttle_ms > 0 {
                        tokio::time::sleep(Duration::from_millis(throttle_ms)).await;
                    }

                    if let Some(rng) = range_hdr.and_then(|r| r.strip_prefix("bytes=").map(str::to_string)) {
                        let (s_str, e_str) = rng.split_once('-').unwrap_or(("0", ""));
                        let start = s_str.parse::<usize>().unwrap_or(0);
                        let end = if e_str.is_empty() {
                            data.len().saturating_sub(1)
                        } else {
                            e_str.parse::<usize>().unwrap_or(data.len().saturating_sub(1)).min(data.len().saturating_sub(1))
                        };
                        if start <= end && end < data.len() {
                            let slice = &data[start..=end];
                            let hdr = format!(
                                "HTTP/1.1 206 Partial Content\r\nContent-Type: video/x-matroska\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nETag: \"ms-v1\"\r\nConnection: close\r\n\r\n",
                                slice.len(),
                                start,
                                end,
                                data.len()
                            );
                            let _ = socket.write_all(hdr.as_bytes()).await;
                            let _ = socket.write_all(slice).await;
                        } else {
                            let _ = socket
                                .write_all(b"HTTP/1.1 416 Range Not Satisfiable\r\nConnection: close\r\n\r\n")
                                .await;
                        }
                    } else {
                        let hdr = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: video/x-matroska\r\nContent-Length: {}\r\nETag: \"ms-v1\"\r\nConnection: close\r\n\r\n",
                            data.len()
                        );
                        let _ = socket.write_all(hdr.as_bytes()).await;
                        let _ = socket.write_all(&data).await;
                    }
                    active.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        (url, max_concurrent_get, server_task)
    }

    #[tokio::test]
    async fn multisegment_downloads_in_parallel_and_matches_bytes() {
        let dir = fixture_dir("multiseg-parallel");
        let dest = dir.join("movie.mkv").to_string_lossy().into_owned();
        let total = (2 * 1024 * 1024) as usize;
        let expected: Vec<u8> = (0..total).map(|i| ((i * 31 + (i >> 8)) & 0xff) as u8).collect();
        let payload = Arc::new(expected.clone());
        let (url, max_concurrent, server_task) = serve_range_server(payload, true, 40).await;

        let res = run_download_inner(
            &url,
            &claim_fixture(&dest),
            &HashMap::new(),
            &Arc::new(AtomicBool::new(false)),
            &Channel::new(|_| Ok(())),
            None,
            1024 * 1024,
            true,
        )
        .await;
        server_task.abort();
        assert!(res.is_ok(), "multiseg download failed");
        assert!(
            max_concurrent.load(Ordering::SeqCst) >= 2,
            "expected >= 2 concurrent range workers, got {}",
            max_concurrent.load(Ordering::SeqCst)
        );
        let actual = tokio::fs::read(&dest).await.unwrap();
        assert_eq!(actual, expected);
        assert!(!std::path::Path::new(&format!("{dest}.part")).exists());
        assert!(!std::path::Path::new(&format!("{dest}.part.vayra-resume.json")).exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn multisegment_resumes_after_partial_segments() {
        let dir = fixture_dir("multiseg-resume");
        let dest = dir.join("movie.mkv").to_string_lossy().into_owned();
        let part = format!("{dest}.part");
        let identity_path = format!("{part}.vayra-resume.json");
        let total = (2 * 1024 * 1024) as u64;
        let expected: Vec<u8> = (0..total as usize)
            .map(|i| ((i * 17 + 5) & 0xff) as u8)
            .collect();

        // Pre-populate .part with the first half of segment 0 and segment 1 already written.
        let mut segments = build_segments(total, 4);
        let mut partial = vec![0u8; total as usize];
        let seg0_done = 128 * 1024;
        partial[0..seg0_done].copy_from_slice(&expected[0..seg0_done]);
        segments[0].cursor = seg0_done as u64;
        let s1 = segments[1].start as usize;
        let s1_mid = s1 + 64 * 1024;
        partial[s1..s1_mid].copy_from_slice(&expected[s1..s1_mid]);
        segments[1].cursor = s1_mid as u64;
        tokio::fs::write(&part, &partial).await.unwrap();
        let identity = ResumeIdentity {
            validator: Some("\"ms-v1\"".to_string()),
            total: Some(total),
            segments: Some(segments),
        };
        tokio::fs::write(&identity_path, serde_json::to_vec(&identity).unwrap())
            .await
            .unwrap();

        let (url, _, server_task) = serve_range_server(Arc::new(expected.clone()), true, 0).await;
        let res = run_download_inner(
            &url,
            &claim_fixture(&dest),
            &HashMap::new(),
            &Arc::new(AtomicBool::new(false)),
            &Channel::new(|_| Ok(())),
            None,
            1024 * 1024,
            true,
        )
        .await;
        server_task.abort();
        assert!(res.is_ok(), "multiseg resume failed");
        let actual = tokio::fs::read(&dest).await.unwrap();
        assert_eq!(actual, expected);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn multisegment_falls_back_when_head_rejected() {
        let dir = fixture_dir("multiseg-fallback");
        let dest = dir.join("movie.mkv").to_string_lossy().into_owned();
        let total = (1024 * 1024) as usize;
        let expected: Vec<u8> = (0..total).map(|i| (i & 0xff) as u8).collect();
        let (url, _, server_task) = serve_range_server(Arc::new(expected.clone()), false, 0).await;

        let res = run_download_inner(
            &url,
            &claim_fixture(&dest),
            &HashMap::new(),
            &Arc::new(AtomicBool::new(false)),
            &Channel::new(|_| Ok(())),
            None,
            512 * 1024,
            true,
        )
        .await;
        server_task.abort();
        assert!(res.is_ok(), "fallback single-stream download failed");
        let actual = tokio::fs::read(&dest).await.unwrap();
        assert_eq!(actual, expected);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn writes_sidecar_subtitle_next_to_video_and_rejects_bad_extensions() {
        let dir = std::env::temp_dir().join(format!("vayra-sub-sidecar-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let video = dir.join("S01E01.mkv");
        let saved = download_write_subtitle_sidecar(
            video.to_string_lossy().into_owned(),
            "../fr/../../bad".into(),
            "srt".into(),
            "1\n00:00:01,000 --> 00:00:03,000\nBonjour\n".into(),
        )
        .await
        .unwrap();
        let saved_path = PathBuf::from(&saved);
        assert_eq!(saved_path.parent().unwrap(), dir.as_path());
        assert!(saved_path.file_name().unwrap().to_string_lossy().ends_with(".srt"));
        assert!(tokio::fs::read_to_string(&saved_path).await.unwrap().contains("Bonjour"));

        let bad_ext = download_write_subtitle_sidecar(
            video.to_string_lossy().into_owned(),
            "en".into(),
            "exe".into(),
            "nope".into(),
        )
        .await;
        assert!(bad_ext.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
