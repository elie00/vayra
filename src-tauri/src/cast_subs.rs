use serde::Deserialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize)]
pub struct CastSub {
    pub kind: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub src_index: Option<u32>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub off: bool,
    #[serde(default)]
    pub delay_sec: f64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CastSubStyle {
    #[serde(default = "default_font_size")]
    pub font_size: u32,
    #[serde(default = "default_white")]
    pub font_color: String,
    #[serde(default = "default_black")]
    pub border_color: String,
    #[serde(default)]
    pub border_size: u32,
    #[serde(default = "default_margin")]
    pub margin_y: u32,
    #[serde(default = "default_align")]
    pub align_x: String,
}

fn default_font_size() -> u32 {
    28
}

fn default_white() -> String {
    "#FFFFFF".to_string()
}

fn default_black() -> String {
    "#000000".to_string()
}

fn default_margin() -> u32 {
    12
}

fn default_align() -> String {
    "center".to_string()
}

impl Default for CastSubStyle {
    fn default() -> Self {
        CastSubStyle {
            font_size: default_font_size(),
            font_color: default_white(),
            border_color: default_black(),
            border_size: 0,
            margin_y: default_margin(),
            align_x: default_align(),
        }
    }
}

pub struct PreparedSub {
    pub path: PathBuf,
    pub force_style: String,
}

fn hex_to_ass_bgr(hex: &str) -> String {
    let clean = hex.trim().trim_start_matches('#');
    let parsed = if clean.len() == 6 {
        u32::from_str_radix(clean, 16).ok()
    } else if clean.len() == 3 {
        let r = &clean[0..1];
        let g = &clean[1..2];
        let b = &clean[2..3];
        u32::from_str_radix(&format!("{r}{r}{g}{g}{b}{b}"), 16).ok()
    } else {
        None
    };
    match parsed {
        Some(rgb) => {
            let r = (rgb >> 16) & 0xFF;
            let g = (rgb >> 8) & 0xFF;
            let b = rgb & 0xFF;
            format!("&H00{:02X}{:02X}{:02X}", b, g, r)
        }
        None => "&H00FFFFFF".to_string(),
    }
}

fn ass_alignment(align_x: &str) -> u32 {
    match align_x.to_lowercase().as_str() {
        "left" => 1,
        "right" => 3,
        _ => 2,
    }
}

// ffmpeg turns text subtitles into ASS with PlayResY 288, and libass sizes
// Fontsize, Outline and MarginV against it. VAYRA's sizes are pixels at a 720p
// height, like mpv's, and the margin is a percentage of the picture height.
const ASS_PLAY_RES_Y: f64 = 288.0;

pub fn build_force_style(style: &CastSubStyle) -> String {
    let scale = ASS_PLAY_RES_Y / 720.0;
    let primary = hex_to_ass_bgr(&style.font_color);
    let outline_color = hex_to_ass_bgr(&style.border_color);
    let alignment = ass_alignment(&style.align_x);
    let margin = (f64::from(style.margin_y) * ASS_PLAY_RES_Y / 100.0).round();
    format!(
        "Fontsize={:.1},PrimaryColour={},OutlineColour={},BorderStyle=1,Outline={:.1},Shadow=0,Alignment={},MarginV={}",
        f64::from(style.font_size) * scale,
        primary,
        outline_color,
        f64::from(style.border_size) * scale,
        alignment,
        margin,
    )
}

pub fn burn_filter(path: &str, force_style: &str) -> String {
    let escaped = escape_subtitles_path(Path::new(path));
    format!("subtitles={}:force_style='{}'", escaped, force_style)
}

/// ffmpeg unescapes a filter argument twice: once for the filtergraph and once for
/// the option value. One level is not enough for the colon of `C:/`, which then
/// ends the path and makes the rest read as the next option.
pub fn escape_subtitles_path(path: &Path) -> String {
    fn escape(text: &str, special: &[char]) -> String {
        let mut out = String::with_capacity(text.len());
        for c in text.chars() {
            if special.contains(&c) {
                out.push('\\');
            }
            out.push(c);
        }
        out
    }
    let raw = path.to_string_lossy().replace('\\', "/");
    let option_value = escape(&raw, &['\\', '\'', ':']);
    escape(&option_value, &['\\', '\'', '[', ']', ',', ';'])
}

fn prepared_cache() -> &'static Mutex<HashMap<String, PathBuf>> {
    static CACHE: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

fn castsubs_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("harbor-castsubs");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn sniff_format(url: &str, content_type: Option<&str>, declared: Option<&str>) -> String {
    if let Some(fmt) = declared {
        let f = fmt.to_lowercase();
        if f == "srt" || f == "ass" || f == "ssa" || f == "vtt" {
            return f;
        }
    }
    let lower = url.to_lowercase();
    if lower.ends_with(".vtt") || content_type.is_some_and(|c| c.contains("vtt")) {
        return "vtt".to_string();
    }
    if lower.ends_with(".ass") || lower.ends_with(".ssa") {
        return "ass".to_string();
    }
    "srt".to_string()
}

async fn download_remote(url: &str, declared_format: Option<&str>, dir: &Path) -> Option<PathBuf> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .gzip(true)
        .build()
        .ok()?;
    let res = client
        .get(url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        )
        .header("Accept", "*/*")
        .send()
        .await
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    let ct = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_lowercase());
    let fmt = sniff_format(url, ct.as_deref(), declared_format);
    let raw = res.bytes().await.ok()?;
    let bytes: Vec<u8> = if raw.len() >= 2 && raw[0] == 0x1f && raw[1] == 0x8b {
        let mut decoder = flate2::read::GzDecoder::new(&raw[..]);
        let mut decoded = Vec::with_capacity(raw.len() * 4);
        decoder.read_to_end(&mut decoded).ok()?;
        decoded
    } else {
        raw.to_vec()
    };
    let raw_path = dir.join(format!("{}.{}", Uuid::new_v4(), fmt));
    std::fs::write(&raw_path, &bytes).ok()?;
    if fmt == "vtt" {
        convert_to_srt(&raw_path, dir).await
    } else {
        Some(raw_path)
    }
}

