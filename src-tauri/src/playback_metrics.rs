use serde::Serialize;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const RING_CAP: usize = 50;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartupMetric {
    pub engine: String,
    pub cache_state: String,
    pub open_ms: Option<u64>,
    pub first_frame_ms: u64,
    pub peak_memory_mb: Option<u64>,
    pub recorded_at_ms: u64,
}

static METRICS_RING: OnceLock<Mutex<VecDeque<StartupMetric>>> = OnceLock::new();
static SEEN_WARM_LOAD: AtomicBool = AtomicBool::new(false);

fn ring() -> &'static Mutex<VecDeque<StartupMetric>> {
    METRICS_RING.get_or_init(|| Mutex::new(VecDeque::with_capacity(RING_CAP)))
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis().min(u64::MAX as u128) as u64)
        .unwrap_or(0)
}

pub fn record_startup_metric(metric: StartupMetric) {
    let mut guard = ring().lock().unwrap_or_else(|e| e.into_inner());
    if guard.len() >= RING_CAP {
        guard.pop_front();
    }
    guard.push_back(metric);
}

#[tauri::command]
pub fn playback_metrics_snapshot() -> Vec<StartupMetric> {
    let guard = ring().lock().unwrap_or_else(|e| e.into_inner());
    guard.iter().cloned().collect()
}

#[cfg(test)]
fn clear_startup_metrics() {
    let mut guard = ring().lock().unwrap_or_else(|e| e.into_inner());
    guard.clear();
    SEEN_WARM_LOAD.store(false, Ordering::SeqCst);
}

/// Times each load from mpv's `start-file` to its first `playback-restart`, the moment
/// a frame is ready, so the log shows where playback is slow instead of guessing.
#[derive(Default)]
pub struct LoadTimer {
    started: Option<Instant>,
    loaded_ms: Option<u128>,
}

impl LoadTimer {
    pub fn on_start(&mut self, now: Instant) {
        self.started = Some(now);
        self.loaded_ms = None;
    }

    pub fn on_loaded(&mut self, now: Instant) {
        if let Some(start) = self.started {
            self.loaded_ms = Some(now.duration_since(start).as_millis());
        }
    }

    /// The line to log for the first restart after a load; later restarts are seeks.
    pub fn on_restart(&mut self, now: Instant) -> Option<String> {
        let start = self.started.take()?;
        let first_frame_ms = now.duration_since(start).as_millis().min(u64::MAX as u128) as u64;
        let open_ms = self.loaded_ms.take().map(|ms| ms.min(u64::MAX as u128) as u64);
        let peak_mb = peak_memory_mb();
        let was_warm = SEEN_WARM_LOAD.swap(true, Ordering::SeqCst);
        let cache_state = if was_warm { "warm" } else { "cold" };
        record_startup_metric(StartupMetric {
            engine: "mpv".to_string(),
            cache_state: cache_state.to_string(),
            open_ms,
            first_frame_ms,
            peak_memory_mb: peak_mb,
            recorded_at_ms: now_epoch_ms(),
        });
        let loaded = open_ms.map_or("?".to_string(), |ms| ms.to_string());
        let peak = peak_mb.map_or("?".to_string(), |mb| mb.to_string());
        Some(format!(
            "[harbor::mpv] first frame after {} ms (file open after {} ms, {}), peak memory {} MB",
            first_frame_ms,
            loaded,
            cache_state,
            peak
        ))
    }
}

/// The process's peak resident memory since launch.
#[cfg(unix)]
pub fn peak_memory_mb() -> Option<u64> {
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::uninit();
    if unsafe { libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) } != 0 {
        return None;
    }
    let max_rss = unsafe { usage.assume_init() }.ru_maxrss.max(0) as u64;
    // macOS reports bytes, Linux kilobytes.
    let bytes = if cfg!(target_os = "macos") { max_rss } else { max_rss * 1024 };
    Some(bytes / (1024 * 1024))
}

/// The process's peak working set since launch, Windows' counterpart of `ru_maxrss`.
#[cfg(windows)]
pub fn peak_memory_mb() -> Option<u64> {
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::GetCurrentProcess;
    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    // The current-process pseudo handle needs no closing.
    if !unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, size) }.as_bool() {
        return None;
    }
    Some(counters.PeakWorkingSetSize as u64 / (1024 * 1024))
}

#[cfg(not(any(unix, windows)))]
pub fn peak_memory_mb() -> Option<u64> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn reports_the_first_frame_of_a_load() {
        clear_startup_metrics();
        let t0 = Instant::now();
        let mut timer = LoadTimer::default();
        timer.on_start(t0);
        timer.on_loaded(t0 + Duration::from_millis(300));
        let line = timer.on_restart(t0 + Duration::from_millis(1200)).unwrap();
        assert!(line.contains("first frame after 1200 ms (file open after 300 ms"), "{line}");
    }

    #[test]
    fn ring_buffer_tracks_cold_vs_warm_and_caps_at_ring_cap() {
        clear_startup_metrics();
        let t0 = Instant::now();
        let mut timer = LoadTimer::default();
        timer.on_start(t0);
        timer.on_loaded(t0 + Duration::from_millis(120));
        let _ = timer.on_restart(t0 + Duration::from_millis(500)).unwrap();

        timer.on_start(t0 + Duration::from_secs(1));
        timer.on_loaded(t0 + Duration::from_millis(1050));
        let _ = timer.on_restart(t0 + Duration::from_millis(1200)).unwrap();

        let snap = playback_metrics_snapshot();
        assert!(snap.len() >= 2);
        let tail = &snap[snap.len() - 2..];
        assert_eq!(tail[0].cache_state, "cold");
        assert_eq!(tail[0].open_ms, Some(120));
        assert_eq!(tail[0].first_frame_ms, 500);
        assert_eq!(tail[1].cache_state, "warm");
        assert_eq!(tail[1].first_frame_ms, 200);

        for i in 0..(RING_CAP + 15) {
            record_startup_metric(StartupMetric {
                engine: "mpv".into(),
                cache_state: "warm".into(),
                open_ms: Some(10),
                first_frame_ms: i as u64,
                peak_memory_mb: None,
                recorded_at_ms: i as u64,
            });
        }
        let capped = playback_metrics_snapshot();
        assert_eq!(capped.len(), RING_CAP);
        assert_eq!(capped.last().unwrap().first_frame_ms, (RING_CAP + 14) as u64);
    }

    #[test]
    fn ignores_restarts_caused_by_seeks() {
        let t0 = Instant::now();
        let mut timer = LoadTimer::default();
        timer.on_start(t0);
        assert!(timer.on_restart(t0 + Duration::from_millis(500)).is_some());
        assert!(timer.on_restart(t0 + Duration::from_millis(9000)).is_none());
    }

    #[test]
    fn ignores_a_restart_without_a_load() {
        assert!(LoadTimer::default().on_restart(Instant::now()).is_none());
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn measures_some_peak_memory() {
        assert!(peak_memory_mb().unwrap() > 0);
    }
}
