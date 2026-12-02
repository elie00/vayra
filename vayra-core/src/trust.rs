//! Trust filter. Mirror of `src/lib/streams/trust.ts`.

use crate::types::*;
use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::HashSet;
#[cfg(not(target_arch = "wasm32"))]
use std::time::{SystemTime, UNIX_EPOCH};

const KIB: u64 = 1024;
const MIB: u64 = KIB * 1024;
const GIB: u64 = MIB * 1024;

const TINY_STUB_FLOOR: u64 = 5 * MIB;

fn movie_min_size(r: Resolution, in_cinema: bool, older: bool) -> u64 {
    let (cinema, normal, older_floor) = match r {
        Resolution::UHD => (2560 * MIB, 1536 * MIB, 600 * MIB),
        Resolution::P1080 => ((GIB * 6).div_ceil(5), 700 * MIB, 250 * MIB),
        Resolution::P720 => (600 * MIB, 400 * MIB, 120 * MIB),
        Resolution::P480 => (250 * MIB, 150 * MIB, 50 * MIB),
        Resolution::SD => (200 * MIB, 100 * MIB, 25 * MIB),
    };
    if older { older_floor } else if in_cinema { cinema } else { normal }
}

fn episode_min_size(r: Resolution, in_cinema: bool, older: bool) -> u64 {
    let (cinema, normal, older_floor) = match r {
        Resolution::UHD => (1024 * MIB, 600 * MIB, 200 * MIB),
        Resolution::P1080 => (400 * MIB, 250 * MIB, 100 * MIB),
        Resolution::P720 => (200 * MIB, 120 * MIB, 40 * MIB),
        Resolution::P480 => (80 * MIB, 50 * MIB, 12 * MIB),
        Resolution::SD => (50 * MIB, 30 * MIB, 8 * MIB),
    };
    if older { older_floor } else if in_cinema { cinema } else { normal }
}

fn anime_episode_min_size(r: Resolution, in_cinema: bool, older: bool) -> u64 {
    let (cinema, normal, older_floor) = match r {
        Resolution::UHD => (600 * MIB, 400 * MIB, 150 * MIB),
        Resolution::P1080 => (220 * MIB, 150 * MIB, 50 * MIB),
        Resolution::P720 => (100 * MIB, 60 * MIB, 20 * MIB),
        Resolution::P480 => (40 * MIB, 28 * MIB, 8 * MIB),
        Resolution::SD => (25 * MIB, 18 * MIB, 5 * MIB),
    };
    if older { older_floor } else if in_cinema { cinema } else { normal }
}

fn movie_max_size(r: Resolution) -> u64 {
    match r {
        Resolution::UHD => 85 * GIB,
        Resolution::P1080 => 40 * GIB,
        Resolution::P720 => 15 * GIB,
        Resolution::P480 => 8 * GIB,
        Resolution::SD => 5 * GIB,
    }
}

fn episode_max_size(r: Resolution) -> u64 {
    match r {
        Resolution::UHD => 25 * GIB,
        Resolution::P1080 => 12 * GIB,
        Resolution::P720 => 6 * GIB,
        Resolution::P480 => 3 * GIB,
        Resolution::SD => 2 * GIB,
    }
}

fn resolution_label(r: Resolution) -> &'static str {
    match r {
        Resolution::UHD => "4K",
        Resolution::P1080 => "1080p",
        Resolution::P720 => "720p",
        Resolution::P480 => "480p",
        Resolution::SD => "SD",
    }
}

const FILENAME_BLACKLIST: &[&str] = &[
    ".exe", ".zip", ".rar", ".lnk", ".scr", ".bat", ".iso", ".img",
];

static SHORT_FORMAT_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i-u)\b(short|shorts|mini|mini[\s.\-_]?episode|ova|special|specials|skit|sketch|chibi|micro|webisode|vignette|interlude)\b",
    )
    .unwrap()
});

static PLACEHOLDER_BANNER_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i)(?:🚫|⚠️?|❗|ℹ️?)\s*(?:no\s+streams?\s+(?:found|available)|streams?\s+filtered|streams?\s+blocked|filtered)",
    )
    .unwrap()
});

static STATUS_LINE_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i-u)\b(?:expires?\s+in|days?\s+left|premium\s+(?:active|expir(?:ed|ing))|api\s+limit|quota\s+used)\b",
    )
    .unwrap()
});

static VIDEO_EXT_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\.(mkv|mp4|m4v|avi|webm|mov|ts)(\?|$)").unwrap());

static TRAILER_RX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i)(?:^|[^a-z0-9])(?:trailer|teaser|tlr|trl|tra(?:iler)?|sneak[\s.\-_]?peek|preview|behind[\s.\-_]?the[\s.\-_]?scenes|featurette|making[\s.\-_]?of|deleted[\s.\-_]?scene|bloopers?|gag[\s.\-_]?reel|extras?|promo)(?:$|[^a-z0-9])",
    )
    .unwrap()
});

static SEQUEL_TAIL_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)(?:\s|^)(\d{1,2}|[ivx]+)\s*$").unwrap());

static YEAR_PAREN_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?-u)\(\d{4}\)").unwrap());

static PART_WORD_RX: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i-u)\b(part|chapter|vol|volume)\b").unwrap());

static WORD_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?-u)[a-z0-9]+").unwrap());

static ANIME_JA_RX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i-u)^(ja|jp|jap|japanese)").unwrap());

static TITLE_STOPWORDS: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    [
        "the", "a", "an", "of", "and", "in", "to", "for", "on", "at", "by", "is", "or", "as",
        "from", "with", "into", "movie", "film",
    ]
    .into_iter()
    .collect()
});

