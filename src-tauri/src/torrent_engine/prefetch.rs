//! Resuming a torrent stream mid-file: mpv reads the header, then the index at the
//! end of the file (MKV cues, MP4 moov), then the resume point, each request waiting
//! for the one before. Reading the end and the resume point at once lets librqbit
//! fetch their pieces alongside the header.

use std::collections::HashMap;
use std::io::SeekFrom;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::task::AbortHandle;

const MIB: u64 = 1024 * 1024;
/// Where MKV cues and an MP4 moov written last sit.
const TAIL: u64 = 8 * MIB;
/// The start of the next episode: enough for its header and its first minute.
const HEAD: u64 = 32 * MIB;
/// Around the resume point: its position in bytes is only estimated from the time.
const WINDOW: u64 = 16 * MIB;
/// A reader gives up after this, so a dead swarm does not keep it alive.
const READ_FOR: Duration = Duration::from_secs(180);

/// The byte ranges to read ahead: the end of the file, and a window around the
/// resume point estimated from its share of the running time.
pub fn ranges(file_len: u64, start_sec: f64, duration_sec: f64) -> Vec<(u64, u64)> {
    if file_len == 0 {
        return Vec::new();
    }
    let tail = file_len.saturating_sub(TAIL);
    let mut out = vec![(tail, file_len - tail)];
    if start_sec > 0.0 && duration_sec > 0.0 && start_sec < duration_sec {
        let at = (file_len as f64 * start_sec / duration_sec) as u64;
        let from = at.saturating_sub(WINDOW / 4);
        if from + WINDOW <= tail {
            out.push((from, WINDOW));
        }
    }
    out
}

/// mpv can request an MKV subtitle refresh 11 seconds before its video seek.
/// Fetch a bounded second window in parallel only when that offset falls
/// outside both the initial 4 MiB header and the normal resume window.
pub fn playback_ranges(len: u64, start: f64, duration: f64, subtitles: bool) -> Vec<(u64, u64)> {
    let mut out = ranges(len, start, duration);
    if subtitles && start > 11.0 {
        if let Some(&(resume, _)) = out.get(1) {
            let at = (len as f64 * (start - 11.0) / duration) as u64;
            if at >= 4 * MIB && at < resume {
                let from = at.saturating_sub(2 * MIB).max(4 * MIB);
                out.push((from, (resume - from).min(8 * MIB)));
            }
        }
    }
    out
}

/// The start of a file and its end, for an episode prepared before it plays.
pub fn head_ranges(file_len: u64) -> Vec<(u64, u64)> {
    let head = HEAD.min(file_len);
    let mut out = vec![(0, head)];
    let tail = file_len.saturating_sub(TAIL).max(head);
    if tail < file_len {
        out.push((tail, file_len - tail));
    }
    out.retain(|&(_, len)| len > 0);
    out
}

/// Immediate start-of-playback ranges: container header + first GOP (4 MiB) and
/// tail index (8 MiB, MKV cues / MP4 moov), kicked off as soon as a file is
/// selected so pieces arrive while mpv is initializing.
pub fn play_start_ranges(file_len: u64) -> Vec<(u64, u64)> {
    if file_len == 0 {
        return Vec::new();
    }
    let head = (4 * MIB).min(file_len);
    let mut out = vec![(0, head)];
    let tail = file_len.saturating_sub(TAIL).max(head);
    if tail < file_len {
        out.push((tail, file_len - tail));
    }
    out.retain(|&(_, len)| len > 0);
    out
}

#[derive(Clone)]
struct ActiveTask {
    id: u64,
    file_idx: usize,
    from: u64,
    len: u64,
    abort: AbortHandle,
}

fn active_tasks() -> &'static Mutex<HashMap<String, Vec<ActiveTask>>> {
    static S: OnceLock<Mutex<HashMap<String, Vec<ActiveTask>>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

static NEXT_TASK_ID: AtomicU64 = AtomicU64::new(1);

