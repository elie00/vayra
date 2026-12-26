mod cache_index;
mod cache_sweep;
mod dht_boot;
pub(crate) mod firewall;
mod nat_pmp;
mod netcheck;
mod peer_log;
mod persistence;
mod prefetch;
pub mod port_status;
mod selftest;
mod stream_route;
mod trackers;

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use futures_util::StreamExt;
use librqbit::api::TorrentIdOrHash;
use librqbit::dht::{Dht, DhtPersistenceConfig};
use librqbit::{
    AddTorrent, AddTorrentOptions, ConnectionOptions, DhtSessionConfig, ListenerOptions, PeerConnectionOptions, Session,
    SessionOptions, SessionPersistenceConfig,
};
use serde::Serialize;
use tauri::AppHandle;
use tokio::net::TcpListener;
use tokio::time::timeout;

struct EngineState {
    session: Option<Arc<Session>>,
    dir: Option<PathBuf>,
    side_dht: Option<Dht>,
    port: Option<u16>,
    dht_tier: u8,
    ready: bool,
    last_error: Option<String>,
    server: Option<tokio::task::JoinHandle<()>>,
    sweeper: Option<tokio::task::JoinHandle<()>>,
    peer_log: Option<tokio::task::JoinHandle<()>>,
    nat_pmp: Option<tokio::task::JoinHandle<()>>,
    lan_server: Option<tokio::task::JoinHandle<()>>,
    lan_port: Option<u16>,
    lan_error: Option<String>,
    restored: Restored,
}

/// The torrents librqbit restored at start that nothing has asked for since. A
/// player closed with the app, or a crash, leaves its torrent in librqbit's list,
/// and it then downloads at every launch for ever.
#[derive(Default)]
struct Restored(HashSet<String>);

impl Restored {
    fn new(hashes: impl IntoIterator<Item = String>) -> Self {
        Self(hashes.into_iter().map(|h| h.to_ascii_lowercase()).collect())
    }

    /// A player, a save or a stream wants this torrent now.
    fn claim(&mut self, hash: &str) {
        self.0.remove(&hash.to_ascii_lowercase());
    }

    /// The restored torrents neither claimed nor kept, once: later calls find none.
    fn unused(&mut self, keep: &[String]) -> Vec<String> {
        let keep: HashSet<String> = keep.iter().map(|h| h.to_ascii_lowercase()).collect();
        let mut unused: Vec<String> = std::mem::take(&mut self.0).into_iter().filter(|h| !keep.contains(h)).collect();
        unused.sort();
        unused
    }
}

pub(crate) fn claim_torrent(hash: &str) {
    lock_engine().restored.claim(hash);
}

fn lock_engine() -> std::sync::MutexGuard<'static, EngineState> {
    engine().lock().unwrap_or_else(|e| e.into_inner())
}

fn lock_saved_files() -> std::sync::MutexGuard<'static, HashMap<String, HashSet<usize>>> {
    saved_files().lock().unwrap_or_else(|e| e.into_inner())
}

fn engine() -> &'static Mutex<EngineState> {
    static S: OnceLock<Mutex<EngineState>> = OnceLock::new();
    S.get_or_init(|| {
        Mutex::new(EngineState {
            session: None,
            dir: None,
            side_dht: None,
            port: None,
            dht_tier: 0,
            ready: false,
            last_error: None,
            server: None,
            sweeper: None,
            peer_log: None,
            nat_pmp: None,
            lan_server: None,
            lan_port: None,
            lan_error: None,
            restored: Restored::default(),
        })
    })
}

pub const LAN_SERVER_PORT: u16 = 11470;

/// Files a save is holding open on a torrent, keyed by info hash. Streaming narrows a
/// torrent down to the one file being watched, so without this, playing an episode out
/// of a season pack would deselect every other episode still being saved from it, and
/// those downloads would stall with no error to show for it.
fn saved_files() -> &'static Mutex<HashMap<String, HashSet<usize>>> {
    static S: OnceLock<Mutex<HashMap<String, HashSet<usize>>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

fn hash_key(info_hash: &str) -> String {
    info_hash.trim().to_ascii_lowercase()
}

fn remember_saved(info_hash: &str, idxs: &[usize]) {
    let mut map = lock_saved_files();
    map.entry(hash_key(info_hash)).or_default().extend(idxs.iter().copied());
}

fn forget_saved(info_hash: &str, idxs: &[usize]) {
    let mut map = lock_saved_files();
    let key = hash_key(info_hash);
    let Some(set) = map.get_mut(&key) else { return };
    for idx in idxs {
        set.remove(idx);
    }
    if set.is_empty() {
        map.remove(&key);
    }
}

/// What the torrent should be downloading: whatever a save is holding, plus the file
/// being streamed right now.
fn wanted_files(info_hash: &str, stream_idx: Option<usize>) -> HashSet<usize> {
    let mut wanted = lock_saved_files()
        .get(&hash_key(info_hash))
        .cloned()
        .unwrap_or_default();
    if let Some(idx) = stream_idx {
        wanted.insert(idx);
    }
    wanted
}

const CACHE_SWEEP_INTERVAL_SECS: u64 = 30;

fn spawn_cache_sweeper(app: AppHandle) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(CACHE_SWEEP_INTERVAL_SECS)).await;
            let cfg = read_config(&app);
            let Ok(dir) = engine_dir(&app, &cfg) else { continue };
            let retention = cfg.retention_hours.unwrap_or(24);
            let max_gb = cfg.max_gb.unwrap_or(0);
            let _ = tokio::task::spawn_blocking(move || {
                // Record what finished before the sweep can take it, then forget what it took.
                let complete = current_session().map(|s| complete_files(&s)).unwrap_or_default();
                cache_index::update(&dir, complete);
                cache_sweep::run(&dir, retention, max_gb);
                cache_index::update(&dir, Vec::new());
            })
            .await;
        }
    })
}

fn current_session() -> Option<Arc<Session>> {
    lock_engine().session.clone()
}

fn current_dir() -> Option<PathBuf> {
    lock_engine().dir.clone()
}

/// The files of a torrent that are complete on disk, as the cache index records them.
fn complete_files_of(handle: &librqbit::ManagedTorrent) -> Vec<cache_index::CachedFile> {
    let progress = handle.stats().file_progress;
    let info_hash = handle.info_hash().as_string();
    handle
        .with_metadata(|m| {
            // librqbit saves a multi-file torrent in a folder named after it.
            let folder = match (m.file_infos.len() > 1, m.info.name()) {
                (false, _) => PathBuf::new(),
                (true, Some(name)) if !name.is_empty() => PathBuf::from(name.as_ref()),
                (true, _) => return Vec::new(),
            };
            m.file_infos
                .iter()
                .enumerate()
                .filter(|(i, fi)| !fi.attrs.padding && fi.len > 0 && progress.get(*i) == Some(&fi.len))
                .map(|(i, fi)| cache_index::CachedFile {
                    info_hash: info_hash.clone(),
                    file_idx: i,
                    path: folder.join(&fi.relative_filename),
                    len: fi.len,
                    inode: 0,
                })
                .collect()
        })
        .unwrap_or_default()
}

fn complete_files(session: &Session) -> Vec<cache_index::CachedFile> {
    session.with_torrents(|torrents| torrents.flat_map(|(_, h)| complete_files_of(h)).collect())
}

/// Bring the index up to date with the running torrents and return the cache's files.
fn refresh_cache_index() -> Option<(PathBuf, Vec<cache_index::CachedFile>)> {
    let dir = current_dir()?;
    let complete = current_session().map(|s| complete_files(&s)).unwrap_or_default();
    let files = cache_index::update(&dir, complete);
    Some((dir, files))
}

fn cached_file(info_hash: &str, file_idx: usize) -> Option<PathBuf> {
    let (dir, files) = refresh_cache_index()?;
    cache_index::lookup(&dir, &files, info_hash, file_idx)
}

/// The torrent file a local engine stream URL serves.
pub fn parse_stream_url(url: &str) -> Option<(String, usize)> {
    let rest = url
        .strip_prefix("http://127.0.0.1:")
        .or_else(|| url.strip_prefix("http://localhost:"))?;
    let (port, path) = rest.split_once("/stream/")?;
    if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let path = path.split(['?', '#']).next()?;
    let (hash, idx) = path.split_once('/')?;
    if hash.len() != 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((hash.to_ascii_lowercase(), idx.parse().ok()?))
}

pub struct TorrentFileProgress {
    pub received: u64,
    pub total: u64,
    pub finished: bool,
    pub error: Option<String>,
    pub cache_path: Option<PathBuf>,
}

pub fn has_torrent(info_hash: &str) -> bool {
    let Some(session) = current_session() else {
        return false;
    };
    let Ok(id) = TorrentIdOrHash::parse(info_hash) else {
        return false;
    };
    session.get(id).is_some()
}

fn direct_complete_file_path(
    handle: &librqbit::ManagedTorrent,
    file_idx: usize,
    expected_len: u64,
) -> Option<PathBuf> {
    let dir = current_dir()?;
    let rel = handle
        .with_metadata(|m| {
            let folder = match (m.file_infos.len() > 1, m.info.name()) {
                (false, _) => PathBuf::new(),
                (true, Some(name)) if !name.is_empty() => PathBuf::from(name.as_ref()),
                (true, _) => return None,
            };
            m.file_infos.get(file_idx).map(|fi| folder.join(&fi.relative_filename))
        })
        .ok()
        .flatten()?;
    let full = dir.join(rel);
    let meta = std::fs::metadata(&full).ok()?;
    (meta.is_file() && meta.len() == expected_len).then_some(full)
}