fn roman_to_num(s: &str) -> Option<i32> {
    match s {
        "ii" => Some(2),
        "iii" => Some(3),
        "iv" => Some(4),
        "v" => Some(5),
        "vi" => Some(6),
        "vii" => Some(7),
        "viii" => Some(8),
        "ix" => Some(9),
        "x" => Some(10),
        _ => None,
    }
}

pub struct TrustResult {
    pub keep: Vec<ParsedStream>,
    pub rejected: Vec<Rejection>,
}

struct PreparedTrust {
    strict: bool,
    in_cinema_window: bool,
    older_catalog: bool,
    year_tolerance: i32,
    expected_seq: Option<i32>,
    expected_tokens: Vec<String>,
    expected_set: HashSet<String>,
    allowed_langs: Vec<(String, String)>,
}

pub fn apply_trust(streams: Vec<ParsedStream>, opts: &TrustOptions) -> TrustResult {
    if opts.disabled {
        return TrustResult {
            keep: streams,
            rejected: Vec::new(),
        };
    }
    let now_ms = now_unix_ms();
    let in_cinema_window = is_in_cinema_window_at(opts.release_date.as_deref(), now_ms);
    let older_catalog = is_older_catalog_at(opts.release_date.as_deref(), opts.expected_year, now_ms);
    let cur_year = (civil_from_days(now_ms / 86_400_000).0) as i32;
    let year_tolerance = match opts.expected_year {
        None => 1,
        Some(ey) => {
            let age = cur_year - ey as i32;
            if age >= 30 { 4 } else if age >= 15 { 3 } else if age >= 5 { 2 } else { 1 }
        }
    };
    let expected_seq = opts.expected_title.as_deref().and_then(sequel_marker);
    let expected_tokens = opts
        .expected_title
        .as_deref()
        .map(tokenize)
        .unwrap_or_default();
    let expected_set: HashSet<String> = expected_tokens.iter().cloned().collect();
    let allowed_langs: Vec<(String, String)> = if opts.require_preferred_language {
        effective_preferred_languages(opts)
            .into_iter()
            .map(|p| {
                let low = p.trim().to_ascii_lowercase();
                let code = normalize_lang_code(&p);
                (low, code)
            })
            .collect()
    } else {
        Vec::new()
    };

    let prep = PreparedTrust {
        strict: opts.strict,
        in_cinema_window,
        older_catalog,
        year_tolerance,
        expected_seq,
        expected_tokens,
        expected_set,
        allowed_langs,
    };

    let mut keep: Vec<ParsedStream> = Vec::with_capacity(streams.len());
    let mut rejected: Vec<Rejection> = Vec::new();
    for s in streams {
        match check_one(&s, opts, &prep) {
            Some(reason) => rejected.push(Rejection { stream: s, reason }),
            None => keep.push(s),
        }
    }
    TrustResult { keep, rejected }
}

#[inline]
fn ends_with_ascii_ci(s: &str, suffix: &str) -> bool {
    s.len() >= suffix.len()
        && s.as_bytes()[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix.as_bytes())
}

#[inline]
fn has_uncached_emoji(s: &str) -> bool {
    if s.is_ascii() {
        return false;
    }
    s.chars()
        .any(|c| matches!(c, '⬇' | '⏳' | '⌛' | '⏬' | '🔽' | '📥' | '☁'))
}

#[inline]
fn has_banner_emoji(s: &str) -> bool {
    if s.is_ascii() {
        return false;
    }
    s.chars().any(|c| matches!(c, '🚫' | '⚠' | '❗' | 'ℹ'))
}

