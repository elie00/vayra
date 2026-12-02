//! Reads and writes files that live wherever the user keeps their media.
//!
//! The fs plugin is deliberately scoped to the app's own picture folder — see
//! `capabilities/default.json` — so the frontend cannot touch a media library or
//! an export target through it. Those paths come here instead, the same way
//! folder scanning already does in `local_lib`.

use futures_util::StreamExt;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tokio::io::AsyncReadExt;

const MAX_READ_TEXT_BYTES: usize = 8 * 1024 * 1024;
const MAX_WRITE_TEXT_BYTES: usize = 16 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES: usize = 25 * 1024 * 1024;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30);

const READ_TEXT_EXTS: &[&str] = &["nfo", "m3u", "m3u8", "srt", "vtt", "ass", "ssa", "sub"];
const WRITE_TEXT_EXTS: &[&str] = &["nfo", "m3u", "m3u8"];
const DOWNLOAD_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
const LIST_DIR_EXTS: &[&str] = &[
    "mkv", "mp4", "m4v", "mov", "avi", "wmv", "webm", "ts", "m2ts", "mpg", "mpeg", "flv", "ogv",
    "nfo", "jpg", "jpeg", "png", "webp", "srt", "vtt", "ass", "ssa", "sub",
];

const SENSITIVE_COMPONENTS: &[&str] = &[".ssh", ".gnupg", ".aws", ".kube", ".docker", ".git"];

fn has_allowed_ext(path: &Path, allowed: &[&str]) -> bool {
    let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    allowed.contains(&lower.as_str())
}

fn is_system_dir(path: &Path) -> bool {
    let raw = path.to_string_lossy().replace('\\', "/");
    let stripped = raw
        .strip_prefix("//?/")
        .or_else(|| raw.strip_prefix("//./"))
        .unwrap_or(&raw);
    let lower = stripped.to_ascii_lowercase();
    let norm = lower.trim_end_matches('/');

    const UNIX_BLOCKED: &[&str] = &[
        "/etc",
        "/private/etc",
        "/system",
        "/bin",
        "/sbin",
        "/usr",
        "/var/db",
        "/private/var/db",
    ];
    for prefix in UNIX_BLOCKED {
        if norm == *prefix || norm.starts_with(&format!("{}/", prefix)) {
            return true;
        }
    }

    // Windows system roots (e.g. c:/windows, c:/program files, c:/program files (x86))
    if let Some(rest) = norm.get(1..) {
        if rest.starts_with(":/") {
            for suffix in ["/windows", "/program files", "/program files (x86)"] {
                let win_prefix = format!("{}:{}", &norm[..1], suffix);
                if norm == win_prefix || norm.starts_with(&format!("{}/", win_prefix)) {
                    return true;
                }
            }
        }
    }

    false
}

fn check_path_guards(path: &Path) -> Result<(), String> {
    for comp in path.components() {
        match comp {
            Component::ParentDir => {
                return Err("parent directory traversal is not allowed".to_string());
            }
            Component::Normal(seg) => {
                let s = seg.to_string_lossy().to_ascii_lowercase();
                if SENSITIVE_COMPONENTS.contains(&s.as_str()) {
                    return Err(format!("access to sensitive path component '{}' is blocked", s));
                }
            }
            _ => {}
        }
    }
    if is_system_dir(path) {
        return Err("access to system directory is blocked".to_string());
    }
    Ok(())
}

fn validate_raw_path(raw: &str) -> Result<PathBuf, String> {
    if raw.is_empty() || raw.contains('\0') {
        return Err("invalid path".to_string());
    }
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err("path must be absolute".to_string());
    }
    check_path_guards(&path)?;
    Ok(path)
}