/// Ensure a torrent file is selected and actively downloading in parallel
/// (rarest-first) directly in librqbit without sequential `/stream/` throttling.
pub async fn ensure_file_downloading(info_hash: &str, file_idx: usize) -> Result<u64, String> {
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let id = TorrentIdOrHash::parse(info_hash).map_err(|e| e.to_string())?;
    let handle = session.get(id).ok_or_else(|| "no torrent".to_string())?;
    remember_saved(info_hash, &[file_idx]);
    apply_selection(info_hash, wanted_files(info_hash, None)).await?;
    let total = handle
        .with_metadata(|m| m.file_infos.get(file_idx).map(|fi| fi.len))
        .map_err(|e| format!("{e:#}"))?
        .ok_or_else(|| "torrent file index out of bounds".to_string())?;
    Ok(total)
}

pub fn poll_file_progress(info_hash: &str, file_idx: usize) -> Result<TorrentFileProgress, String> {
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let id = TorrentIdOrHash::parse(info_hash).map_err(|e| e.to_string())?;
    let handle = session.get(id).ok_or_else(|| "no torrent".to_string())?;
    let s = handle.stats();
    let error = if let Some(err) = s.error.clone() {
        Some(err)
    } else if matches!(s.state, librqbit::TorrentStatsState::Error) {
        Some("Torrent engine error".to_string())
    } else {
        None
    };
    let total = handle
        .with_metadata(|m| m.file_infos.get(file_idx).map(|fi| fi.len))
        .ok()
        .flatten()
        .unwrap_or(s.total_bytes);
    let received = s.file_progress.get(file_idx).copied().unwrap_or(0).min(total);
    let finished = total > 0 && received >= total;
    let cache_path = if finished {
        cached_file(info_hash, file_idx)
            .or_else(|| direct_complete_file_path(&handle, file_idx, total))
    } else {
        None
    };
    Ok(TorrentFileProgress {
        received,
        total,
        finished,
        error,
        cache_path,
    })
}

/// The complete copy in the cache of the file a local engine stream URL serves, so a
/// save can copy it instead of streaming it all over again.
pub fn cached_file_for_stream_url(url: &str) -> Option<PathBuf> {
    let (info_hash, file_idx) = parse_stream_url(url)?;
    cached_file(&info_hash, file_idx)
}

/// Rewrite a persisted local engine stream URL (`http://127.0.0.1:<old>/stream/<hash>/<idx>`)
/// to the running engine's current ephemeral port so resumed downloads survive app restarts.
pub fn rewrite_stream_url_to_current_port(url: &str) -> Option<String> {
    let port = current_port()?;
    rewrite_stream_url_with_port(url, port)
}

fn rewrite_stream_url_with_port(url: &str, port: u16) -> Option<String> {
    let (info_hash, file_idx) = parse_stream_url(url)?;
    Some(format!("http://127.0.0.1:{port}/stream/{info_hash}/{file_idx}"))
}

fn current_side_dht() -> Option<Dht> {
    lock_engine().side_dht.clone()
}

fn current_port() -> Option<u16> {
    lock_engine().port
}

#[derive(Serialize)]
pub struct EngineStatusDto {
    ready: bool,
    port: Option<u16>,
    active_torrents: usize,
    last_error: Option<String>,
    dht_tier: u8,
    dht_nodes: usize,
}

#[derive(Serialize)]
pub struct EngineFile {
    idx: usize,
    name: String,
    length: u64,
}

#[derive(Serialize)]
pub struct AddResult {
    info_hash: String,
    files: Vec<EngineFile>,
    stream_base: String,
    started_file_idx: Option<usize>,
}

#[derive(Serialize)]
pub struct TorrentEngineStats {
    peers: usize,
    unchoked: usize,
    downloaded: u64,
    #[serde(rename = "downloadSpeed")]
    download_speed: u64,
    #[serde(rename = "streamProgress")]
    stream_progress: u64,
    #[serde(rename = "streamLen")]
    stream_len: u64,
    #[serde(rename = "peerSearchRunning")]
    peer_search_running: bool,
    /// Peers found by trackers, DHT or exchange so far: low when discovery fails.
    #[serde(rename = "peersSeen")]
    peers_seen: u32,
    /// Peers whose connection failed right now. A gauge, not a total: a dead
    /// peer is queued again after its back-off.
    #[serde(rename = "peersDead")]
    peers_dead: u32,
    /// Peers queued or connecting right now: while any is, nothing is lost yet.
    #[serde(rename = "peersTrying")]
    peers_trying: u32,
    finished: bool,
    state: String,
}

fn upload_bps_from_kbps(kbps: Option<u64>) -> Option<std::num::NonZeroU32> {
    let kb = kbps.unwrap_or(0);
    if kb == 0 {
        return None;
    }
    let bps = kb.saturating_mul(1024).min(u32::MAX as u64) as u32;
    std::num::NonZeroU32::new(bps)
}

#[cfg(test)]
async fn new_session(
    dir: &std::path::Path,
    full: bool,
    dht: bool,
    persist_dht: bool,
) -> Result<Arc<Session>, String> {
    new_session_with_limits(dir, full, dht, persist_dht, None).await
}

async fn new_session_with_limits(
    dir: &std::path::Path,
    full: bool,
    dht: bool,
    persist_dht: bool,
    upload_limit_kbps: Option<u64>,
) -> Result<Arc<Session>, String> {
    tokio::time::timeout(
        Duration::from_secs(20),
        Session::new_with_opts(
            dir.to_path_buf(),
            SessionOptions {
                fastresume: true,
                persistence: Some(SessionPersistenceConfig::Json {
                    folder: Some(dir.to_path_buf()),
                }),
                dht: dht.then(|| DhtSessionConfig {
                    persistence: persist_dht.then(|| DhtPersistenceConfig {
                        config_filename: Some(dir.join("dht.json")),
                        dump_interval: None,
                    }),
                    ..Default::default()
                }),
                trackers: trackers::as_url_set(),
                connect: Some(ConnectionOptions { peer_opts: Some(peer_opts()), ..Default::default() }),
                ratelimits: librqbit::limits::LimitsConfig {
                    upload_bps: upload_bps_from_kbps(upload_limit_kbps),
                    download_bps: None,
                },
                // `[::]` takes IPv6 peers as well as IPv4 ones on a dual-stack socket.
                listen: full.then(|| ListenerOptions {
                    listen_addr: (std::net::Ipv6Addr::UNSPECIFIED, free_listen_port()).into(),
                    enable_upnp_port_forwarding: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
        ),
    )
    .await
    .map_err(|_| "torrent session initialization timed out after 20s".to_string())?
    .map_err(|e| format!("{e:#}"))
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
pub struct EngineConfig {
    dir: Option<String>,
    retention_hours: Option<u64>,
    max_gb: Option<u64>,
    #[serde(default)]
    upload_limit_kbps: Option<u64>,
}

fn config_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    crate::profile_dir::cache_dir(app).ok().map(|d| d.join("engine.json"))
}

fn read_config(app: &AppHandle) -> EngineConfig {
    config_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<EngineConfig>(&s).ok())
        .unwrap_or_default()
}

fn engine_dir(app: &AppHandle, cfg: &EngineConfig) -> Result<std::path::PathBuf, String> {
    if let Some(custom) = cfg.dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        return Ok(std::path::PathBuf::from(custom).join("harbor-stream-cache"));
    }
    default_engine_dir(app)
}

fn default_engine_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    crate::profile_dir::cache_dir(app).map(|d| d.join("engine"))
}

/// One engine start at a time. Restoring the previous torrents can take minutes;
/// commands asking for the engine meanwhile used to start a second session, which
/// could not bind the DHT port the first one held and fell back to a cold DHT.
static INIT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Run `start` unless `started` says it has already run, waiting for a start in
/// progress instead of beginning another.
async fn start_once<Fut: std::future::Future<Output = Result<(), String>>>(
    lock: &tokio::sync::Mutex<()>,
    started: impl Fn() -> bool,
    start: impl FnOnce() -> Fut,
) -> Result<(), String> {
    let _one_at_a_time = lock.lock().await;
    if started() {
        return Ok(());
    }
    start().await
}

/// Start the engine if it is not running yet.
async fn start(app: AppHandle) -> Result<(), String> {
    start_once(&INIT, || current_session().is_some(), || init_unlocked(app)).await
}