fn lock_active() -> std::sync::MutexGuard<'static, HashMap<String, Vec<ActiveTask>>> {
    active_tasks().lock().unwrap_or_else(|e| e.into_inner())
}

fn normalize_key(info_hash: &str) -> String {
    info_hash.trim().to_ascii_lowercase()
}

fn ranges_overlap(a_from: u64, a_len: u64, b_from: u64, b_len: u64) -> bool {
    let a_end = a_from.saturating_add(a_len);
    let b_end = b_from.saturating_add(b_len);
    a_from < b_end && b_from < a_end
}

fn range_covers(outer_from: u64, outer_len: u64, inner_from: u64, inner_len: u64) -> bool {
    outer_from <= inner_from
        && outer_from.saturating_add(outer_len) >= inner_from.saturating_add(inner_len)
}

/// Merge overlapping or adjacent byte ranges and drop zero-length entries.
pub fn normalize_ranges(ranges: Vec<(u64, u64)>) -> Vec<(u64, u64)> {
    let mut non_empty: Vec<(u64, u64)> = ranges.into_iter().filter(|&(_, len)| len > 0).collect();
    if non_empty.is_empty() {
        return non_empty;
    }
    non_empty.sort_by_key(|&(from, len)| (from, len));
    let mut merged: Vec<(u64, u64)> = Vec::with_capacity(non_empty.len());
    for (from, len) in non_empty {
        if let Some((last_from, last_len)) = merged.last_mut() {
            let last_end = last_from.saturating_add(*last_len);
            if from <= last_end {
                let end = last_end.max(from.saturating_add(len));
                *last_len = end.saturating_sub(*last_from);
                continue;
            }
        }
        merged.push((from, len));
    }
    merged
}

struct TaskCleanup {
    key: String,
    id: u64,
}

impl Drop for TaskCleanup {
    fn drop(&mut self) {
        let mut map = lock_active();
        if let Some(list) = map.get_mut(&self.key) {
            list.retain(|t| t.id != self.id);
            if list.is_empty() {
                map.remove(&self.key);
            }
        }
    }
}

/// Cancel all active background prefetch readers for `info_hash`.
pub fn cancel(info_hash: &str) {
    let key = normalize_key(info_hash);
    let removed = lock_active().remove(&key);
    if let Some(tasks) = removed {
        for task in tasks {
            task.abort.abort();
        }
    }
}

/// Cancel all active background prefetch readers across every torrent.
pub fn cancel_all() {
    let drained: Vec<ActiveTask> = {
        let mut map = lock_active();
        map.drain().flat_map(|(_, v)| v).collect()
    };
    for task in drained {
        task.abort.abort();
    }
}

fn plan_and_register<F, Fut>(
    info_hash: &str,
    file_idx: usize,
    ranges: Vec<(u64, u64)>,
    spawn_fn: F,
) where
    F: Fn(u64, u64, TaskCleanup) -> Fut,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    let ranges = normalize_ranges(ranges);
    if ranges.is_empty() {
        return;
    }
    let key = normalize_key(info_hash);
    let mut to_abort: Vec<AbortHandle> = Vec::new();
    let mut to_spawn: Vec<(u64, u64, u64)> = Vec::new();

    {
        let mut map = lock_active();
        let entry = map.entry(key.clone()).or_default();

        // Stream switch on the same torrent: cancel all prior file's readers.
        if entry.iter().any(|t| t.file_idx != file_idx) {
            for t in entry.drain(..) {
                to_abort.push(t.abort);
            }
        }

        for (from, len) in ranges {
            // If an active reader already covers this exact/sub range, don't duplicate it.
            if entry.iter().any(|t| range_covers(t.from, t.len, from, len)) {
                continue;
            }
            // Cancel any partially overlapping older reader before starting the new wider/shifted one.
            let mut i = 0;
            while i < entry.len() {
                if ranges_overlap(entry[i].from, entry[i].len, from, len) {
                    let old = entry.swap_remove(i);
                    to_abort.push(old.abort);
                } else {
                    i += 1;
                }
            }
            let id = NEXT_TASK_ID.fetch_add(1, Ordering::Relaxed);
            to_spawn.push((id, from, len));
        }

        for &(id, from, len) in &to_spawn {
            let cleanup = TaskCleanup { key: key.clone(), id };
            let handle = tokio::spawn(spawn_fn(from, len, cleanup));
            entry.push(ActiveTask {
                id,
                file_idx,
                from,
                len,
                abort: handle.abort_handle(),
            });
        }
        if entry.is_empty() {
            map.remove(&key);
        }
    }

    for abort in to_abort {
        abort.abort();
    }
}