async fn canonicalize_existing_prefix(path: &Path) -> Result<PathBuf, String> {
    let mut cur = path.to_path_buf();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    loop {
        match tokio::fs::canonicalize(&cur).await {
            Ok(mut canonical) => {
                for seg in tail.into_iter().rev() {
                    canonical.push(seg);
                }
                check_path_guards(&canonical)?;
                return Ok(canonical);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let Some(name) = cur.file_name().map(|n| n.to_os_string()) else {
                    return Err(format!("{}: no existing ancestor", path.display()));
                };
                tail.push(name);
                if !cur.pop() {
                    return Err(format!("{}: no existing ancestor", path.display()));
                }
            }
            Err(e) => return Err(format!("{}: {}", path.display(), e)),
        }
    }
}

async fn reject_if_symlink(path: &Path) -> Result<(), String> {
    match tokio::fs::symlink_metadata(path).await {
        Ok(meta) if meta.file_type().is_symlink() => {
            Err(format!("{}: refusing to access symlink", path.display()))
        }
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("{}: {}", path.display(), e)),
    }
}

/// File names directly inside a folder. Used to find a video's sidecars without
/// walking the whole library again.
#[tauri::command]
pub async fn vayra_list_dir_files(dir: String) -> Result<Vec<String>, String> {
    let raw_dir = validate_raw_path(&dir)?;
    let canonical_dir = tokio::fs::canonicalize(&raw_dir)
        .await
        .map_err(|e| format!("{}: {}", dir, e))?;
    check_path_guards(&canonical_dir)?;

    tauri::async_runtime::spawn_blocking(move || {
        let entries = std::fs::read_dir(&canonical_dir).map_err(|e| format!("{}: {}", dir, e))?;
        let mut out = Vec::new();
        for entry in entries.flatten() {
            if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                let p = entry.path();
                if !has_allowed_ext(&p, LIST_DIR_EXTS) {
                    continue;
                }
                if let Some(name) = entry.file_name().to_str() {
                    out.push(name.to_string());
                }
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn vayra_read_text_file(path: String) -> Result<String, String> {
    let raw_path = validate_raw_path(&path)?;
    if !has_allowed_ext(&raw_path, READ_TEXT_EXTS) {
        return Err(format!("{}: file extension not allowed", path));
    }
    let canonical = tokio::fs::canonicalize(&raw_path)
        .await
        .map_err(|e| format!("{}: {}", path, e))?;
    check_path_guards(&canonical)?;
    if !has_allowed_ext(&canonical, READ_TEXT_EXTS) {
        return Err(format!("{}: resolved extension not allowed", path));
    }
    let meta = tokio::fs::metadata(&canonical)
        .await
        .map_err(|e| format!("{}: {}", path, e))?;
    if !meta.is_file() {
        return Err(format!("{}: not a regular file", path));
    }
    if meta.len() > MAX_READ_TEXT_BYTES as u64 {
        return Err(format!("{}: file exceeds {} byte limit", path, MAX_READ_TEXT_BYTES));
    }
    let file = tokio::fs::File::open(&canonical)
        .await
        .map_err(|e| format!("{}: {}", path, e))?;
    let mut buf = Vec::with_capacity(meta.len().min(MAX_READ_TEXT_BYTES as u64) as usize);
    let mut limited = file.take((MAX_READ_TEXT_BYTES + 1) as u64);
    limited
        .read_to_end(&mut buf)
        .await
        .map_err(|e| format!("{}: {}", path, e))?;
    if buf.len() > MAX_READ_TEXT_BYTES {
        return Err(format!("{}: file exceeds {} byte limit", path, MAX_READ_TEXT_BYTES));
    }
    String::from_utf8(buf).map_err(|e| format!("{}: {}", path, e))
}

#[tauri::command]
pub async fn vayra_write_text_file(path: String, contents: String) -> Result<(), String> {
    if contents.len() > MAX_WRITE_TEXT_BYTES {
        return Err(format!("contents exceed {} byte limit", MAX_WRITE_TEXT_BYTES));
    }
    let raw_path = validate_raw_path(&path)?;
    if !has_allowed_ext(&raw_path, WRITE_TEXT_EXTS) {
        return Err(format!("{}: file extension not allowed", path));
    }
    reject_if_symlink(&raw_path).await?;
    let canonical = canonicalize_existing_prefix(&raw_path).await?;
    if !has_allowed_ext(&canonical, WRITE_TEXT_EXTS) {
        return Err(format!("{}: resolved extension not allowed", path));
    }
    create_parent(&canonical).await?;
    tokio::fs::write(&canonical, contents)
        .await
        .map_err(|e| format!("{}: {}", path, e))
}

fn is_forbidden_ipv4(v4: std::net::Ipv4Addr) -> bool {
    let o = v4.octets();
    let is_cgnat = o[0] == 100 && (o[1] & 0b1100_0000) == 64;
    let is_benchmark = o[0] == 198 && (o[1] == 18 || o[1] == 19);
    v4.is_private()
        || v4.is_loopback()
        || v4.is_link_local()
        || v4.is_unspecified()
        || v4.is_broadcast()
        || v4.is_multicast()
        || is_cgnat
        || is_benchmark
}

fn is_forbidden_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => is_forbidden_ipv4(v4),
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_forbidden_ipv4(mapped);
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
        }
    }
}

async fn validate_public_url(parsed: &url::Url) -> Result<Vec<std::net::SocketAddr>, String> {
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!("unsupported url scheme: {}", parsed.scheme()));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "missing url host".to_string())?;
    let trimmed = host.trim_start_matches('[').trim_end_matches(']');
    if trimmed.eq_ignore_ascii_case("localhost") || trimmed.to_ascii_lowercase().ends_with(".localhost") {
        return Err("blocked local/private host".to_string());
    }
    let port = parsed
        .port_or_known_default()
        .ok_or_else(|| "missing url port".to_string())?;
    if let Ok(ip) = trimmed.parse::<std::net::IpAddr>() {
        if is_forbidden_ip(ip) {
            return Err(format!("blocked private/loopback IP: {}", ip));
        }
        return Ok(vec![std::net::SocketAddr::new(ip, port)]);
    }
    let resolved: Vec<std::net::SocketAddr> = tokio::net::lookup_host((trimmed, port))
        .await
        .map_err(|e| format!("dns lookup: {}", e))?
        .collect();
    if resolved.is_empty() {
        return Err("dns returned no addresses".to_string());
    }
    for addr in &resolved {
        if is_forbidden_ip(addr.ip()) {
            return Err(format!("blocked private/loopback resolved IP: {}", addr.ip()));
        }
    }
    Ok(resolved)
}