async fn init_unlocked(app: AppHandle) -> Result<() , String> {
    std::env::set_var("DHT_QUERIES_PER_SECOND", "100");
    let cfg = read_config(&app);
    let dir = engine_dir(&app, &cfg)?;
    let prep_dir = dir.clone();
    let retention = cfg.retention_hours.unwrap_or(24);
    let max_gb = cfg.max_gb.unwrap_or(0);
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        std::fs::create_dir_all(&prep_dir).map_err(|e| e.to_string())?;
        trackers::load_cached(&prep_dir);
        cache_sweep::run(&prep_dir, retention, max_gb);
        for hash in persistence::drop_torrents_without_metadata(&prep_dir) {
            eprintln!(
                "[torrent-engine] not restoring {}: its .torrent file is gone",
                hash.get(..8).unwrap_or(&hash)
            );
        }
        cache_index::update(&prep_dir, Vec::new());
        Ok(())
    })
    .await
    .map_err(|e| format!("engine prep join: {e}"))??;
    trackers::spawn_refresh(dir.clone());
    let upload_limit_kbps = cfg.upload_limit_kbps;
    let session_fut = async {
        match new_session_with_limits(&dir, true, true, true, upload_limit_kbps).await {
            Ok(s) => Ok((s, 1u8)),
            Err(e1) => {
                eprintln!("[torrent-engine] tier1 (inbound + warm dht) unavailable ({e1}); trying no-inbound + warm dht");
                match new_session_with_limits(&dir, false, true, true, upload_limit_kbps).await {
                    Ok(s) => Ok((s, 2u8)),
                    Err(e2) => {
                        eprintln!("[torrent-engine] tier2 unavailable ({e2}); trying cold ephemeral dht");
                        match new_session_with_limits(&dir, false, true, false, upload_limit_kbps).await {
                            Ok(s) => Ok((s, 3u8)),
                            Err(e3) => {
                                eprintln!("[torrent-engine] tier3 (cold dht) unavailable ({e3}); starting without dht");
                                new_session_with_limits(&dir, false, false, false, upload_limit_kbps).await.map(|s| (s, 4u8))
                            }
                        }
                    }
                }
            }
        }
    };
    let (session_res, side_dht) = tokio::join!(session_fut, dht_boot::build());
    let (session, dht_tier) = session_res?;
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
        .await
        .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let router = stream_route::router(session.clone());
    let server = tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, router).await {
            eprintln!("[torrent-engine] server error: {e}");
        }
    });
    let sweeper = spawn_cache_sweeper(app.clone());
    let peer_log = peer_log::spawn(session.clone());
    let nat_pmp = session.announce_port().map(nat_pmp::spawn);
    let mut st = lock_engine();
    if let Some(old) = st.server.take() {
        old.abort();
    }
    if let Some(old) = st.sweeper.take() {
        old.abort();
    }
    if let Some(old) = st.peer_log.take() {
        old.abort();
    }
    if let Some(old) = st.nat_pmp.take() {
        old.abort();
    }
    st.restored = Restored::new(session.with_torrents(|it| it.map(|(_, h)| h.info_hash().as_string()).collect::<Vec<_>>()));
    st.session = Some(session);
    st.dir = Some(dir);
    st.side_dht = side_dht;
    st.port = Some(port);
    st.dht_tier = dht_tier;
    st.ready = true;
    st.last_error = None;
    st.server = Some(server);
    st.sweeper = Some(sweeper);
    st.peer_log = Some(peer_log);
    st.nat_pmp = nat_pmp;
    eprintln!("[torrent-engine] ready on 127.0.0.1:{port} (dht tier {dht_tier})");
    Ok(())
}

async fn ensure_session(app: &AppHandle) -> Result<Arc<Session>, String> {
    if let Some(s) = current_session() {
        return Ok(s);
    }
    start(app.clone()).await?;
    current_session().ok_or_else(|| "engine failed to initialize".to_string())
}

pub fn ensure_started_on_setup(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = start(app).await {
            eprintln!("[torrent-engine] init failed: {e}");
            let mut st = lock_engine();
            st.ready = false;
            st.last_error = Some(e);
        }
    });
}

pub fn stop() {
    prefetch::cancel_all();
    let mut st = lock_engine();
    if let Some(server) = st.server.take() {
        server.abort();
    }
    if let Some(sweeper) = st.sweeper.take() {
        sweeper.abort();
    }
    if let Some(peer_log) = st.peer_log.take() {
        peer_log.abort();
    }
    if let Some(nat_pmp) = st.nat_pmp.take() {
        nat_pmp.abort();
    }
    if let Some(lan_server) = st.lan_server.take() {
        lan_server.abort();
    }
    st.lan_port = None;
    st.lan_error = None;
    st.session = None;
    st.dir = None;
    st.side_dht = None;
    st.port = None;
    st.dht_tier = 0;
    st.ready = false;
    st.restored = Restored::default();
}

#[tauri::command]
pub fn torrent_engine_status() -> EngineStatusDto {
    let (port, ready, last_error, dht_tier) = {
        let st = lock_engine();
        (st.port, st.ready, st.last_error.clone(), st.dht_tier)
    };
    let active_torrents = current_session()
        .map(|s| s.with_torrents(|t| t.count()))
        .unwrap_or(0);
    let dht_nodes = current_side_dht()
        .map(|d| dht_boot::node_count(&d))
        .unwrap_or(0);
    EngineStatusDto {
        ready,
        port,
        active_torrents,
        last_error,
        dht_tier,
        dht_nodes,
    }
}

fn merge_trackers(trackers: Vec<String>) -> Vec<String> {
    trackers::merge_into(trackers)
}

/// Metadata fetch timeouts (B7). Lowered from a single 60s/45s ceiling to a
/// reasonable per-attempt budget with ONE retry using fresh DHT peers, so a
/// slow-but-working torrent still gets ample time while a stalled one recovers
/// instead of dying after a single dead-ended wait.
const META_TIMEOUT_FIRST: Duration = Duration::from_secs(30);
const META_TIMEOUT_RETRY: Duration = Duration::from_secs(20);
/// First wait for a torrent the DHT knows no peer of: trackers answer in seconds.
const META_TIMEOUT_NO_PEERS: Duration = Duration::from_secs(15);

/// How long to wait for a torrent's metadata the first time, by the peers the DHT found.
fn first_metadata_wait(dht_peers: usize) -> Duration {
    if dht_peers == 0 {
        META_TIMEOUT_NO_PEERS
    } else {
        META_TIMEOUT_FIRST
    }
}

/// A second wait is worth it unless both DHT lookups found nobody.
fn metadata_retry_worth(first_peers: usize, fresh_peers: usize) -> bool {
    first_peers > 0 || fresh_peers > 0
}
const INIT_TIMEOUT: Duration = Duration::from_secs(25);
/// Short budget for the concurrent side-DHT peer lookup (B7). Was a serial 3s
/// tax before add; now the lookup races the metadata fetch instead of blocking
/// it, and librqbit's own tracker+DHT discovery proceeds in parallel.
const DHT_SEED_BUDGET: Duration = Duration::from_millis(1200);

/// Incoming peer connections use the first free port of the range the router
/// forwards; librqbit 9 binds one exact port where 8 took a range.
const LISTEN_PORTS: std::ops::Range<u16> = 16881..16931;

fn free_listen_port() -> u16 {
    LISTEN_PORTS
        .clone()
        .find(|p| std::net::TcpListener::bind((std::net::Ipv6Addr::UNSPECIFIED, *p)).is_ok())
        .unwrap_or(0)
}

fn peer_opts() -> PeerConnectionOptions {
    PeerConnectionOptions {
        connect_timeout: Some(Duration::from_secs(3)),
        // Evict stalled/unresponsive peers faster so slots recycle to active seeders.
        read_write_timeout: Some(Duration::from_secs(20)),
        keep_alive_interval: Some(Duration::from_secs(10)),
    }
}

fn add_opts(
    paused: bool,
    only_files: Option<Vec<usize>>,
    trackers: Vec<String>,
    seed: Vec<SocketAddr>,
) -> AddTorrentOptions {
    AddTorrentOptions {
        overwrite: true,
        paused,
        only_files,
        trackers: Some(merge_trackers(trackers)),
        initial_peers: (!seed.is_empty()).then_some(seed),
        peer_opts: Some(peer_opts()),
        force_tracker_interval: Some(Duration::from_secs(120)),
        ..Default::default()
    }
}

