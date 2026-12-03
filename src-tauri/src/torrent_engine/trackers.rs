use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, SystemTime};

pub const ALL: &[&str] = &[
    "https://tracker.zhuqiy.com:443/announce",
    "https://tracker.nekomi.cn:443/announce",
    "https://tracker.gcrenwp.top:443/announce",
    "https://tracker.7471.top:443/announce",
    "https://tracker.leechshield.link:443/announce",
    "https://tracker.pmman.tech:443/announce",
    "https://tr.zukizuki.org:443/announce",
    "https://tr.nyacat.pw:443/announce",
    "https://torrents.tmtime.dev:443/announce",
    "https://t.213891.xyz:443/announce",
    "https://tracker.yemekyedim.com:443/announce",
    "https://tracker.anibt.net:443/announce",
    "https://tracker.manager.v6.navy:443/announce",
    "http://tracker.opentrackr.org:1337/announce",
    "http://bt1.archive.org:6969/announce",
    "http://tracker.mywaifu.best:6969/announce",
    "http://tracker.renfei.net:8080/announce",
    "http://tracker.dhitechnical.com:6969/announce",
    "http://tracker.waaa.moe:6969/announce",
    "http://tracker.tritan.gg:8080/announce",
    "http://tracker.dler.org:6969/announce",
    "http://tracker.qu.ax:6969/announce",
    "http://tracker.bittor.pw:1337/announce",
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://tracker.dler.org:6969/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://tracker-udp.gbitt.info:80/announce",
    "udp://tracker.bittor.pw:1337/announce",
    "udp://bt1.archive.org:6969/announce",
    "udp://exodus.desync.com:6969/announce",
];

const TRACKERS_BEST_URL: &str =
    "https://raw.githubusercontent.com/ngosang/trackerslist/master/trackers_best.txt";
const TRACKERS_CACHE_FILE: &str = "trackers_best.txt";
const TRACKERS_REFRESH_SECS: u64 = 24 * 60 * 60;
const TRACKERS_MAX_EXTRA: usize = 50;

static EXTRA_TRACKERS: OnceLock<RwLock<Vec<String>>> = OnceLock::new();

fn extra_store() -> &'static RwLock<Vec<String>> {
    EXTRA_TRACKERS.get_or_init(|| RwLock::new(Vec::new()))
}

fn normalize_tracker(raw: &str) -> String {
    url::Url::parse(raw)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| raw.to_string())
}

fn parse_tracker_list(raw: &str) -> Vec<String> {
    let mut seen: HashSet<String> = ALL.iter().map(|s| normalize_tracker(s)).collect();
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Ok(parsed) = url::Url::parse(trimmed) else {
            continue;
        };
        if !matches!(parsed.scheme(), "http" | "https" | "udp") {
            continue;
        }
        let normalized = parsed.to_string();
        if seen.insert(normalized.clone()) {
            out.push(normalized);
            if out.len() >= TRACKERS_MAX_EXTRA {
                break;
            }
        }
    }
    out
}

pub fn load_cached(dir: &Path) {
    let path = dir.join(TRACKERS_CACHE_FILE);
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    let parsed = parse_tracker_list(&raw);
    if !parsed.is_empty() {
        if let Ok(mut guard) = extra_store().write() {
            *guard = parsed;
        }
    }
}

pub fn spawn_refresh(dir: PathBuf) {
    let cache_path = dir.join(TRACKERS_CACHE_FILE);
    let is_fresh = std::fs::metadata(&cache_path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|mtime| SystemTime::now().duration_since(mtime).ok())
        .is_some_and(|age| age < Duration::from_secs(TRACKERS_REFRESH_SECS));
    if is_fresh {
        return;
    }
    tokio::spawn(async move {
        let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
        else {
            return;
        };
        let Ok(resp) = client.get(TRACKERS_BEST_URL).send().await else {
            return;
        };
        if !resp.status().is_success() {
            return;
        }
        let Ok(body) = resp.text().await else {
            return;
        };
        let parsed = parse_tracker_list(&body);
        if parsed.is_empty() {
            return;
        }
        let _ = tokio::fs::write(&cache_path, parsed.join("\n")).await;
        if let Ok(mut guard) = extra_store().write() {
            *guard = parsed;
        }
    });
}

fn current_extra() -> Vec<String> {
    extra_store()
        .read()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

pub fn as_url_set() -> HashSet<url::Url> {
    let mut set: HashSet<url::Url> = ALL.iter().filter_map(|t| url::Url::parse(t).ok()).collect();
    for extra in current_extra() {
        if let Ok(u) = url::Url::parse(&extra) {
            set.insert(u);
        }
    }
    set
}

pub fn merge_into(mut trackers: Vec<String>) -> Vec<String> {
    let mut seen: HashSet<String> = trackers.iter().map(|t| normalize_tracker(t)).collect();
    for t in ALL.iter().map(|s| (*s).to_string()).chain(current_extra()) {
        if seen.insert(normalize_tracker(&t)) {
            trackers.push(t);
        }
    }
    trackers
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_and_deduplicates_tracker_lists() {
        let raw = "\
            # comment\n\
            \n\
            https://tracker.zhuqiy.com:443/announce\n\
            udp://tracker.example.org:6969/announce\n\
            udp://tracker.example.org:6969/announce\n\
            ftp://invalid.example.org/announce\n\
            not a url\n\
            https://fast.tracker.invalid/announce\n";
        let parsed = parse_tracker_list(raw);
        assert_eq!(
            parsed,
            vec![
                "udp://tracker.example.org:6969/announce".to_string(),
                "https://fast.tracker.invalid/announce".to_string(),
            ]
        );

        let merged = merge_into(vec!["https://fast.tracker.invalid/announce".to_string()]);
        let count = merged
            .iter()
            .filter(|t| t.as_str() == "https://fast.tracker.invalid/announce")
            .count();
        assert_eq!(count, 1);
    }
}