/// Fetch a URL straight to a file. Artwork alongside an exported .nfo runs to
/// hundreds of kilobytes a piece, which has no business crossing the IPC bridge.
#[tauri::command]
pub async fn vayra_download_to_file(url: String, dest: String) -> Result<(), String> {
    let mut current = url::Url::parse(&url).map_err(|e| format!("invalid url: {}", e))?;
    let raw_dest = validate_raw_path(&dest)?;
    if !has_allowed_ext(&raw_dest, DOWNLOAD_EXTS) {
        return Err(format!("{}: file extension not allowed", dest));
    }
    reject_if_symlink(&raw_dest).await?;
    let canonical_dest = canonicalize_existing_prefix(&raw_dest).await?;
    if !has_allowed_ext(&canonical_dest, DOWNLOAD_EXTS) {
        return Err(format!("{}: resolved extension not allowed", dest));
    }

    const MAX_REDIRECTS: usize = 5;
    let mut res = None;
    for hop in 0..=MAX_REDIRECTS {
        let pinned_addrs = validate_public_url(&current).await?;
        let host = current.host_str().unwrap_or_default().to_string();
        let client = reqwest::Client::builder()
            .timeout(DOWNLOAD_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(&host, &pinned_addrs)
            .build()
            .map_err(|e| format!("client: {}", e))?;
        let resp = client
            .get(current.clone())
            .send()
            .await
            .map_err(|e| format!("request: {}", e))?;
        if resp.status().is_redirection() {
            if hop == MAX_REDIRECTS {
                return Err("too many redirects".to_string());
            }
            let loc = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "redirect missing Location".to_string())?;
            current = current
                .join(loc)
                .map_err(|e| format!("invalid redirect url: {}", e))?;
            continue;
        }
        res = Some(resp);
        break;
    }
    let res = res.ok_or_else(|| "no response".to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status().as_u16()));
    }
    if let Some(len) = res.content_length() {
        if len > MAX_DOWNLOAD_BYTES as u64 {
            return Err(format!("download exceeds {} byte limit", MAX_DOWNLOAD_BYTES));
        }
    }
    let mut stream = res.bytes_stream();
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("body: {}", e))?;
        if buf.len().saturating_add(chunk.len()) > MAX_DOWNLOAD_BYTES {
            return Err(format!("download exceeds {} byte limit", MAX_DOWNLOAD_BYTES));
        }
        buf.extend_from_slice(&chunk);
    }

    reject_if_symlink(&canonical_dest).await?;
    create_parent(&canonical_dest).await?;
    tokio::fs::write(&canonical_dest, &buf)
        .await
        .map_err(|e| format!("{}: {}", dest, e))
}