/// Acquire an initialized torrent handle: fetch metadata under a bounded
/// timeout and retry ONCE with fresh side-DHT peers before hard-failing (B7).
///
/// Feed side-DHT results directly into the magnet resolver alongside its
/// trackers and DHT. No extra task outlives the request.
async fn acquire_handle(
    session: &Arc<Session>,
    magnet: &str,
    paused: bool,
    only_files: Option<Vec<usize>>,
    trackers: Vec<String>,
) -> Result<Arc<librqbit::ManagedTorrent>, String> {
    let mut trackers = trackers;
    let mut cached_torrent_bytes = None;
    // Fast path: only short-circuit if the existing handle is initialized, healthy
    // (not Initializing / Error), has metadata, AND already carries all requested trackers.
    if let Some(id) = dht_boot::info_hash_from_magnet(magnet) {
        if let Some(existing) = session.get(TorrentIdOrHash::Hash(id)) {
            let st = existing.stats();
            let is_error = matches!(st.state, librqbit::TorrentStatsState::Error) || st.error.is_some();
            let is_initializing = matches!(st.state, librqbit::TorrentStatsState::Initializing { .. });
            let hash_str = id.as_string();
            let has_saved = !lock_saved_files()
                .get(&hash_key(&hash_str))
                .map(|s| s.is_empty())
                .unwrap_or(true);
            let is_live_active = existing.live().is_some();
            let has_new_tracker = trackers.iter().any(|raw| {
                url::Url::parse(raw)
                    .ok()
                    .is_some_and(|u| !existing.shared().trackers.contains(&u))
            });
            // Never tear down a healthy torrent that is actively live-streaming or
            // holds saved download files just to merge additional trackers.
            let reuse_existing = !is_error && (!has_new_tracker || has_saved || is_live_active);
            if reuse_existing {
                if is_initializing {
                    let init_ok = timeout(INIT_TIMEOUT, existing.wait_until_initialized())
                        .await
                        .ok()
                        .and_then(|r| r.ok())
                        .is_some();
                    let st_after = existing.stats();
                    let healthy_after = init_ok
                        && existing.with_metadata(|_| ()).is_ok()
                        && !matches!(st_after.state, librqbit::TorrentStatsState::Error)
                        && st_after.error.is_none();
                    if healthy_after {
                        return Ok(existing);
                    }
                } else if existing.with_metadata(|_| ()).is_ok() {
                    return Ok(existing);
                }
            }
            if !is_error {
                cached_torrent_bytes = existing.with_metadata(|m| m.torrent_bytes.to_vec()).ok();
            }
            for u in &existing.shared().trackers {
                let s = u.to_string();
                if !trackers.contains(&s) {
                    trackers.push(s);
                }
            }
            let _ = session.delete(TorrentIdOrHash::Hash(id), false).await;
        }
    }

    let started = std::time::Instant::now();
    let discovered = Arc::new(AtomicUsize::new(0));
    let mut opts = add_opts(paused, only_files.clone(), trackers.clone(), Vec::new());
    if cached_torrent_bytes.is_none() {
        if let (Some(dht), Some(id)) = (current_side_dht(), dht_boot::info_hash_from_magnet(magnet)) {
            let count = discovered.clone();
            let peers = dht.get_peers(id, None)
                .take(40)
                .take_until(tokio::time::sleep(DHT_SEED_BUDGET))
                .inspect(move |_| {
                    count.fetch_add(1, Ordering::Relaxed);
                });
            opts.metadata_peers = Some(Box::pin(peers));
        }
    }

    let source = match cached_torrent_bytes {
        Some(b) => AddTorrent::from_bytes(b),
        None => AddTorrent::from_url(magnet),
    };
    let first = {
        // Keep the same in-flight resolver and its connections when side-DHT
        // activity earns the longer deadline. Drop it before retrying.
        let mut add = session.add_torrent(source, Some(opts));
        let short = first_metadata_wait(0);
        match timeout(short, &mut add).await {
            Err(_) if discovered.load(Ordering::Relaxed) > 0 => {
                timeout(first_metadata_wait(1) - short, add).await
            }
            other => other,
        }
    };
    let first_peers = discovered.load(Ordering::Relaxed);
    let added = match first {
        Ok(result) => result.map_err(|e| format!("{e:#}"))?,
        Err(_) => {
            let fresh = match current_side_dht() {
                Some(d) => dht_boot::seed_peers(&d, magnet, 40, DHT_SEED_BUDGET).await,
                None => Vec::new(),
            };
            if !metadata_retry_worth(first_peers, fresh.len()) {
                eprintln!("[torrent-engine] metadata timed out, no DHT peer in two lookups: giving up");
                return Err("metadata timed out after retry: no peers found".to_string());
            }
            eprintln!("[torrent-engine] metadata timed out, retrying with {} fresh peers", fresh.len());
            let opts = add_opts(paused, only_files, trackers, fresh);
            timeout(META_TIMEOUT_RETRY, session.add_torrent(AddTorrent::from_url(magnet), Some(opts)))
                .await
                .map_err(|_| "metadata timed out after retry".to_string())?
                .map_err(|e| format!("metadata timed out after retry: {e:#}"))?
        }
    };
    let handle = added.into_handle().ok_or_else(|| "torrent added as list-only".to_string())?;
    eprintln!(
        "[torrent-engine] metadata in {:.1}s ({first_peers} DHT peers)",
        started.elapsed().as_secs_f64()
    );

    timeout(INIT_TIMEOUT, handle.wait_until_initialized())
        .await
        .map_err(|_| "torrent init timed out".to_string())?
        .map_err(|e| format!("{e:#}"))?;
    Ok(handle)
}

#[tauri::command]
pub async fn torrent_engine_add(
    app: AppHandle,
    magnet: String,
    trackers: Vec<String>,
    file_idx: Option<usize>,
    start_immediately: Option<bool>,
) -> Result<AddResult, String> {
    let session = ensure_session(&app).await?;
    let handle = acquire_handle(
        &session,
        magnet.as_str(),
        true,
        file_idx.map(|i| vec![i]),
        trackers,
    )
    .await?;
    let info_hash = format!("{:?}", handle.info_hash());
    claim_torrent(&info_hash);
    let files = handle
        .with_metadata(|m| {
            m.file_infos
                .iter()
                .enumerate()
                .map(|(idx, fi)| EngineFile {
                    idx,
                    name: fi
                        .relative_filename
                        .file_name()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_else(|| fi.relative_filename.to_string_lossy().to_string()),
                    length: fi.len,
                })
                .collect::<Vec<_>>()
        })
        .map_err(|e| format!("{e:#}"))?;
    let auto_start_idx = if start_immediately == Some(true) {
        file_idx
            .filter(|&i| i < files.len())
            .or((files.len() == 1).then_some(0))
    } else {
        None
    };
    let mut started_file_idx = None;
    if let Some(idx) = auto_start_idx {
        let only = wanted_files(&info_hash, Some(idx));
        match select_files(&session, &handle, &only).await {
            Ok(()) => {
                started_file_idx = Some(idx);
                if let Some(file) = files.get(idx) {
                    prefetch::start(handle.clone(), idx, prefetch::play_start_ranges(file.length));
                }
            }
            Err(e) => {
                eprintln!("[torrent-engine] atomic start selection failed: {e}");
            }
        }
    } else {
        let narrow_idx = file_idx
            .filter(|&i| i < files.len())
            .or_else(|| files.iter().max_by_key(|f| f.length).map(|f| f.idx));
        let only = wanted_files(&info_hash, narrow_idx);
        if !only.is_empty() {
            if let Err(e) = session.update_only_files(&handle, &only).await {
                eprintln!("[torrent-engine] initial file narrowing failed: {e:#}");
            }
        }
    }
    let port = current_port().ok_or_else(|| "engine port unavailable".to_string())?;
    Ok(AddResult {
        info_hash,
        files,
        stream_base: format!("http://127.0.0.1:{port}/stream"),
        started_file_idx,
    })
}

fn build_magnet(hash: &str) -> String {
    format!("magnet:?xt=urn:btih:{hash}")
}

pub(crate) async fn ensure_added(
    hash: &str,
    trackers: Vec<String>,
    file_idx: Option<usize>,
) -> Result<(String, Vec<EngineFile>), String> {
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let id = TorrentIdOrHash::parse(hash).map_err(|e| e.to_string())?;
    claim_torrent(hash);
    let handle = match session.get(id) {
        Some(h) => h,
        None => {
            let magnet = build_magnet(hash);
            acquire_handle(
                &session,
                magnet.as_str(),
                file_idx.is_none(),
                file_idx.map(|i| vec![i]),
                trackers,
            )
            .await?
        }
    };
    let info_hash = format!("{:?}", handle.info_hash());
    let files = handle
        .with_metadata(|m| {
            m.file_infos
                .iter()
                .enumerate()
                .map(|(idx, fi)| EngineFile {
                    idx,
                    name: fi
                        .relative_filename
                        .file_name()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_else(|| fi.relative_filename.to_string_lossy().to_string()),
                    length: fi.len,
                })
                .collect::<Vec<_>>()
        })
        .map_err(|e| format!("{e:#}"))?;
    if let Some(idx) = file_idx.filter(|&i| i < files.len()) {
        let only = wanted_files(&info_hash, Some(idx));
        let _ = select_files(&session, &handle, &only).await;
    }
    Ok((info_hash, files))
}

fn lan_token() -> &'static str {
    static TOKEN: OnceLock<String> = OnceLock::new();
    TOKEN.get_or_init(|| uuid::Uuid::new_v4().simple().to_string())
}

#[tauri::command]
pub fn torrent_engine_lan_status() -> (bool, Option<u16>, Option<String>) {
    let st = lock_engine();
    (st.lan_server.is_some(), st.lan_port, st.lan_error.clone())
}

#[tauri::command]
pub async fn torrent_engine_lan_start(app: AppHandle) -> Result<u16, String> {
    let session = ensure_session(&app).await?;
    torrent_engine_lan_stop();
    let listener = match TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], LAN_SERVER_PORT))).await {
        Ok(l) => l,
        Err(e) => {
            let msg = format!("port {LAN_SERVER_PORT} unavailable: {e}");
            lock_engine().lan_error = Some(msg.clone());
            return Err(msg);
        }
    };
    let token: Arc<str> = Arc::from(lan_token());
    let router = stream_route::lan_router(session, token);
    let server = tokio::spawn(async move {
        if let Err(e) = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        {
            eprintln!("[torrent-engine] lan server error: {e}");
        }
    });
    let mut st = lock_engine();
    st.lan_server = Some(server);
    st.lan_port = Some(LAN_SERVER_PORT);
    st.lan_error = None;
    Ok(LAN_SERVER_PORT)
}