fn check_one(
    s: &ParsedStream,
    opts: &TrustOptions,
    prep: &PreparedTrust,
) -> Option<String> {
    let strict = prep.strict;
    let in_cinema_window = prep.in_cinema_window;
    let older_catalog = prep.older_catalog;

    let has_playable = s.stream.url.is_some()
        || s.stream.info_hash.is_some()
        || s.stream.yt_id.is_some()
        || s.stream.external_url.is_some()
        || s.stream.extra.contains_key("nzbUrl");
    if !has_playable {
        return Some("no-playable-source".to_string());
    }

    let raw_title = s.stream.title.as_deref().unwrap_or("");
    let raw_name = s.stream.name.as_deref().unwrap_or("");
    let raw_desc = s.stream.description.as_deref().unwrap_or("");

    if has_banner_emoji(raw_title) || has_banner_emoji(raw_name) || has_banner_emoji(raw_desc) {
        let title_name_desc = format!("{raw_title} {raw_name} {raw_desc}");
        if PLACEHOLDER_BANNER_RX.is_match(&title_name_desc) {
            return Some("addon-placeholder-banner".to_string());
        }
    }

    if s.stream.info_hash.is_none() {
        let bh = s.stream.behavior_hints.as_ref();
        let has_video_size = bh
            .and_then(|b| b.get("videoSize"))
            .and_then(|v| v.as_f64())
            .map(|n| n != 0.0)
            .unwrap_or(false);
        let has_filename = bh
            .and_then(|b| b.get("filename"))
            .and_then(|v| v.as_str())
            .map(|f| !f.is_empty())
            .unwrap_or(false);
        if !has_video_size && !has_filename {
            let url_is_video = s
                .stream
                .url
                .as_deref()
                .map(|u| VIDEO_EXT_RX.is_match(u))
                .unwrap_or(false);
            if !url_is_video
                && (STATUS_LINE_RX.is_match(raw_title)
                    || STATUS_LINE_RX.is_match(raw_name)
                    || STATUS_LINE_RX.is_match(raw_desc))
            {
                return Some("addon-status-card".to_string());
            }
        }
    }

    let filename = behavior_hint_filename(s).unwrap_or("");
    for ext in FILENAME_BLACKLIST {
        if ends_with_ascii_ci(filename, ext) {
            return Some(format!("suspicious-extension:{ext}"));
        }
    }

    if (!filename.is_empty() && TRAILER_RX.is_match(filename))
        || (!raw_title.is_empty() && TRAILER_RX.is_match(raw_title))
        || (!raw_name.is_empty() && TRAILER_RX.is_match(raw_name))
    {
        return Some("trailer-or-extra".to_string());
    }

    if has_uncached_emoji(raw_title) || has_uncached_emoji(raw_name) || has_uncached_emoji(raw_desc) {
        return Some("addon-uncached-emoji".to_string());
    }

    if let Some(sz) = s.size {
        if sz < TINY_STUB_FLOOR {
            return Some("size-stub".to_string());
        }
        if !opts.allow_size_outliers && !s.season_pack {
            let ceiling = if opts.kind.as_deref() == Some("series") {
                episode_max_size(s.resolution)
            } else {
                movie_max_size(s.resolution)
            };
            if sz > ceiling {
                return Some(format!(
                    "size-too-large-{}",
                    resolution_label(s.resolution)
                ));
            }
        }
    }

    let kind_is_movie = opts.kind.as_deref() == Some("movie");
    let kind_is_series = opts.kind.as_deref() == Some("series");

    if kind_is_movie {
        if let Some(sz) = s.size {
            let floor = movie_min_size(s.resolution, in_cinema_window, older_catalog);
            if sz < floor {
                return Some(format!(
                    "movie-stub-too-small-for-{}",
                    resolution_label(s.resolution)
                ));
            }
        }
    }

    if kind_is_movie
        && in_cinema_window
        && !matches!(s.source, Source::CAM | Source::TS | Source::HDTS | Source::TC)
    {
        if let Some(sz) = s.size {
            let size_mb = (sz as f64 / MIB as f64).round() as u64;
            if sz < 250 * MIB {
                return Some(format!("new-release-virus-{size_mb}mb"));
            }
            if sz < 500 * MIB && !is_short_format(s) {
                return Some(format!("new-release-stub-{size_mb}mb"));
            }
        }
    }

    if kind_is_movie && !opts.is_anime
        && (s.season_pack || s.season.is_some() || s.episode.is_some()) {
            return Some("series-result-for-movie".to_string());
        }

    if strict
        && kind_is_movie
        && !opts.is_anime
        && in_cinema_window
        && opts.expected_year.is_some()
        && s.year.is_none()
        && matches!(s.source, Source::Other)
        && matches!(s.resolution, Resolution::SD)
    {
        return Some("cinema-bare-untagged".to_string());
    }

    if strict && kind_is_movie && opts.expected_title.is_some() && !s.parsed_title.is_empty() {
        if !title_matches_prepared(
            prep,
            &s.parsed_title,
            s.year.map(|y| y as i32),
            opts.expected_year.map(|y| y as i32),
        ) {
            return Some("title-mismatch".to_string());
        }
    }

    if strict && kind_is_movie && in_cinema_window {
        if let (Some(sy), Some(ey)) = (s.year, opts.expected_year) {
            if sy != ey {
                return Some(format!("cinema-year-mismatch:{sy}-vs-{ey}"));
            }
        }
    }

    if strict && kind_is_movie {
        if let Some(expected_seq) = prep.expected_seq {
            if expected_seq >= 2 {
                if !haystack_has_sequel_token_parts(filename, raw_title, expected_seq) {
                    return Some("filename-missing-sequel".to_string());
                }
            }
        }
    }

    if strict && kind_is_movie && in_cinema_window {
        if matches!(s.source, Source::BluRay) || s.remux {
            return Some("fresh-cinema-fake-bluray".to_string());
        }
        if matches!(s.resolution, Resolution::UHD)
            && matches!(
                s.source,
                Source::WebDl | Source::WEBRip | Source::BDRip | Source::HDRip
            )
        {
            return Some("fresh-cinema-fake-4k-web".to_string());
        }
        if matches!(s.source, Source::HDTV)
            && matches!(s.resolution, Resolution::UHD | Resolution::P1080)
        {
            return Some("fresh-cinema-fake-hdtv".to_string());
        }
    }

    if kind_is_series {
        if let Some(sz) = s.size {
            if !is_short_format(s) {
                let floor = if opts.is_anime {
                    anime_episode_min_size(s.resolution, in_cinema_window, older_catalog)
                } else {
                    episode_min_size(s.resolution, in_cinema_window, older_catalog)
                };
                if sz < floor {
                    return Some(format!(
                        "episode-stub-too-small-for-{}",
                        resolution_label(s.resolution)
                    ));
                }
            }
        }
    }

    if strict && kind_is_series && !opts.is_anime && opts.expected_title.is_some() {
        if !s.parsed_title.is_empty()
            && !title_matches_prepared(
                prep,
                &s.parsed_title,
                s.year.map(|y| y as i32),
                opts.expected_year.map(|y| y as i32),
            )
        {
            return Some("title-mismatch".to_string());
        }
    }

    let has_file_idx = s.stream.file_idx.is_some();

    if !opts.allow_season_packs
        && !opts.is_anime
        && !has_file_idx
        && s.season_pack
        && opts.expected_episode.is_some()
    {
        return Some("season-pack-no-file-idx".to_string());
    }

    if strict && !opts.is_anime && !has_file_idx && !s.season_pack {
        if let (Some(expected_season), Some(season)) = (opts.expected_season, s.season) {
            if season != expected_season {
                return Some(format!(
                    "season-mismatch:{season}-vs-{expected_season}"
                ));
            }
        }
    }

    if strict && !opts.is_anime && !has_file_idx && !s.season_pack {
        if let (Some(expected_episode), Some(episode)) = (opts.expected_episode, s.episode) {
            if episode != expected_episode {
                return Some(format!(
                    "episode-mismatch:{episode}-vs-{expected_episode}"
                ));
            }
        }
    }

    if s.scam_score >= 5 && !opts.allow_cam && (!older_catalog || s.size.is_none()) {
        return Some(format!("scam-score-{}", s.scam_score));
    }

    if opts.require_preferred_language && !s.audio_languages.is_empty() && !prep.allowed_langs.is_empty() {
        let is_multi = s
            .audio_languages
            .iter()
            .any(|l| l.eq_ignore_ascii_case("multi"));
        if !is_multi {
            let matches_lang = s.audio_languages.iter().any(|l| {
                let l_low = l.trim().to_ascii_lowercase();
                let l_code = normalize_lang_code(l);
                prep.allowed_langs.iter().any(|(p_low, p_code)| {
                    l_low == *p_low
                        || l_low.starts_with(p_low)
                        || (!l_code.is_empty() && l_code == *p_code)
                })
            });
            if !matches_lang {
                return Some("language-mismatch".to_string());
            }
        }
    }

    None
}