/// Read those ranges in the background, so librqbit fetches their pieces now.
/// Cancels prior tasks on stream switch and avoids duplicate overlapping readers.
pub fn start(handle: Arc<librqbit::ManagedTorrent>, file_idx: usize, ranges: Vec<(u64, u64)>) {
    let info_hash = handle.info_hash().as_string();
    plan_and_register(&info_hash, file_idx, ranges, move |from, len, cleanup| {
        let handle = handle.clone();
        async move {
            let _cleanup = cleanup;
            read_range(handle, file_idx, from, len).await;
        }
    });
}

/// Read those ranges at once and return when all are read, or have given up.
pub async fn read_all(handle: Arc<librqbit::ManagedTorrent>, file_idx: usize, ranges: Vec<(u64, u64)>) {
    let ranges = normalize_ranges(ranges);
    futures_util::future::join_all(
        ranges
            .into_iter()
            .map(|(from, len)| read_range(handle.clone(), file_idx, from, len)),
    )
    .await;
}

async fn read_range(handle: Arc<librqbit::ManagedTorrent>, file_idx: usize, from: u64, len: u64) {
    let Ok(mut stream) = handle.stream(file_idx).await else { return };
    if stream.seek(SeekFrom::Start(from)).await.is_err() {
        return;
    }
    let mut buf = vec![0u8; 256 * 1024];
    let mut left = len;
    let _ = tokio::time::timeout(READ_FOR, async {
        while left > 0 {
            let want = left.min(buf.len() as u64) as usize;
            match stream.read(&mut buf[..want]).await {
                Ok(0) | Err(_) => break,
                Ok(n) => left -= n as u64,
            }
        }
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::{head_ranges, ranges};

    const MIB: u64 = 1024 * 1024;

    #[test]
    fn reads_the_end_of_the_file_and_around_the_resume_point() {
        // An 8.3 GB episode of 55 minutes resumed at 30 minutes.
        let len = 8_300 * MIB;
        let r = ranges(len, 1800.0, 3300.0);
        assert_eq!(r[0], (len - 8 * MIB, 8 * MIB));
        let at = (len as f64 * 1800.0 / 3300.0) as u64;
        assert_eq!(r[1], (at - 4 * MIB, 16 * MIB));
        assert_eq!(r.len(), 2);
    }

    #[test]
    fn prefetches_subtitle_preroll_only_when_not_already_covered() {
        let len = 6656 * MIB;
        let base = ranges(len, 28.737, 3599.137);
        let hinted = super::playback_ranges(len, 28.737, 3599.137, true);
        let offset = (len as f64 * 17.737 / 3599.137) as u64;
        assert_eq!(&hinted[..2], &base);
        assert!(hinted[2].0 <= offset && offset < hinted[2].0 + hinted[2].1);
        assert!(hinted[2].1 <= 8 * MIB);
        assert_eq!(super::playback_ranges(len, 28.737, 3599.137, false), base);
        for (start, duration) in [(0.0, 3600.0), (12.0, 3600.0), (28.0, 0.0), (3601.0, 3600.0)] {
            assert_eq!(super::playback_ranges(len, start, duration, true), ranges(len, start, duration));
        }
    }

    #[test]
    fn reads_only_the_end_from_the_start_or_without_a_running_time() {
        assert_eq!(ranges(100 * MIB, 0.0, 3300.0), vec![(92 * MIB, 8 * MIB)]);
        assert_eq!(ranges(100 * MIB, 1800.0, 0.0), vec![(92 * MIB, 8 * MIB)]);
        assert_eq!(ranges(4 * MIB, 0.0, 0.0), vec![(0, 4 * MIB)]);
        assert!(ranges(0, 10.0, 100.0).is_empty());
    }

    #[test]
    fn does_not_read_the_end_twice_near_it() {
        let len = 100 * MIB;
        assert_eq!(ranges(len, 3290.0, 3300.0), vec![(92 * MIB, 8 * MIB)]);
    }

    #[test]
    fn reads_the_start_and_the_end_of_the_next_episode() {
        let len = 1_500 * MIB;
        assert_eq!(head_ranges(len), vec![(0, 32 * MIB), (len - 8 * MIB, 8 * MIB)]);
        assert_eq!(head_ranges(20 * MIB), vec![(0, 20 * MIB)]);
        assert_eq!(head_ranges(36 * MIB), vec![(0, 32 * MIB), (32 * MIB, 4 * MIB)]);
        assert!(head_ranges(0).is_empty());
    }

    #[test]
    fn primes_header_and_tail_for_immediate_playback_start() {
        let len = 1_500 * MIB;
        assert_eq!(super::play_start_ranges(len), vec![(0, 4 * MIB), (len - 8 * MIB, 8 * MIB)]);
        assert_eq!(super::play_start_ranges(6 * MIB), vec![(0, 4 * MIB), (4 * MIB, 2 * MIB)]);
        assert_eq!(super::play_start_ranges(2 * MIB), vec![(0, 2 * MIB)]);
        assert!(super::play_start_ranges(0).is_empty());
    }

    #[test]
    fn normalizes_and_merges_overlapping_ranges() {
        assert_eq!(
            super::normalize_ranges(vec![(100, 50), (120, 80), (200, 10), (0, 0), (500, 20)]),
            vec![(100, 110), (500, 20)]
        );
    }

    #[tokio::test]
    async fn avoids_duplicate_readers_and_cancels_on_switch_and_cancel() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let hash = "bbbb000000000000000000000000000000000001";
        let spawned = Arc::new(AtomicUsize::new(0));
        let dropped = Arc::new(AtomicUsize::new(0));

        struct DropCounter(Arc<AtomicUsize>);
        impl Drop for DropCounter {
            fn drop(&mut self) {
                self.0.fetch_add(1, Ordering::SeqCst);
            }
        }

        let make_spawn = |spawned: Arc<AtomicUsize>, dropped: Arc<AtomicUsize>| {
            move |_from: u64, _len: u64, cleanup: super::TaskCleanup| {
                spawned.fetch_add(1, Ordering::SeqCst);
                let dc = DropCounter(dropped.clone());
                async move {
                    let _cleanup = cleanup;
                    let _dc = dc;
                    std::future::pending::<()>().await;
                }
            }
        };

        // Start head + tail on file 0 -> spawns 2 tasks.
        super::plan_and_register(hash, 0, vec![(0, 4096), (9000, 1000)], make_spawn(spawned.clone(), dropped.clone()));
        assert_eq!(spawned.load(Ordering::SeqCst), 2);

        // Requesting the same tail range on the same file_idx must NOT spawn a duplicate reader.
        super::plan_and_register(hash, 0, vec![(9000, 1000)], make_spawn(spawned.clone(), dropped.clone()));
        assert_eq!(spawned.load(Ordering::SeqCst), 2);

        // Switching to file 1 must cancel both prior tasks from file 0.
        super::plan_and_register(hash, 1, vec![(0, 4096)], make_spawn(spawned.clone(), dropped.clone()));
        tokio::task::yield_now().await;
        assert_eq!(spawned.load(Ordering::SeqCst), 3);
        assert_eq!(dropped.load(Ordering::SeqCst), 2);

        // Cancelling by info_hash aborts the active file 1 task.
        super::cancel(hash);
        tokio::task::yield_now().await;
        assert_eq!(dropped.load(Ordering::SeqCst), 3);
    }
}