#[tauri::command]
pub fn torrent_engine_lan_stop() {
    let mut st = lock_engine();
    if let Some(h) = st.lan_server.take() {
        h.abort();
    }
    st.lan_port = None;
}

/// Narrow a torrent to the file being streamed, without dropping the files a save is
/// still pulling from it.
#[tauri::command]
pub async fn torrent_engine_select(info_hash: String, file_idx: usize) -> Result<(), String> {
    apply_selection(&info_hash, wanted_files(&info_hash, Some(file_idx))).await?;
    // Immediately warm header + tail index while the player is still starting.
    if let (Some(session), Ok(id)) = (current_session(), TorrentIdOrHash::parse(&info_hash)) {
        if let Some(handle) = session.get(id) {
            if let Ok(Some(len)) = handle.with_metadata(|m| m.file_infos.get(file_idx).map(|f| f.len)) {
                prefetch::start(handle, file_idx, prefetch::play_start_ranges(len));
            }
        }
    }
    Ok(())
}

/// Select several files at once. Streaming narrows a torrent down to the single file
/// being watched, but saving a whole season needs every wanted file downloading at the
/// same time, which one-file-at-a-time selection cannot express.
#[tauri::command]
pub async fn torrent_engine_select_many(
    info_hash: String,
    file_idxs: Vec<usize>,
) -> Result<(), String> {
    if file_idxs.is_empty() {
        return Err("no file selected".to_string());
    }
    remember_saved(&info_hash, &file_idxs);
    // A file already complete in the cache is copied from there: its torrent, which
    // the player may have closed since, does not need to download anything.
    let hash_for_cache = info_hash.clone();
    let idxs_for_cache = file_idxs.clone();
    let all_cached = tokio::task::spawn_blocking(move || {
        idxs_for_cache.iter().all(|&i| cached_file(&hash_for_cache, i).is_some())
    })
    .await
    .unwrap_or(false);
    if all_cached {
        return Ok(());
    }
    let result = apply_selection(&info_hash, wanted_files(&info_hash, None)).await;
    if let Err(e) = &result {
        eprintln!("[torrent-engine] download selection {} refused: {e}", info_hash.get(..8).unwrap_or(&info_hash));
    }
    result
}

/// Release files a save no longer needs, so a later stream can narrow the torrent back
/// down instead of seeding a whole pack forever.
#[tauri::command]
pub async fn torrent_engine_release(info_hash: String, file_idxs: Vec<usize>) -> Result<(), String> {
    forget_saved(&info_hash, &file_idxs);
    Ok(())
}

async fn apply_selection(info_hash: &str, only: HashSet<usize>) -> Result<(), String> {
    if only.is_empty() {
        return Err("no file selected".to_string());
    }
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let id = TorrentIdOrHash::parse(info_hash).map_err(|e| e.to_string())?;
    claim_torrent(info_hash);
    let handle = session.get(id).ok_or_else(|| "no torrent".to_string())?;
    select_files(&session, &handle, &only).await
}

/// Torrents whose next-episode start is being read ahead. Once read, one is paused
/// again unless a stream reached it meanwhile, so it does not take the bandwidth of
/// the episode playing.
static PRELOADING: Mutex<std::collections::BTreeSet<String>> = Mutex::new(std::collections::BTreeSet::new());

fn mark_preloading(hash: &str) {
    PRELOADING.lock().unwrap_or_else(|e| e.into_inner()).insert(hash.to_ascii_lowercase());
}

/// A stream reads this torrent: it plays now, its preload must not pause it.
pub(crate) fn note_streamed(hash: &str) {
    PRELOADING.lock().unwrap_or_else(|e| e.into_inner()).remove(&hash.to_ascii_lowercase());
}

/// Select the next episode's file, read its start and end, then pause it again
/// unless it is playing by then.
async fn preload(session: Arc<Session>, handle: Arc<librqbit::ManagedTorrent>, file_idx: usize) {
    let hash = handle.info_hash().as_string();
    let short = hash[..8.min(hash.len())].to_string();
    let len = handle.with_metadata(|m| m.file_infos.get(file_idx).map(|f| f.len)).ok().flatten();
    let selected = select_files(&session, &handle, &wanted_files(&hash, Some(file_idx))).await;
    if let (Ok(()), Some(len)) = (&selected, len) {
        prefetch::read_all(handle.clone(), file_idx, prefetch::head_ranges(len)).await;
    } else if let Err(e) = selected {
        eprintln!("[torrent-engine] could not preload {short}: {e}");
    }
    if PRELOADING.lock().unwrap_or_else(|e| e.into_inner()).remove(&hash) {
        prefetch::cancel(&hash);
        if let Err(e) = session.pause(&handle).await {
            eprintln!("[torrent-engine] could not pause preloaded {short}: {e:#}");
        }
        eprintln!("[torrent-engine] preloaded the start of {short}");
    }
}

/// Torrents are added paused and resumed by a file selection. A stream reaching one
/// some other way read from a torrent that downloaded nothing: on 17 October a
/// stream sat at 0 KiB/s with nine peers until a retry selected its file.
pub(crate) async fn resume_for_stream(session: &Arc<Session>, handle: &Arc<librqbit::ManagedTorrent>) {
    if !handle.is_paused() {
        return;
    }
    let hash = handle.info_hash().as_string();
    eprintln!("[torrent-engine] resuming paused {} for a stream", &hash[..8.min(hash.len())]);
    if let Err(e) = session.unpause(handle).await {
        eprintln!("[torrent-engine] could not resume {}: {e:#}", &hash[..8.min(hash.len())]);
    }
}