fn normalize_lang_code(lang: &str) -> String {
    let lower = lang.trim().to_lowercase();
    match lower.as_str() {
        "en" | "eng" | "english" => "en".to_string(),
        "pt" | "por" | "ptbr" | "pt-br" | "portuguese" | "dublado" => "pt".to_string(),
        "es" | "spa" | "esp" | "spanish" | "lat" | "latino" | "castellano" => "es".to_string(),
        "fr" | "fre" | "fra" | "french" | "vf" | "vff" | "vfq" | "truefrench" => "fr".to_string(),
        "de" | "ger" | "deu" | "german" => "de".to_string(),
        "it" | "ita" | "italian" => "it".to_string(),
        "ja" | "jp" | "jpn" | "jap" | "japanese" => "ja".to_string(),
        "ko" | "kor" | "korean" => "ko".to_string(),
        "zh" | "chi" | "zho" | "chn" | "chinese" | "mandarin" | "cantonese" => "zh".to_string(),
        "ru" | "rus" | "russian" => "ru".to_string(),
        "hi" | "hin" | "hindi" => "hi".to_string(),
        "ar" | "ara" | "arabic" => "ar".to_string(),
        "nl" | "dut" | "nld" | "dutch" => "nl".to_string(),
        "pl" | "pol" | "polish" => "pl".to_string(),
        "tr" | "tur" | "turkish" => "tr".to_string(),
        "sv" | "swe" | "swedish" => "sv".to_string(),
        "no" | "nor" | "norwegian" => "no".to_string(),
        "da" | "dan" | "danish" => "da".to_string(),
        "fi" | "fin" | "finnish" => "fi".to_string(),
        "cs" | "cze" | "ces" | "czech" => "cs".to_string(),
        "hu" | "hun" | "hungarian" => "hu".to_string(),
        "ro" | "rum" | "ron" | "romanian" => "ro".to_string(),
        "he" | "heb" | "hebrew" => "he".to_string(),
        "th" | "tha" | "thai" => "th".to_string(),
        "vi" | "vie" | "vietnamese" => "vi".to_string(),
        "uk" | "ukr" | "ukrainian" => "uk".to_string(),
        _ => lower.chars().take(2).collect(),
    }
}

fn effective_preferred_languages(opts: &TrustOptions) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for lang in &opts.preferred_languages {
        let trimmed = lang.trim();
        if !trimmed.is_empty() {
            out.push(trimmed.to_string());
        }
    }
    for lang in &opts.preferred_audio_langs {
        let trimmed = lang.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !opts.is_anime && ANIME_JA_RX.is_match(trimmed) {
            continue;
        }
        out.push(trimmed.to_string());
    }
    if opts.is_anime && !out.is_empty() {
        out.push("Japanese".to_string());
    }
    out
}

fn behavior_hint_filename(s: &ParsedStream) -> Option<&str> {
    let bh = s.stream.behavior_hints.as_ref()?;
    bh.get("filename")
        .and_then(|v| v.as_str())
        .or_else(|| bh.get("fileName").and_then(|v| v.as_str()))
}

fn is_short_format(s: &ParsedStream) -> bool {
    let filename = behavior_hint_filename(s).unwrap_or("");
    let title = s.stream.title.as_deref().unwrap_or("");
    let name = s.stream.name.as_deref().unwrap_or("");
    (!filename.is_empty() && SHORT_FORMAT_RX.is_match(filename))
        || (!title.is_empty() && SHORT_FORMAT_RX.is_match(title))
        || (!name.is_empty() && SHORT_FORMAT_RX.is_match(name))
}