fn is_http_url(s: &str) -> bool {
    let lower = s.to_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

async fn prepare_local(path: &str, declared_format: Option<&str>, dir: &Path) -> Option<PathBuf> {
    let src = PathBuf::from(path);
    if !src.is_file() {
        return None;
    }
    let fmt = sniff_format(path, None, declared_format);
    if fmt == "vtt" {
        convert_to_srt(&src, dir).await
    } else {
        Some(src)
    }
}

async fn convert_to_srt(input: &Path, dir: &Path) -> Option<PathBuf> {
    let ffmpeg = crate::transcode::locate_ffmpeg()?;
    let out = dir.join(format!("{}.srt", Uuid::new_v4()));
    let mut cmd = tokio::process::Command::new(&ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-y")
        .arg("-i")
        .arg(input)
        .arg(&out);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let status = cmd.status().await.ok()?;
    if status.success() && out.is_file() {
        Some(out)
    } else {
        None
    }
}

async fn extract_embedded(
    source_url: &str,
    src_index: u32,
    headers: &HashMap<String, String>,
    dir: &Path,
) -> Option<PathBuf> {
    let ffmpeg = crate::transcode::locate_ffmpeg()?;
    let out = dir.join(format!("{}.srt", Uuid::new_v4()));
    let mut cmd = tokio::process::Command::new(&ffmpeg);
    cmd.arg("-hide_banner").arg("-loglevel").arg("error").arg("-y");
    apply_ffmpeg_headers(&mut cmd, headers);
    cmd.arg("-i")
        .arg(source_url)
        .arg("-map")
        .arg(format!("0:s:{}", src_index))
        .arg("-c:s")
        .arg("srt")
        .arg(&out);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let status = cmd.status().await.ok()?;
    if status.success() && out.is_file() {
        Some(out)
    } else {
        None
    }
}

fn apply_ffmpeg_headers(cmd: &mut tokio::process::Command, headers: &HashMap<String, String>) {
    for (k, v) in headers {
        if k.to_lowercase() == "user-agent" {
            cmd.arg("-user_agent").arg(v);
        }
    }
    let mut blob = String::new();
    for (k, v) in headers {
        if k.to_lowercase() == "user-agent" {
            continue;
        }
        blob.push_str(&format!("{}: {}\r\n", k, v));
    }
    if !blob.is_empty() {
        cmd.arg("-headers").arg(blob);
    }
}

pub async fn prepare(
    sub: &CastSub,
    style: &CastSubStyle,
    source_url: &str,
    headers: &HashMap<String, String>,
    seek_start: f64,
) -> Option<PreparedSub> {
    if sub.off {
        return None;
    }
    // Without libass the burn-in filter breaks the whole transcode and the
    // device gets an empty stream: cast without subtitles instead.
    if crate::transcode::locate_subtitles_ffmpeg().is_none() {
        eprintln!("[harbor::cast] no ffmpeg with the libass `subtitles` filter (brew install ffmpeg-full) — casting without subtitles");
        return None;
    }
    let dir = castsubs_dir();
    // Restyling a cast reloads it: reuse the prepared file instead of reading
    // the whole video again to extract an embedded track.
    let key = format!("{}|{:?}|{:?}|{}", sub.kind, sub.url, sub.src_index, source_url);
    let cached = prepared_cache()
        .lock()
        .ok()
        .and_then(|c| c.get(&key).cloned())
        .filter(|p| p.is_file());
    let base = match cached {
        Some(path) => path,
        None => {
            let fresh = match sub.kind.as_str() {
                "external" => {
                    let url = sub.url.as_deref()?;
                    if is_http_url(url) {
                        download_remote(url, sub.format.as_deref(), &dir).await?
                    } else {
                        prepare_local(url, sub.format.as_deref(), &dir).await?
                    }
                }
                "embedded" => {
                    let idx = sub.src_index?;
                    extract_embedded(source_url, idx, headers, &dir).await?
                }
                _ => return None,
            };
            if let Ok(mut c) = prepared_cache().lock() {
                c.insert(key, fresh.clone());
            }
            fresh
        }
    };
    let shift = effective_subtitle_shift(seek_start, sub.delay_sec);
    let path = if shift > 0.05 {
        shift_subtitle(&base, shift, &dir).await.unwrap_or(base)
    } else if shift < -0.05 {
        delay_subtitle(&base, -shift, &dir).await.unwrap_or(base)
    } else {
        base
    };
    Some(PreparedSub {
        path,
        force_style: build_force_style(style),
    })
}

pub fn effective_subtitle_shift(seek_start: f64, delay_sec: f64) -> f64 {
    let video_seek = if seek_start > 1.0 { seek_start } else { 0.0 };
    let delay = if delay_sec.is_finite() { delay_sec } else { 0.0 };
    video_seek - delay
}

async fn delay_subtitle(input: &Path, delay_sec: f64, dir: &Path) -> Option<PathBuf> {
    let ffmpeg = crate::transcode::locate_ffmpeg()?;
    let out = dir.join(format!("{}.srt", Uuid::new_v4()));
    let mut cmd = tokio::process::Command::new(&ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-y")
        .arg("-itsoffset")
        .arg(format!("{:.3}", delay_sec))
        .arg("-i")
        .arg(input)
        .arg("-c:s")
        .arg("srt")
        .arg(&out);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let status = cmd.status().await.ok()?;
    if status.success() && out.is_file() {
        Some(out)
    } else {
        None
    }
}

async fn shift_subtitle(input: &Path, seek_start: f64, dir: &Path) -> Option<PathBuf> {
    let ffmpeg = crate::transcode::locate_ffmpeg()?;
    let out = dir.join(format!("{}.srt", Uuid::new_v4()));
    let mut cmd = tokio::process::Command::new(&ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-y")
        .arg("-ss")
        .arg(format!("{:.3}", seek_start))
        .arg("-i")
        .arg(input)
        .arg("-c:s")
        .arg("srt")
        .arg(&out);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let status = cmd.status().await.ok()?;
    if status.success() && out.is_file() {
        Some(out)
    } else {
        None
    }
}

pub fn cleanup() {
    let _ = std::fs::remove_dir_all(castsubs_dir());
}

#[cfg(test)]
mod tests {
    use super::{burn_filter, escape_subtitles_path};
    use std::path::Path;
    use super::{build_force_style, CastSubStyle};

    #[test]
    fn force_style_maps_720p_sizes_and_margin_percent_to_ffmpeg_play_res() {
        let style = CastSubStyle {
            font_size: 45,
            font_color: "#FFE45E".into(),
            border_color: "#000000".into(),
            border_size: 3,
            margin_y: 8,
            align_x: "center".into(),
        };
        assert_eq!(
            build_force_style(&style),
            "Fontsize=18.0,PrimaryColour=&H005EE4FF,OutlineColour=&H00000000,BorderStyle=1,Outline=1.2,Shadow=0,Alignment=2,MarginV=23",
        );
    }

    #[test]
    fn paths_are_escaped_for_both_levels_of_the_filter_parser() {
        assert_eq!(escape_subtitles_path(Path::new("/tmp/subs/a.srt")), "/tmp/subs/a.srt");
        assert_eq!(
            escape_subtitles_path(Path::new(r"C:\Users\me\a.srt")),
            r"C\\:/Users/me/a.srt",
        );
        assert_eq!(
            escape_subtitles_path(Path::new(r"C:\Users\O'Neil\a,b [1].srt")),
            r"C\\:/Users/O\\\'Neil/a\,b \[1\].srt",
        );
    }

    #[test]
    #[ignore = "needs an ffmpeg built with libass: cargo test --lib ffmpeg_reads -- --ignored"]
    fn ffmpeg_reads_the_escaped_path() {
        let dir = std::env::temp_dir().join(format!("vayra sub's, [{}]", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let srt = dir.join("a.srt");
        std::fs::write(&srt, "1\n00:00:00,000 --> 00:00:01,000\nBonjour\n").unwrap();
        let output = std::process::Command::new(crate::transcode::locate_subtitles_ffmpeg().unwrap())
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=size=320x180:duration=1", "-vf"])
            .arg(burn_filter(srt.to_str().unwrap(), "FontSize=20"))
            .args(["-f", "null", "-"])
            .output()
            .unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    }

    #[test]
    fn zero_border_means_no_outline() {
        let style = CastSubStyle { border_size: 0, ..CastSubStyle::default() };
        assert!(build_force_style(&style).contains(",Outline=0.0,"));
    }

    #[test]
    fn effective_subtitle_shift_combines_seek_and_delay_safely() {
        assert!((super::effective_subtitle_shift(25.0, 0.0) - 25.0).abs() < 1e-6);
        assert!((super::effective_subtitle_shift(0.5, 0.0) - 0.0).abs() < 1e-6);
        assert!((super::effective_subtitle_shift(0.0, 2.5) - -2.5).abs() < 1e-6);
        assert!((super::effective_subtitle_shift(0.0, -1.5) - 1.5).abs() < 1e-6);
        assert!((super::effective_subtitle_shift(25.0, 2.5) - 22.5).abs() < 1e-6);
        assert!((super::effective_subtitle_shift(25.0, f64::NAN) - 25.0).abs() < 1e-6);
        assert!((super::effective_subtitle_shift(0.5, f64::INFINITY) - 0.0).abs() < 1e-6);
    }
}