async fn select_files(
    session: &Arc<Session>,
    handle: &Arc<librqbit::ManagedTorrent>,
    only: &HashSet<usize>,
) -> Result<(), String> {
    session.update_only_files(handle, only).await.map_err(|e| format!("{e:#}"))?;
    // A running stream already started the torrent; librqbit refuses to start it twice.
    if handle.live().is_none() {
        session.unpause(handle).await.map_err(|e| format!("{e:#}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn torrent_engine_stats(
    info_hash: String,
    file_idx: Option<usize>,
) -> Result<TorrentEngineStats, String> {
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let id = TorrentIdOrHash::parse(&info_hash).map_err(|e| e.to_string())?;
    let handle = session.get(id).ok_or_else(|| "no torrent".to_string())?;
    let s = handle.stats();
    let (peers, download_speed, peer_search_running, peers_seen, peers_dead, peers_trying) = match &s.live {
        Some(live) => {
            let ps = &live.snapshot.peer_stats;
            (
                ps.live as usize,
                (live.download_speed.mbps * 1024.0 * 1024.0) as u64,
                true,
                ps.seen,
                ps.dead,
                ps.queued + ps.connecting,
            )
        }
        None => (0, 0, false, 0, 0, 0),
    };
    let stream_progress = match file_idx {
        Some(i) => s.file_progress.get(i).copied().unwrap_or(s.progress_bytes),
        None => s.progress_bytes,
    };
    let stream_len = match file_idx {
        Some(i) => handle
            .with_metadata(|m| m.file_infos.get(i).map(|fi| fi.len))
            .ok()
            .flatten()
            .unwrap_or(s.total_bytes),
        None => s.total_bytes,
    };
    Ok(TorrentEngineStats {
        peers,
        unchoked: peers,
        downloaded: s.progress_bytes,
        download_speed,
        stream_progress,
        stream_len,
        peer_search_running,
        peers_seen,
        peers_dead,
        peers_trying,
        finished: s.finished,
        state: format!("{:?}", s.state),
    })
}

async fn remove_or_narrow(
    session: &Arc<Session>,
    info_hash: &str,
    delete_files: bool,
) -> Result<bool, String> {
    let id = TorrentIdOrHash::parse(info_hash).map_err(|e| e.to_string())?;
    if !delete_files {
        let saved = lock_saved_files()
            .get(&hash_key(info_hash))
            .cloned()
            .unwrap_or_default();
        if !saved.is_empty() {
            if let Some(handle) = session.get(id) {
                // Keep saved downloads alive and drop only non-saved streamed files.
                session
                    .update_only_files(&handle, &saved)
                    .await
                    .map_err(|e| format!("{e:#}"))?;
                return Ok(false);
            }
        }
    }
    // librqbit forgets the torrent's metadata with it: note its finished files first.
    if let (false, Some(handle), Some(dir)) = (delete_files, session.get(id), current_dir()) {
        let complete = complete_files_of(&handle);
        let _ = tokio::task::spawn_blocking(move || {
            cache_index::update(&dir, complete);
        })
        .await;
    }
    session
        .delete(id, delete_files)
        .await
        .map_err(|e| format!("{e:#}"))?;
    Ok(true)
}

#[tauri::command]
pub async fn torrent_engine_remove(info_hash: String, delete_files: bool) -> Result<(), String> {
    prefetch::cancel(&info_hash);
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let _ = remove_or_narrow(&session, &info_hash, delete_files).await?;
    Ok(())
}

/// The next episode, prepared halfway through this one: read its start and end now,
/// then leave its torrent paused until it plays.
#[tauri::command]
pub async fn torrent_engine_preload(info_hash: String, file_idx: usize) -> Result<(), String> {
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let id = TorrentIdOrHash::parse(&info_hash).map_err(|e| e.to_string())?;
    let handle = session.get(id).ok_or_else(|| "no torrent".to_string())?;
    mark_preloading(&handle.info_hash().as_string());
    tokio::spawn(preload(session, handle, file_idx));
    Ok(())
}

/// Resuming mid-file: read the end of the file and around the resume point ahead,
/// so their pieces come alongside the header mpv reads first.
#[tauri::command]
pub async fn torrent_engine_prefetch(
    info_hash: String,
    file_idx: usize,
    start_sec: f64,
    duration_sec: f64,
    subtitle_preroll: Option<bool>,
) -> Result<(), String> {
    let session = current_session().ok_or_else(|| "engine not ready".to_string())?;
    let id = TorrentIdOrHash::parse(&info_hash).map_err(|e| e.to_string())?;
    let handle = session.get(id).ok_or_else(|| "no torrent".to_string())?;
    let len = handle
        .with_metadata(|m| m.file_infos.get(file_idx).map(|f| f.len))
        .map_err(|e| format!("{e:#}"))?
        .ok_or_else(|| "no such file".to_string())?;
    let ranges = prefetch::playback_ranges(len, start_sec, duration_sec, subtitle_preroll.unwrap_or(false));
    prefetch::start(handle, file_idx, ranges);
    Ok(())
}

/// Stop the torrents restored at start that no save keeps and nothing has asked for
/// since. Their files stay in the cache, for the sweep to expire as usual.
#[tauri::command]
pub async fn torrent_engine_forget_unused(app: AppHandle, keep: Vec<String>) -> Result<Vec<String>, String> {
    ensure_session(&app).await?;
    let unused = lock_engine().restored.unused(&keep);
    for hash in &unused {
        if let Err(e) = torrent_engine_remove(hash.clone(), false).await {
            eprintln!("[torrent-engine] could not stop {}: {e}", &hash[..8.min(hash.len())]);
        }
    }
    if !unused.is_empty() {
        let short: Vec<&str> = unused.iter().map(|h| &h[..8.min(h.len())]).collect();
        eprintln!("[torrent-engine] stopped {} torrents left from earlier playback: {}", unused.len(), short.join(" "));
    }
    Ok(unused)
}

#[derive(Serialize)]
pub struct CachedFileDto {
    info_hash: String,
    file_idx: usize,
    name: String,
    size: u64,
    /// When the cache sweep will remove it, in Unix milliseconds.
    expires_at_ms: Option<u64>,
}

#[derive(Serialize)]
pub struct PortStatusDto {
    /// The port peers are told to connect to, or None while the engine does not listen.
    port: Option<u16>,
    forwarding: port_status::Forwarding,
    incoming: u64,
    incoming_ipv6: u64,
    last_incoming_ms: Option<u64>,
    /// What Windows Firewall does to incoming peers; None elsewhere.
    firewall: Option<firewall::Firewall>,
}

/// Whether peers reach the engine: its port, the router forwarding, the firewall,
/// incoming peers.
#[tauri::command]
pub async fn torrent_engine_port_status() -> PortStatusDto {
    let a = port_status::activity();
    // The firewall is read through COM, kept off the main thread.
    let firewall = tokio::task::spawn_blocking(firewall::read).await.ok().flatten();
    PortStatusDto {
        port: current_session().and_then(|s| s.announce_port()),
        forwarding: a.forwarding,
        incoming: a.incoming,
        incoming_ipv6: a.incoming_ipv6,
        last_incoming_ms: a.last_incoming_ms,
        firewall,
    }
}

/// The complete files the engine's cache holds, whether or not their torrent is open.
#[tauri::command]
pub async fn torrent_engine_cached_files(app: AppHandle) -> Vec<CachedFileDto> {
    let retention = read_config(&app).retention_hours.unwrap_or(24);
    tokio::task::spawn_blocking(move || {
        let Some((dir, files)) = refresh_cache_index() else { return Vec::new() };
        files
            .into_iter()
            .map(|f| {
                // The sweep removes whole top-level entries: a pack goes with its folder.
                let entry = f.path.components().next().map(|c| dir.join(c));
                let expires_at_ms = entry
                    .and_then(|e| cache_sweep::expires_at(&e, retention))
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64);
                CachedFileDto {
                    name: f.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                    info_hash: f.info_hash,
                    file_idx: f.file_idx,
                    size: f.len,
                    expires_at_ms,
                }
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn torrent_engine_restart(app: AppHandle) -> Result<EngineStatusDto, String> {
    // Stopping inside the start lock: a start in progress would otherwise finish
    // after `stop` and leave its session holding the DHT port the new one needs.
    let _one_at_a_time = INIT.lock().await;
    stop();
    tokio::time::sleep(Duration::from_millis(600)).await;
    init_unlocked(app).await?;
    Ok(torrent_engine_status())
}

#[tauri::command]
pub async fn torrent_engine_hard_reset(app: AppHandle) -> Result<EngineStatusDto, String> {
    let _one_at_a_time = INIT.lock().await;
    stop();
    tokio::time::sleep(Duration::from_millis(800)).await;
    let cfg = read_config(&app);
    if let Ok(dir) = engine_dir(&app, &cfg) {
        let _ = std::fs::remove_dir_all(&dir);
    }
    lock_engine().last_error = None;
    init_unlocked(app).await?;
    Ok(torrent_engine_status())
}

/// The engine's own copy of these settings, so the frontend can tell whether what
/// it shows is what the engine is actually running on.
#[tauri::command]
pub fn torrent_engine_get_options(app: AppHandle) -> EngineConfig {
    read_config(&app)
}

/// Where the engine keeps its session when no folder is chosen: the settings
/// show and reveal this one, which is under `VAYRA_DATA_DIR` for a test instance.
#[tauri::command]
pub fn torrent_engine_default_dir(app: AppHandle) -> Result<String, String> {
    default_engine_dir(&app).map(|d| d.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn torrent_engine_set_options(
    app: AppHandle,
    dir: Option<String>,
    retention_hours: u64,
    max_gb: u64,
    restart: bool,
    upload_limit_kbps: Option<u64>,
) -> Result<EngineStatusDto, String> {
    let cfg = EngineConfig {
        dir: dir.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        retention_hours: Some(retention_hours),
        max_gb: Some(max_gb),
        upload_limit_kbps: Some(upload_limit_kbps.unwrap_or(0)),
    };
    if let Some(p) = config_path(&app) {
        if let Some(parent) = p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(&p, serde_json::to_string(&cfg).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    }
    if restart {
        let _one_at_a_time = INIT.lock().await;
        stop();
        tokio::time::sleep(Duration::from_millis(600)).await;
        init_unlocked(app).await?;
    } else if let Some(session) = lock_engine().session.clone() {
        session.ratelimits.set_upload_bps(upload_bps_from_kbps(cfg.upload_limit_kbps));
    }
    Ok(torrent_engine_status())
}

#[tauri::command]
pub async fn torrent_engine_selftest(app: AppHandle) -> selftest::SelfTestResult {
    selftest::run(app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_send_the_peer_counters_the_loader_reads() {
        let stats = TorrentEngineStats {
            peers: 0,
            unchoked: 0,
            downloaded: 0,
            download_speed: 0,
            stream_progress: 0,
            stream_len: 0,
            peer_search_running: true,
            peers_seen: 42,
            peers_dead: 7,
            peers_trying: 3,
            finished: false,
            state: "live".into(),
        };
        let json = serde_json::to_value(&stats).unwrap();
        assert_eq!(json["peersSeen"], 42);
        assert_eq!(json["peersDead"], 7);
        assert_eq!(json["peersTrying"], 3);
    }

    #[test]
    fn stops_the_restored_torrents_nothing_wants_once() {
        let a = "80f2b1db98b1e4dcff3cd2bb42a1715425ac6a83";
        let b = "2a28c5c6a8687e4a1a4d074cbb157cc576af0386";
        let c = "5f863d1e32a312e6cc6d44a5a4ac2c5a97ea3cd3";
        let d = "83753820aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let mut restored = super::Restored::new([a, b, c, d].map(String::from));
        // A player resumed this one, a save keeps that one.
        restored.claim(&b.to_ascii_uppercase());
        assert_eq!(restored.unused(&[c.to_string()]), vec![a.to_string(), d.to_string()]);
        assert!(restored.unused(&[]).is_empty(), "only the torrents restored at start");
    }

    /// A torrent the DHT knows no peer of gets a shorter wait, and no second one
    /// unless a fresh lookup finds some: 8 dead torrents on 17-18 October each cost
    /// 30 + 20 s before the next source.
    #[test]
    fn waits_less_for_the_metadata_of_a_torrent_nobody_seeds() {
        assert_eq!(first_metadata_wait(0), Duration::from_secs(15));
        assert_eq!(first_metadata_wait(3), Duration::from_secs(30));
        assert!(!metadata_retry_worth(0, 0));
        assert!(metadata_retry_worth(0, 2));
        assert!(metadata_retry_worth(5, 0));
    }

    /// Commands asking for the engine while it is still starting used to start a
    /// second one, which could not bind the DHT port the first one held.
    #[tokio::test]
    async fn starts_the_engine_once_however_many_callers_ask() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let lock = tokio::sync::Mutex::new(());
        let started = AtomicUsize::new(0);
        let start = || async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            started.fetch_add(1, Ordering::SeqCst);
            Ok(())
        };
        let callers = (0..4).map(|_| super::start_once(&lock, || started.load(Ordering::SeqCst) > 0, start));
        for result in futures_util::future::join_all(callers).await {
            assert!(result.is_ok());
        }
        assert_eq!(started.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn reads_the_torrent_file_of_a_local_stream_url() {
        let hash = "9D2B067152F824489BE057651EDFC8E9654857CF";
        assert_eq!(
            parse_stream_url(&format!("http://127.0.0.1:59366/stream/{hash}/3?t=1")),
            Some((hash.to_ascii_lowercase(), 3))
        );
        assert_eq!(parse_stream_url(&format!("http://localhost:11470/stream/{hash}/0")).map(|f| f.1), Some(0));
        // A Stremio server route, a remote host or a malformed hash is not the engine's.
        assert_eq!(parse_stream_url(&format!("http://127.0.0.1:11470/{hash}/0")), None);
        assert_eq!(parse_stream_url(&format!("http://example.com:80/stream/{hash}/0")), None);
        assert_eq!(parse_stream_url("http://127.0.0.1:59366/stream/abc/0"), None);
        assert_eq!(parse_stream_url(&format!("http://127.0.0.1:59366/stream/{hash}/x")), None);
    }

    #[test]
    fn rewrites_local_stream_url_to_current_ephemeral_port() {
        let hash = "d58fc26cdd92dbebeaa7681654edc3a20b587a03";
        assert_eq!(
            rewrite_stream_url_with_port(&format!("http://127.0.0.1:52964/stream/{hash}/0"), 60123),
            Some(format!("http://127.0.0.1:60123/stream/{hash}/0"))
        );
        assert_eq!(
            rewrite_stream_url_with_port(&format!("http://example.com:80/stream/{hash}/0"), 60123),
            None
        );
    }

    // The registry is process-wide, so each test works on its own info hash.
    #[test]
    fn a_stream_keeps_the_files_a_save_holds() {
        let hash = "aaaa000000000000000000000000000000000001";
        remember_saved(hash, &[3, 4, 5]);
        let wanted = wanted_files(hash, Some(9));
        assert_eq!(wanted, HashSet::from([3, 4, 5, 9]));
    }

    #[test]
    fn releasing_a_save_narrows_the_torrent_back_down() {
        let hash = "aaaa000000000000000000000000000000000002";
        remember_saved(hash, &[1, 2]);
        forget_saved(hash, &[1, 2]);
        assert_eq!(wanted_files(hash, Some(7)), HashSet::from([7]));
        assert!(wanted_files(hash, None).is_empty());
    }

    #[test]
    fn releasing_one_file_leaves_the_others_selected() {
        let hash = "aaaa000000000000000000000000000000000003";
        remember_saved(hash, &[1, 2, 3]);
        forget_saved(hash, &[2]);
        assert_eq!(wanted_files(hash, None), HashSet::from([1, 3]));
    }

    #[test]
    fn the_hash_case_does_not_split_the_registry() {
        let hash = "AAAA000000000000000000000000000000000004";
        remember_saved(hash, &[6]);
        assert_eq!(wanted_files(&hash.to_ascii_lowercase(), None), HashSet::from([6]));
    }

    #[test]
    fn saves_on_one_torrent_do_not_reach_another() {
        remember_saved("aaaa000000000000000000000000000000000005", &[1]);
        assert!(wanted_files("aaaa000000000000000000000000000000000006", None).is_empty());
    }

    /// A stream already started the torrent; widening it for a save must not fail.
    #[tokio::test]
    async fn selecting_files_on_a_live_torrent_succeeds() {
        let dir = std::env::temp_dir().join(format!("vayra-select-{}", std::process::id()));
        let content = dir.join("pack");
        std::fs::create_dir_all(&content).unwrap();
        std::fs::write(content.join("e01.mkv"), vec![1u8; 64 * 1024]).unwrap();
        std::fs::write(content.join("e02.mkv"), vec![2u8; 64 * 1024]).unwrap();
        let options = librqbit::CreateTorrentOptions { name: None, trackers: Vec::new(), piece_length: Some(16 * 1024) };
        let torrent = librqbit::create_torrent(&content, options, &librqbit::spawn_utils::BlockingSpawner::new(1))
            .await
            .unwrap()
            .as_bytes()
            .unwrap();
        let session = new_session(&dir, false, false, false).await.unwrap();
        let handle = session
            .add_torrent(AddTorrent::from_bytes(torrent), Some(add_opts(false, Some(vec![0]), Vec::new(), Vec::new())))
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        timeout(Duration::from_secs(10), handle.wait_until_initialized()).await.unwrap().unwrap();
        assert!(handle.live().is_some(), "the torrent should be live before selecting");

        let result = select_files(&session, &handle, &HashSet::from([0, 1])).await;

        let _ = session.delete(TorrentIdOrHash::Hash(handle.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(result, Ok(()));
    }

    async fn local_torrent(name: &str) -> (std::path::PathBuf, Arc<Session>, Arc<librqbit::ManagedTorrent>) {
        let dir = std::env::temp_dir().join(format!("vayra-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // A one-file torrent is named after its file, which then sits in the session folder.
        let episode = dir.join("e04.mkv");
        // Content of its own per test: tests run at once and share the preload list by hash.
        std::fs::write(&episode, name.repeat(64 * 1024 / name.len() + 1).into_bytes()).unwrap();
        let options = librqbit::CreateTorrentOptions { name: None, trackers: Vec::new(), piece_length: Some(16 * 1024) };
        let torrent = librqbit::create_torrent(&episode, options, &librqbit::spawn_utils::BlockingSpawner::new(1))
            .await
            .unwrap()
            .as_bytes()
            .unwrap();
        let session = new_session(&dir, false, false, false).await.unwrap();
        let handle = session
            .add_torrent(AddTorrent::from_bytes(torrent), Some(add_opts(false, Some(vec![0]), Vec::new(), Vec::new())))
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        timeout(Duration::from_secs(10), handle.wait_until_initialized()).await.unwrap().unwrap();
        // Checked against the files on disk, then paused as a prepared torrent waits.
        session.pause(&handle).await.unwrap();
        (dir, session, handle)
    }

    /// The next episode's start is read ahead, then its torrent waits paused again so
    /// it does not take the bandwidth of the episode playing.
    #[tokio::test]
    async fn preloads_the_next_episode_then_pauses_it() {
        let (dir, session, handle) = local_torrent("preload").await;
        let hash = handle.info_hash().as_string();
        mark_preloading(&hash);
        timeout(Duration::from_secs(10), preload(session.clone(), handle.clone(), 0)).await.unwrap();
        let paused = handle.is_paused();
        let _ = session.delete(TorrentIdOrHash::Hash(handle.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(paused);
    }

    /// Going on to the next episode while it preloads must not pause it under the player.
    #[tokio::test]
    async fn leaves_a_preloaded_episode_running_once_it_plays() {
        let (dir, session, handle) = local_torrent("preload-play").await;
        let hash = handle.info_hash().as_string();
        mark_preloading(&hash);
        note_streamed(&hash.to_ascii_uppercase());
        timeout(Duration::from_secs(10), preload(session.clone(), handle.clone(), 0)).await.unwrap();
        let running = !handle.is_paused();
        let _ = session.delete(TorrentIdOrHash::Hash(handle.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(running);
    }

    /// Torrents are added paused and resumed by a file selection; a stream reaching one
    /// some other way must resume it too, or it reads from a torrent that downloads nothing.
    #[tokio::test]
    async fn a_stream_resumes_a_paused_torrent() {
        let dir = std::env::temp_dir().join(format!("vayra-unpause-{}", std::process::id()));
        let content = dir.join("pack");
        std::fs::create_dir_all(&content).unwrap();
        std::fs::write(content.join("e01.mkv"), vec![1u8; 64 * 1024]).unwrap();
        let options = librqbit::CreateTorrentOptions { name: None, trackers: Vec::new(), piece_length: Some(16 * 1024) };
        let torrent = librqbit::create_torrent(&content, options, &librqbit::spawn_utils::BlockingSpawner::new(1))
            .await
            .unwrap()
            .as_bytes()
            .unwrap();
        let session = new_session(&dir, false, false, false).await.unwrap();
        let handle = session
            .add_torrent(AddTorrent::from_bytes(torrent), Some(add_opts(true, Some(vec![0]), Vec::new(), Vec::new())))
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        timeout(Duration::from_secs(10), handle.wait_until_initialized()).await.unwrap().unwrap();
        assert!(handle.is_paused(), "added paused");

        resume_for_stream(&session, &handle).await;
        let resumed = !handle.is_paused();

        let _ = session.delete(TorrentIdOrHash::Hash(handle.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(resumed);
    }

    #[tokio::test]
    async fn acquire_handle_adds_new_trackers_for_existing_torrent() {
        let dir = std::env::temp_dir().join(format!("vayra-trackers-{}", std::process::id()));
        let content = dir.join("pack");
        std::fs::create_dir_all(&content).unwrap();
        std::fs::write(content.join("e01.mkv"), vec![1u8; 64 * 1024]).unwrap();
        let options = librqbit::CreateTorrentOptions {
            name: None,
            trackers: Vec::new(),
            piece_length: Some(16 * 1024),
        };
        let torrent = librqbit::create_torrent(&content, options, &librqbit::spawn_utils::BlockingSpawner::new(1))
            .await
            .unwrap()
            .as_bytes()
            .unwrap();
        let session = new_session(&dir, false, false, false).await.unwrap();
        let handle = session
            .add_torrent(
                AddTorrent::from_bytes(torrent),
                Some(add_opts(true, Some(vec![0]), vec!["http://127.0.0.1:9/tr1".into()], Vec::new())),
            )
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        timeout(Duration::from_secs(10), handle.wait_until_initialized()).await.unwrap().unwrap();
        let magnet = build_magnet(&handle.info_hash().as_string());

        let updated = acquire_handle(
            &session,
            &magnet,
            true,
            Some(vec![0]),
            vec!["http://127.0.0.1:9/tr2".into()],
        )
        .await
        .unwrap();

        let has_tr1 = updated.shared().trackers.contains(&url::Url::parse("http://127.0.0.1:9/tr1").unwrap());
        let has_tr2 = updated.shared().trackers.contains(&url::Url::parse("http://127.0.0.1:9/tr2").unwrap());
        let _ = session.delete(TorrentIdOrHash::Hash(updated.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(has_tr1);
        assert!(has_tr2);
    }

    #[tokio::test]
    async fn ensure_added_preserves_saved_files_in_pack() {
        let dir = std::env::temp_dir().join(format!("vayra-ensure-{}", std::process::id()));
        let content = dir.join("pack");
        std::fs::create_dir_all(&content).unwrap();
        std::fs::write(content.join("e01.mkv"), vec![1u8; 64 * 1024]).unwrap();
        std::fs::write(content.join("e02.mkv"), vec![2u8; 64 * 1024]).unwrap();
        let options = librqbit::CreateTorrentOptions {
            name: None,
            trackers: Vec::new(),
            piece_length: Some(16 * 1024),
        };
        let torrent = librqbit::create_torrent(&content, options, &librqbit::spawn_utils::BlockingSpawner::new(1))
            .await
            .unwrap()
            .as_bytes()
            .unwrap();
        let session = new_session(&dir, false, false, false).await.unwrap();
        let handle = session
            .add_torrent(
                AddTorrent::from_bytes(torrent),
                Some(add_opts(true, Some(vec![0, 1]), Vec::new(), Vec::new())),
            )
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        timeout(Duration::from_secs(10), handle.wait_until_initialized()).await.unwrap().unwrap();
        let hash = handle.info_hash().as_string();
        remember_saved(&hash, &[0]);

        let only = wanted_files(&hash, Some(1));
        select_files(&session, &handle, &only).await.unwrap();
        let selected = handle.only_files().unwrap_or_default();

        forget_saved(&hash, &[0]);
        let _ = session.delete(TorrentIdOrHash::Hash(handle.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(selected.contains(&0));
        assert!(selected.contains(&1));
    }

    #[tokio::test]
    async fn acquire_handle_preserves_saved_torrent_when_new_tracker_requested() {
        let dir = std::env::temp_dir().join(format!("vayra-preserve-saved-{}", std::process::id()));
        let content = dir.join("saved-pack");
        std::fs::create_dir_all(&content).unwrap();
        std::fs::write(content.join("saved_e01.mkv"), vec![9u8; 64 * 1024]).unwrap();
        let options = librqbit::CreateTorrentOptions {
            name: None,
            trackers: Vec::new(),
            piece_length: Some(16 * 1024),
        };
        let torrent = librqbit::create_torrent(&content, options, &librqbit::spawn_utils::BlockingSpawner::new(1))
            .await
            .unwrap()
            .as_bytes()
            .unwrap();
        let session = new_session(&dir, false, false, false).await.unwrap();
        let handle = session
            .add_torrent(
                AddTorrent::from_bytes(torrent),
                Some(add_opts(true, Some(vec![0]), vec!["http://127.0.0.1:9/tr1".into()], Vec::new())),
            )
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        timeout(Duration::from_secs(10), handle.wait_until_initialized()).await.unwrap().unwrap();
        let hash = handle.info_hash().as_string();
        let magnet = build_magnet(&hash);
        remember_saved(&hash, &[0]);

        let reused = acquire_handle(
            &session,
            &magnet,
            true,
            Some(vec![0]),
            vec!["http://127.0.0.1:9/tr2".into()],
        )
        .await
        .unwrap();

        let same_instance = Arc::ptr_eq(&handle, &reused);
        forget_saved(&hash, &[0]);
        let _ = session.delete(TorrentIdOrHash::Hash(reused.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(same_instance, "saved torrent handle must be reused instead of deleted/recreated");
    }

    #[tokio::test]
    async fn remove_or_narrow_keeps_saved_files_intact_instead_of_deleting() {
        let dir = std::env::temp_dir().join(format!("vayra-narrow-saved-{}", std::process::id()));
        let content = dir.join("narrow-pack");
        std::fs::create_dir_all(&content).unwrap();
        std::fs::write(content.join("narrow_e01.mkv"), vec![7u8; 64 * 1024]).unwrap();
        std::fs::write(content.join("narrow_e02.mkv"), vec![8u8; 64 * 1024]).unwrap();
        let options = librqbit::CreateTorrentOptions {
            name: None,
            trackers: Vec::new(),
            piece_length: Some(16 * 1024),
        };
        let torrent = librqbit::create_torrent(&content, options, &librqbit::spawn_utils::BlockingSpawner::new(1))
            .await
            .unwrap()
            .as_bytes()
            .unwrap();
        let session = new_session(&dir, false, false, false).await.unwrap();
        let handle = session
            .add_torrent(
                AddTorrent::from_bytes(torrent),
                Some(add_opts(true, Some(vec![0, 1]), Vec::new(), Vec::new())),
            )
            .await
            .unwrap()
            .into_handle()
            .unwrap();
        timeout(Duration::from_secs(10), handle.wait_until_initialized()).await.unwrap().unwrap();
        let hash = handle.info_hash().as_string();
        remember_saved(&hash, &[0]);

        let deleted = remove_or_narrow(&session, &hash, false).await.unwrap();
        let still_present = session.get(TorrentIdOrHash::Hash(handle.info_hash()));
        let selected = still_present.as_ref().and_then(|h| h.only_files()).unwrap_or_default();

        forget_saved(&hash, &[0]);
        let _ = session.delete(TorrentIdOrHash::Hash(handle.info_hash()), false).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!deleted, "torrent holding saved files must not be deleted");
        assert!(still_present.is_some());
        assert!(selected.contains(&0));
        assert!(!selected.contains(&1));
    }

    #[tokio::test]
    async fn upload_limit_kbps_converts_safely_and_updates_session_ratelimit() {
        assert_eq!(upload_bps_from_kbps(None), None);
        assert_eq!(upload_bps_from_kbps(Some(0)), None);
        assert_eq!(upload_bps_from_kbps(Some(500)).map(|v| v.get()), Some(512_000));
        assert_eq!(upload_bps_from_kbps(Some(u64::MAX)).map(|v| v.get()), Some(u32::MAX));

        let dir = std::env::temp_dir().join(format!("vayra-uplimit-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let session = new_session_with_limits(&dir, false, false, false, Some(250)).await.unwrap();
        assert_eq!(session.ratelimits.get_upload_bps().map(|v| v.get()), Some(256_000));
        session.ratelimits.set_upload_bps(upload_bps_from_kbps(Some(1024)));
        assert_eq!(session.ratelimits.get_upload_bps().map(|v| v.get()), Some(1_048_576));
        session.ratelimits.set_upload_bps(upload_bps_from_kbps(Some(0)));
        assert_eq!(session.ratelimits.get_upload_bps(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Real swarm download with the production peer options, on a throwaway session.
    /// Needs the network: `cargo test --lib real_swarm_download -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn real_swarm_download_makes_progress() {
        const MAGNET: &str = "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel";
        crate::app_log::init_tracing();
        let dir = std::env::temp_dir().join(format!("vayra-swarm-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let session = new_session(&dir, false, true, false).await.unwrap();
        let log = peer_log::spawn(session.clone());
        let handle = timeout(
            Duration::from_secs(90),
            session.add_torrent(AddTorrent::from_url(MAGNET), Some(add_opts(false, None, Vec::new(), Vec::new()))),
        )
        .await
        .expect("metadata timed out")
        .unwrap()
        .into_handle()
        .unwrap();
        let mut progressed = 0;
        for _ in 0..90 {
            tokio::time::sleep(Duration::from_secs(1)).await;
            progressed = handle.stats().progress_bytes;
            if progressed >= 4 * 1024 * 1024 {
                break;
            }
        }
        let st = handle.stats();
        eprintln!("[swarm-test] progress={progressed} total={} state={:?} files={:?}", st.total_bytes, st.state, st.file_progress);
        log.abort();
        let _ = session.delete(TorrentIdOrHash::Hash(handle.info_hash()), true).await;
        let _ = std::fs::remove_dir_all(&dir);
        assert!(progressed > 0, "no bytes downloaded in 90s");
    }
}