fn haystack_has_sequel_token_parts(filename: &str, title: &str, expected_seq: i32) -> bool {
    let mut digit_buf = [0u8; 12];
    let digit_s = {
        use std::io::Write;
        let mut cursor = std::io::Cursor::new(&mut digit_buf[..]);
        let _ = write!(cursor, "{expected_seq}");
        let n = cursor.position() as usize;
        std::str::from_utf8(&digit_buf[..n]).unwrap_or("")
    };
    let roman = match expected_seq {
        2 => Some("ii"),
        3 => Some("iii"),
        4 => Some("iv"),
        5 => Some("v"),
        6 => Some("vi"),
        7 => Some("vii"),
        8 => Some("viii"),
        9 => Some("ix"),
        10 => Some("x"),
        _ => None,
    };
    let word = match expected_seq {
        2 => Some("two"),
        3 => Some("three"),
        4 => Some("four"),
        5 => Some("five"),
        6 => Some("six"),
        7 => Some("seven"),
        8 => Some("eight"),
        9 => Some("nine"),
        10 => Some("ten"),
        _ => None,
    };
    let check_str = |s: &str| -> bool {
        let b = s.as_bytes();
        let mut i = 0;
        while i < b.len() {
            if b[i].is_ascii_alphanumeric() {
                let start = i;
                while i < b.len() && b[i].is_ascii_alphanumeric() {
                    i += 1;
                }
                let tok = &s[start..i];
                if tok.eq_ignore_ascii_case(digit_s)
                    || roman.is_some_and(|r| tok.eq_ignore_ascii_case(r))
                    || word.is_some_and(|w| tok.eq_ignore_ascii_case(w))
                {
                    return true;
                }
            } else {
                i += 1;
            }
        }
        false
    };
    check_str(filename) || check_str(title)
}

fn sequel_marker(title: &str) -> Option<i32> {
    let no_year = YEAR_PAREN_RX.replace_all(title, "");
    let no_part = PART_WORD_RX.replace_all(&no_year, "");
    let trimmed = no_part.trim();
    let m = SEQUEL_TAIL_RX.captures(trimmed)?;
    let tok = m.get(1)?.as_str().to_ascii_lowercase();
    if tok.chars().all(|c| c.is_ascii_digit()) {
        let n: i32 = tok.parse().ok()?;
        if (2..=20).contains(&n) {
            return Some(n);
        }
        return None;
    }
    roman_to_num(&tok)
}

#[cfg(test)]
fn year_tolerance_for(expected_year: Option<i32>) -> i32 {
    let Some(ey) = expected_year else { return 1 };
    let age = current_year() - ey;
    if age >= 30 {
        4
    } else if age >= 15 {
        3
    } else if age >= 5 {
        2
    } else {
        1
    }
}

fn title_matches_prepared(
    prep: &PreparedTrust,
    parsed: &str,
    parsed_year: Option<i32>,
    expected_year: Option<i32>,
) -> bool {
    let expected_seq = prep.expected_seq;
    let parsed_seq = sequel_marker(parsed);
    let year_tolerance = prep.year_tolerance;
    if let (Some(e), Some(p)) = (expected_seq, parsed_seq) {
        if e != p {
            return false;
        }
    }
    if expected_seq.is_some() && parsed_seq.is_none() {
        match (expected_year, parsed_year) {
            (Some(ey), Some(py)) => {
                if (py - ey).abs() > year_tolerance {
                    return false;
                }
            }
            _ => return false,
        }
    }
    if expected_seq.is_none() {
        if let Some(ps) = parsed_seq {
            if ps >= 2 {
                match (expected_year, parsed_year) {
                    (Some(ey), Some(py)) => {
                        if (py - ey).abs() > year_tolerance {
                            return false;
                        }
                    }
                    _ => return false,
                }
            }
        }
    }

    if prep.expected_tokens.is_empty() {
        return true;
    }
    let parsed_tokens = tokenize(parsed);
    if parsed_tokens.is_empty() {
        return true;
    }
    let parsed_set: HashSet<&str> = parsed_tokens.iter().map(|s| s.as_str()).collect();
    let expected_set_ref: HashSet<&str> = prep.expected_set.iter().map(|s| s.as_str()).collect();
    let overlap = count_overlap(&prep.expected_tokens, &parsed_set);
    let reverse_overlap = count_overlap(&parsed_tokens, &expected_set_ref);
    let expected_ratio = overlap as f64 / prep.expected_tokens.len() as f64;
    let parsed_ratio = reverse_overlap as f64 / parsed_tokens.len() as f64;
    if prep.expected_tokens.len() <= 2 && parsed_tokens.len().saturating_sub(overlap) > 2 {
        return false;
    }
    expected_ratio >= 0.5 || parsed_ratio >= 0.5 || overlap >= 2
}

#[cfg(test)]
fn title_matches(
    expected: &str,
    parsed: &str,
    parsed_year: Option<i32>,
    expected_year: Option<i32>,
) -> bool {
    let expected_seq = sequel_marker(expected);
    let parsed_seq = sequel_marker(parsed);
    let year_tolerance = year_tolerance_for(expected_year);
    if let (Some(e), Some(p)) = (expected_seq, parsed_seq) {
        if e != p {
            return false;
        }
    }
    if expected_seq.is_some() && parsed_seq.is_none() {
        match (expected_year, parsed_year) {
            (Some(ey), Some(py)) => {
                if (py - ey).abs() > year_tolerance {
                    return false;
                }
            }
            _ => return false,
        }
    }
    if expected_seq.is_none() {
        if let Some(ps) = parsed_seq {
            if ps >= 2 {
                match (expected_year, parsed_year) {
                    (Some(ey), Some(py)) => {
                        if (py - ey).abs() > year_tolerance {
                            return false;
                        }
                    }
                    _ => return false,
                }
            }
        }
    }

    let expected_tokens = tokenize(expected);
    let parsed_tokens = tokenize(parsed);
    if expected_tokens.is_empty() || parsed_tokens.is_empty() {
        return true;
    }
    let expected_set: HashSet<&str> = expected_tokens.iter().map(|s| s.as_str()).collect();
    let parsed_set: HashSet<&str> = parsed_tokens.iter().map(|s| s.as_str()).collect();
    let overlap = count_overlap(&expected_tokens, &parsed_set);
    let reverse_overlap = count_overlap(&parsed_tokens, &expected_set);
    let expected_ratio = overlap as f64 / expected_tokens.len() as f64;
    let parsed_ratio = reverse_overlap as f64 / parsed_tokens.len() as f64;
    if expected_tokens.len() <= 2 && parsed_tokens.len().saturating_sub(overlap) > 2 {
        return false;
    }
    expected_ratio >= 0.5 || parsed_ratio >= 0.5 || overlap >= 2
}