async fn create_parent(path: &Path) -> Result<(), String> {
    let Some(parent) = path.parent() else { return Ok(()) };
    if parent.as_os_str().is_empty() {
        return Ok(());
    }
    tokio::fs::create_dir_all(parent)
        .await
        .map_err(|e| format!("{}: {}", parent.display(), e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("vayra-user-files-{}", name));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn listing_a_folder_names_its_files_and_skips_folders() {
        let dir = scratch("list");
        std::fs::write(dir.join("Movie.mkv"), b"x").unwrap();
        std::fs::write(dir.join("Movie.nfo"), b"x").unwrap();
        std::fs::write(dir.join("notes.txt"), b"x").unwrap();
        std::fs::create_dir(dir.join("Extras")).unwrap();

        let mut names = vayra_list_dir_files(dir.to_string_lossy().to_string())
            .await
            .unwrap();
        names.sort();
        assert_eq!(names, vec!["Movie.mkv".to_string(), "Movie.nfo".to_string()]);
    }

    #[tokio::test]
    async fn listing_a_missing_folder_is_an_error_not_an_empty_list() {
        let missing = std::env::temp_dir().join("vayra-user-files-nope");
        let _ = std::fs::remove_dir_all(&missing);
        assert!(vayra_list_dir_files(missing.to_string_lossy().to_string())
            .await
            .is_err());
    }

    #[tokio::test]
    async fn text_written_reads_back_unchanged() {
        let dir = scratch("text");
        let path = dir.join("Movie.nfo").to_string_lossy().to_string();
        let body = "<movie><title>Amélie</title></movie>";

        vayra_write_text_file(path.clone(), body.to_string()).await.unwrap();
        assert_eq!(vayra_read_text_file(path).await.unwrap(), body);
    }

    #[tokio::test]
    async fn writing_creates_the_folder_the_file_needs() {
        let dir = scratch("parent");
        let path = dir.join("Season 01").join("ep.nfo").to_string_lossy().to_string();

        vayra_write_text_file(path.clone(), "x".to_string()).await.unwrap();
        assert_eq!(vayra_read_text_file(path).await.unwrap(), "x");
    }

    #[tokio::test]
    async fn reading_a_file_that_is_not_there_says_so() {
        let dir = scratch("missing");
        let path = dir.join("absent.nfo").to_string_lossy().to_string();
        assert!(vayra_read_text_file(path).await.is_err());
    }

    #[tokio::test]
    async fn rejects_disallowed_extensions_and_sensitive_paths() {
        let dir = scratch("guards");
        let zshrc = dir.join(".zshrc");
        std::fs::write(&zshrc, "export SECRET=1").unwrap();
        assert!(vayra_read_text_file(zshrc.to_string_lossy().to_string()).await.is_err());
        assert!(vayra_write_text_file(zshrc.to_string_lossy().to_string(), "x".into()).await.is_err());

        let ssh_dir = dir.join(".ssh");
        std::fs::create_dir_all(&ssh_dir).unwrap();
        let id_rsa = ssh_dir.join("id_rsa");
        std::fs::write(&id_rsa, "key").unwrap();
        assert!(vayra_read_text_file(id_rsa.to_string_lossy().to_string()).await.is_err());
        assert!(vayra_list_dir_files(ssh_dir.to_string_lossy().to_string()).await.is_err());

        let ssh_nfo = ssh_dir.join("leak.nfo");
        std::fs::write(&ssh_nfo, "x").unwrap();
        assert!(vayra_read_text_file(ssh_nfo.to_string_lossy().to_string()).await.is_err());
    }

    #[tokio::test]
    async fn rejects_traversal_relative_paths_and_system_dirs() {
        let dir = scratch("traversal");
        let bad = format!("{}/../Movie.nfo", dir.display());
        assert!(vayra_read_text_file(bad.clone()).await.is_err());
        assert!(vayra_write_text_file(bad, "x".into()).await.is_err());
        assert!(vayra_read_text_file("relative/Movie.nfo".into()).await.is_err());
        assert!(vayra_read_text_file("/etc/passwd".into()).await.is_err());
        assert!(vayra_list_dir_files("/etc".into()).await.is_err());
        assert!(is_system_dir(Path::new("/private/etc/hosts")));
        assert!(is_system_dir(Path::new("/System/Library")));
        assert!(is_system_dir(Path::new("C:\\Windows\\System32")));
        assert!(is_system_dir(Path::new("\\\\?\\C:\\Program Files\\App")));
    }

    #[tokio::test]
    async fn rejects_non_http_schemes_and_bad_download_extensions() {
        let dir = scratch("dl-scheme");
        let dest = dir.join("poster.jpg").to_string_lossy().to_string();
        assert!(vayra_download_to_file("file:///etc/passwd".into(), dest.clone()).await.is_err());
        assert!(vayra_download_to_file("ftp://example.com/a.jpg".into(), dest).await.is_err());

        let bad_dest = dir.join("payload.sh").to_string_lossy().to_string();
        assert!(vayra_download_to_file("https://example.com/a.jpg".into(), bad_dest).await.is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn rejects_symlink_escape_on_read_and_write() {
        let dir = scratch("symlink");
        let secret = dir.join("secret.txt");
        std::fs::write(&secret, "top-secret").unwrap();
        let link_nfo = dir.join("escape.nfo");
        std::os::unix::fs::symlink(&secret, &link_nfo).unwrap();

        assert!(vayra_read_text_file(link_nfo.to_string_lossy().to_string()).await.is_err());
        assert!(vayra_write_text_file(link_nfo.to_string_lossy().to_string(), "x".into()).await.is_err());
    }

    #[tokio::test]
    async fn inv22_blocks_ssrf_private_loopback_and_ipv4_mapped_v6() {
        use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
        assert!(is_forbidden_ip(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1))));
        assert!(is_forbidden_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1))));
        assert!(is_forbidden_ip(IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254))));
        assert!(is_forbidden_ip(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1))));
        assert!(is_forbidden_ip(IpAddr::V6(Ipv6Addr::LOCALHOST)));
        assert!(is_forbidden_ip(IpAddr::V6("::ffff:169.254.169.254".parse().unwrap())));
        assert!(!is_forbidden_ip(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1))));

        let dir = scratch("dl-ssrf");
        let dest = dir.join("poster.jpg").to_string_lossy().to_string();
        assert!(vayra_download_to_file("http://169.254.169.254/latest.jpg".into(), dest.clone()).await.is_err());
        assert!(vayra_download_to_file("http://[::ffff:127.0.0.1]/a.jpg".into(), dest).await.is_err());
    }
}