fn count_overlap(words: &[String], lookup: &HashSet<&str>) -> usize {
    let mut hits = 0usize;
    for w in words {
        if lookup.contains(w.as_str()) {
            hits += 1;
            continue;
        }
        for l in lookup.iter() {
            if w.len() >= 4
                && l.len() >= 4
                && (w.starts_with(l) || l.starts_with(w.as_str()))
            {
                hits += 1;
                break;
            }
        }
    }
    hits
}

fn tokenize(text: &str) -> Vec<String> {
    if text.is_ascii() {
        let mut out = Vec::new();
        let b = text.as_bytes();
        let mut i = 0;
        while i < b.len() {
            if b[i].is_ascii_alphanumeric() {
                let start = i;
                while i < b.len() && b[i].is_ascii_alphanumeric() {
                    i += 1;
                }
                if i - start >= 3 {
                    let w = text[start..i].to_ascii_lowercase();
                    if !TITLE_STOPWORDS.contains(w.as_str()) {
                        out.push(w);
                    }
                }
            } else {
                i += 1;
            }
        }
        return out;
    }
    use unicode_normalization::UnicodeNormalization;
    let stripped: String = text
        .to_lowercase()
        .nfkd()
        .filter(|c| {
            let cp = *c as u32;
            !(0x0300..=0x036F).contains(&cp)
        })
        .collect();
    WORD_RX
        .find_iter(&stripped)
        .map(|m| m.as_str().to_string())
        .filter(|w| w.len() >= 3 && !TITLE_STOPWORDS.contains(w.as_str()))
        .collect()
}

fn parse_iso_date_to_unix_ms(s: &str) -> Option<i64> {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return None;
    }
    let date_part = trimmed.split(['T', ' ']).next()?;
    let mut parts = date_part.split('-');
    let y: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    let d: i64 = parts.next()?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some(days_from_civil(y, m, d) * 86_400_000)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let yy = if m <= 2 { y - 1 } else { y };
    let era = if yy >= 0 { yy } else { yy - 399 } / 400;
    let yoe = yy - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(target_arch = "wasm32")]
fn now_unix_ms() -> i64 {
    js_sys::Date::now() as i64
}

#[cfg(not(target_arch = "wasm32"))]
fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
fn current_year() -> i32 {
    let ms = now_unix_ms();
    let days = ms / 86_400_000;
    civil_from_days(days).0 as i32
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let yr = if m <= 2 { y + 1 } else { y };
    (yr, m, d)
}

fn is_in_cinema_window_at(release_date: Option<&str>, now_ms: i64) -> bool {
    let Some(s) = release_date else { return false };
    let Some(ts) = parse_iso_date_to_unix_ms(s) else {
        return false;
    };
    let days = (now_ms - ts) as f64 / 86_400_000.0;
    days > -90.0 && days < 60.0
}

fn is_older_catalog_at(release_date: Option<&str>, expected_year: Option<u16>, now_ms: i64) -> bool {
    if let Some(s) = release_date {
        if let Some(ts) = parse_iso_date_to_unix_ms(s) {
            let days = (now_ms - ts) as f64 / 86_400_000.0;
            return days > 365.0 * 2.0;
        }
    }
    if let Some(ey) = expected_year {
        let cur_year = (civil_from_days(now_ms / 86_400_000).0) as i32;
        return cur_year - (ey as i32) > 2;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn base_stream() -> ParsedStream {
        ParsedStream {
            stream: Stream {
                addon_id: "addon".into(),
                addon_name: "Addon".into(),
                info_hash: Some("a".repeat(40)),
                ..Default::default()
            },
            parsed_title: "Sample Movie".into(),
            episode_title: None,
            resolution: Resolution::P1080,
            hdr_format: None,
            codec: Codec::Hevc,
            source: Source::WebDl,
            audio: AudioInfo::default(),
            audio_languages: Vec::new(),
            size: Some(2 * GIB),
            seeders: Some(50),
            cached: Default::default(),
            in_library: Default::default(),
            container: Some(Container::Mkv),
            release_group: None,
            release_group_normalized: None,
            remux: false,
            edition: None,
            year: Some(2020),
            year_range: None,
            season: None,
            episode: None,
            season_pack: false,
            disc_index: None,
            repack_iteration: 0,
            proper: false,
            hardcoded: false,
            anime_hash: None,
            scam_score: 0,
        }
    }

    fn opts_strict() -> TrustOptions {
        TrustOptions {
            strict: true,
            ..Default::default()
        }
    }

    #[test]
    fn keeps_clean_stream() {
        let s = base_stream();
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.keep.len(), 1);
        assert!(result.rejected.is_empty());
    }

    #[test]
    fn rejects_suspicious_extension() {
        let mut s = base_stream();
        s.stream.behavior_hints = Some(json!({ "filename": "Setup.exe" }));
        let result = apply_trust(vec![s], &opts_strict());
        assert!(result.keep.is_empty());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "suspicious-extension:.exe");
    }

    #[test]
    fn allows_season_pack_when_flag_set() {
        let mut s = base_stream();
        s.season_pack = true;
        s.season = Some(1);
        s.episode = None;
        let mut opts = opts_strict();
        opts.allow_season_packs = true;
        opts.expected_season = Some(1);
        opts.expected_episode = Some(3);
        let result = apply_trust(vec![s], &opts);
        assert_eq!(result.keep.len(), 1);
        assert!(result.rejected.is_empty());
    }

    #[test]
    fn rejects_trailer_below_ceiling() {
        let mut s = base_stream();
        s.stream.behavior_hints = Some(json!({ "filename": "movie.trailer.mkv" }));
        s.size = Some(50 * MIB);
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "trailer-or-extra");
    }

    #[test]
    fn rejects_no_playable_source() {
        let mut s = base_stream();
        s.stream.info_hash = None;
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "no-playable-source");
    }

    #[test]
    fn keeps_nzb_only_stream() {
        let mut s = base_stream();
        s.stream.info_hash = None;
        s.stream
            .extra
            .insert("nzbUrl".into(), serde_json::Value::String("https://x/nzb".into()));
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 0);
    }

    #[test]
    fn rejects_size_stub() {
        let mut s = base_stream();
        s.size = Some(MIB);
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "size-stub");
    }

    #[test]
    fn rejects_scam_score() {
        let mut s = base_stream();
        s.scam_score = 7;
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "scam-score-7");
    }

    #[test]
    fn disabled_short_circuits() {
        let s = base_stream();
        let mut opts = opts_strict();
        opts.disabled = true;
        opts.expected_year = Some(1900);
        let mut bad = base_stream();
        bad.size = Some(500 * GIB);
        let result = apply_trust(vec![s, bad], &opts);
        assert_eq!(result.keep.len(), 2);
        assert!(result.rejected.is_empty());
    }

    #[test]
    fn rejects_series_result_for_movie() {
        let mut s = base_stream();
        s.parsed_title = "Obsession".into();
        s.season = Some(1);
        s.episode = Some(1);
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        let result = apply_trust(vec![s], &opts);
        assert!(result.keep.is_empty());
        assert_eq!(result.rejected[0].reason, "series-result-for-movie");
    }

    #[test]
    fn rejects_season_pack_for_movie() {
        let mut s = base_stream();
        s.parsed_title = "Obsession".into();
        s.season_pack = true;
        s.season = Some(1);
        s.episode = None;
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        let result = apply_trust(vec![s], &opts);
        assert!(result.keep.is_empty());
        assert_eq!(result.rejected[0].reason, "series-result-for-movie");
    }

    #[test]
    fn rejects_cinema_bare_untagged() {
        let days = now_unix_ms() / 86_400_000 - 7;
        let (y, m, d) = civil_from_days(days);
        let mut s = base_stream();
        s.parsed_title = "Obsession".into();
        s.year = None;
        s.source = Source::Other;
        s.resolution = Resolution::SD;
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        opts.expected_year = Some(2025);
        opts.release_date = Some(format!("{y:04}-{m:02}-{d:02}"));
        let result = apply_trust(vec![s], &opts);
        assert!(result.keep.is_empty());
        assert_eq!(result.rejected[0].reason, "cinema-bare-untagged");
    }

    #[test]
    fn keeps_real_movie_in_cinema_window() {
        let days = now_unix_ms() / 86_400_000 - 7;
        let (y, m, d) = civil_from_days(days);
        let mut s = base_stream();
        s.parsed_title = "Obsession".into();
        s.year = Some(2025);
        s.source = Source::WebDl;
        s.resolution = Resolution::P1080;
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        opts.expected_year = Some(2025);
        opts.release_date = Some(format!("{y:04}-{m:02}-{d:02}"));
        let result = apply_trust(vec![s], &opts);
        assert_eq!(result.keep.len(), 1);
    }

    #[test]
    fn season_pack_with_file_idx_skips_episode_check() {
        let mut s = base_stream();
        s.stream.file_idx = Some(2);
        s.episode = Some(7);
        let mut opts = opts_strict();
        opts.expected_episode = Some(3);
        let result = apply_trust(vec![s], &opts);
        assert_eq!(result.keep.len(), 1);
    }

    #[test]
    fn rejects_placeholder_banner() {
        let mut s = base_stream();
        s.stream.description = Some("🚫 No streams found".into());
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "addon-placeholder-banner");
    }

    #[test]
    fn rejects_status_card() {
        let mut s = base_stream();
        s.stream.info_hash = None;
        s.stream.url = Some("https://example.com/account".into());
        s.stream.description = Some("Premium expires in 3 days".into());
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "addon-status-card");
    }

    #[test]
    fn rejects_uncached_emoji() {
        let mut s = base_stream();
        s.stream.name = Some("⏳ Cloud only".into());
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "addon-uncached-emoji");
    }

    #[test]
    fn rejects_underscore_delimited_trailer() {
        let mut s = base_stream();
        s.stream.behavior_hints = Some(json!({ "filename": "Movie_2025_trailer_1080p.mkv" }));
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "trailer-or-extra");
    }

    #[test]
    fn rejects_cinema_year_mismatch() {
        let days = now_unix_ms() / 86_400_000 - 7;
        let (y, m, d) = civil_from_days(days);
        let mut s = base_stream();
        s.parsed_title = "The Strangers".into();
        s.year = Some(2008);
        s.resolution = Resolution::P720;
        s.source = Source::WebDl;
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        opts.expected_year = Some(2025);
        opts.release_date = Some(format!("{y:04}-{m:02}-{d:02}"));
        let result = apply_trust(vec![s], &opts);
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "cinema-year-mismatch:2008-vs-2025");
    }

    #[test]
    fn rejects_fresh_cinema_fake_hdtv() {
        let days = now_unix_ms() / 86_400_000 - 7;
        let (y, m, d) = civil_from_days(days);
        let mut s = base_stream();
        s.parsed_title = "New Movie".into();
        s.year = Some(2025);
        s.source = Source::HDTV;
        s.resolution = Resolution::P1080;
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        opts.expected_year = Some(2025);
        opts.release_date = Some(format!("{y:04}-{m:02}-{d:02}"));
        let result = apply_trust(vec![s], &opts);
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "fresh-cinema-fake-hdtv");
    }

    #[test]
    fn anime_keeps_small_episode_non_anime_rejects() {
        let mut s = base_stream();
        s.resolution = Resolution::P1080;
        s.size = Some(180 * MIB);
        let mut opts = opts_strict();
        opts.kind = Some("series".into());
        let non_anime = apply_trust(vec![s.clone()], &opts);
        assert_eq!(non_anime.rejected.len(), 1);
        assert_eq!(
            non_anime.rejected[0].reason,
            "episode-stub-too-small-for-1080p"
        );
        opts.is_anime = true;
        let anime = apply_trust(vec![s], &opts);
        assert_eq!(anime.keep.len(), 1);
    }

    #[test]
    fn short_format_exempts_small_episode() {
        let mut s = base_stream();
        s.stream.behavior_hints = Some(json!({ "filename": "Show.OVA.1080p.mkv" }));
        s.resolution = Resolution::P1080;
        s.size = Some(80 * MIB);
        let mut opts = opts_strict();
        opts.kind = Some("series".into());
        let result = apply_trust(vec![s], &opts);
        assert_eq!(result.keep.len(), 1);
    }

    #[test]
    fn title_short_guard_rejects_keyword_in_long_title() {
        let mut s = base_stream();
        s.parsed_title = "DBM Obsession Viva Las Vegas".into();
        s.year = Some(2025);
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        opts.expected_title = Some("Obsession".into());
        opts.expected_year = Some(2025);
        let result = apply_trust(vec![s], &opts);
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "title-mismatch");
    }

    #[test]
    fn title_year_tolerance_scales_with_age() {
        assert!(title_matches("Rocky", "Rocky II", Some(1979), Some(1976)));
    }

    #[test]
    fn tokenize_decomposes_precomposed_accents() {
        assert_eq!(tokenize("Amélie"), vec!["amelie".to_string()]);
        assert_eq!(tokenize("Pokémon"), vec!["pokemon".to_string()]);
    }

    #[test]
    fn status_card_camelcase_filename_not_exempted() {
        let mut s = base_stream();
        s.stream.info_hash = None;
        s.stream.url = Some("https://example.com/acct".into());
        s.stream.description = Some("Premium expires in 3 days".into());
        s.stream.behavior_hints = Some(json!({ "fileName": "card.mkv" }));
        let result = apply_trust(vec![s], &opts_strict());
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].reason, "addon-status-card");
    }

    #[test]
    fn rejects_season_pack_when_flag_false_for_episode_request() {
        let mut s = base_stream();
        s.season_pack = true;
        s.season = Some(1);
        s.episode = None;
        let mut opts = opts_strict();
        opts.kind = Some("series".into());
        opts.allow_season_packs = false;
        opts.expected_season = Some(1);
        opts.expected_episode = Some(3);
        let result = apply_trust(vec![s], &opts);
        assert!(result.keep.is_empty());
        assert_eq!(result.rejected[0].reason, "season-pack-no-file-idx");
    }

    #[test]
    fn size_outlier_respects_allow_size_outliers_flag() {
        let mut s = base_stream();
        s.resolution = Resolution::P1080;
        s.size = Some(60 * GIB);
        let mut opts = opts_strict();
        opts.kind = Some("movie".into());
        opts.allow_size_outliers = false;
        let rejected = apply_trust(vec![s.clone()], &opts);
        assert_eq!(rejected.rejected.len(), 1);
        assert_eq!(rejected.rejected[0].reason, "size-too-large-1080p");

        opts.allow_size_outliers = true;
        let kept = apply_trust(vec![s], &opts);
        assert_eq!(kept.keep.len(), 1);
    }

    #[test]
    fn require_preferred_language_filters_non_matching_and_handles_anime_ja() {
        let mut fr = base_stream();
        fr.audio_languages = vec!["French".into()];
        let mut ja = base_stream();
        ja.audio_languages = vec!["Japanese".into()];
        let mut multi = base_stream();
        multi.audio_languages = vec!["Multi".into()];
        let mut untagged = base_stream();
        untagged.audio_languages = vec![];

        let mut opts = opts_strict();
        opts.preferred_languages = vec!["English".into()];
        opts.preferred_audio_langs = vec!["English".into(), "Japanese".into()];
        opts.require_preferred_language = true;
        opts.is_anime = false;

        let res = apply_trust(
            vec![fr.clone(), ja.clone(), multi.clone(), untagged.clone()],
            &opts,
        );
        assert_eq!(res.keep.len(), 2); // multi + untagged
        assert_eq!(res.rejected.len(), 2);
        assert!(res.rejected.iter().all(|r| r.reason == "language-mismatch"));

        opts.is_anime = true;
        let anime_res = apply_trust(vec![fr, ja, multi, untagged], &opts);
        assert_eq!(anime_res.keep.len(), 3); // ja + multi + untagged
        assert_eq!(anime_res.rejected.len(), 1);
    }
}
