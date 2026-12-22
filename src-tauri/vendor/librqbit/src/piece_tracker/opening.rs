// VAYRA modification to librqbit 9.0.1. Only used when a stream actually
// blocks on a large file's header or index. All state lives under the existing
// torrent lock. The ordinary disk, piece verification and wakeup path is shared.
use super::{PeerHandle, PieceTracker};
use librqbit_core::lengths::{ChunkInfo, ValidPieceIndex};
use std::time::{Duration, Instant};

const MIB: u64 = 1024 * 1024;
// A new peer can hold just four blocks. Increase its window only when it
// returns data. The peer's negotiated reqq and rate limits still apply.
fn opening_window(delivered: u32) -> usize {
    match delivered {
        0 => 4,
        1..=3 => 16,
        4..=15 => 32,
        16..=39 => 64,
        _ => 80,
    }
}

// Only hedge once all the blocks of this piece have a first request. Give
// productive peers the first chance to rescue stragglers and exponentially
// back off if the swarm itself is slow.
const RETRY: Duration = Duration::from_millis(100);
const MAX_BACKOFF: Duration = Duration::from_secs(2);
const UNPROVEN_RETRY: Duration = Duration::from_millis(500);

pub(crate) enum Work {
    Piece(ValidPieceIndex),
    Block(ChunkInfo),
    Wait,
}

#[derive(Clone, Copy)]
enum Slot {
    Free,
    Requested(PeerHandle, Instant, Duration),
    // Claim *before* disk I/O. A late reply cannot overwrite a block, including
    // while the completed piece is being verified outside the torrent lock.
    Claimed,
}

pub(super) struct OpeningPiece {
    pub(super) index: ValidPieceIndex,
    pub(super) started: Instant,
    blocks: Vec<(ChunkInfo, Slot)>,
    claimed: usize,
    // Blocks before this cursor are claimed and can never be released.
    first_pending: usize,
}

impl PieceTracker {
    pub(crate) fn prioritize_opening(&mut self, offset: u64, len: u64, pos: u64) -> bool {
        let lengths = *self.chunks.get_lengths();
        if len < 32 * MIB
            || pos >= len
            || !(MIB..=16 * MIB).contains(&(lengths.default_piece_length() as u64))
        {
            return false;
        }
        let mut added = false;
        // A tail reader can arrive before the first read at offset zero. In
        // either order start with the actual header and final file piece,
        // even when an 8 MiB tail request straddles the previous piece.
        if pos != 0 && len - pos > 8 * MIB {
            return false;
        }
        // One large piece can be only a few seconds of high-bitrate video.
        // Fetch the next pieces after the header and index for uninterrupted playback.
        let stride = u64::from(lengths.default_piece_length());
        let cold = lengths
            .compute_current_piece(0, offset)
            .is_some_and(|p| !self.chunks.is_piece_have(p.id));
        let next = [stride, 2 * stride]
            .into_iter()
            .filter(|&at| cold && at < len && at <= 16 * MIB);
        for at in [0, len - 1].into_iter().chain(next) {
            let Some(current) = lengths.compute_current_piece(at, offset) else {
                continue;
            };
            let index = current.id;
            if self.opening.len() >= 4
                || self.chunks.is_piece_have(index)
                || !self.chunks.get_selected_pieces()[index.get_usize()]
                || self.inflight.contains_key(&index)
                || self.is_opening(index)
            {
                continue;
            }
            self.chunks.reserve_needed_piece(index);
            self.opening.push(OpeningPiece {
                index,
                started: Instant::now(),
                claimed: 0,
                first_pending: 0,
                blocks: lengths
                    .iter_chunk_infos(index)
                    .map(|c| (c, Slot::Free))
                    .collect(),
            });
            added = true;
        }
        added
    }

    pub(crate) fn is_opening(&self, index: ValidPieceIndex) -> bool {
        self.opening.iter().any(|p| p.index == index)
    }

    pub(crate) fn opening_work(
        &mut self,
        peer: PeerHandle,
        outstanding: usize,
        delivered: u32,
        has: impl Fn(ValidPieceIndex) -> bool,
        already_requested: impl Fn(&ChunkInfo) -> bool,
        now: Instant,
    ) -> Option<Work> {
        let mut waiting = false;
        for piece in &mut self.opening {
            if !has(piece.index) {
                continue;
            }
            waiting = true;
            if outstanding >= opening_window(delivered) {
                return Some(Work::Wait);
            }
            // A handful of stragglers can hold the whole verified piece back.
            // Give proven peers an earlier rescue window near completion,
            // without multiplying requests across the entire piece.
            let finishing = delivered >= 32 && piece.claimed * 8 >= piece.blocks.len() * 7;
            let mut retry = None;
            for (chunk, slot) in &mut piece.blocks[piece.first_pending..] {
                match *slot {
                    Slot::Free if !already_requested(chunk) => {
                        *slot = Slot::Requested(peer, now, RETRY);
                        return Some(Work::Block(*chunk));
                    }
                    Slot::Requested(other, sent, delay)
                        if other != peer
                            && retry.is_none()
                            && now.saturating_duration_since(sent)
                                >= if finishing && delay <= RETRY * 4 {
                                    delay / 2
                                } else if delivered >= 4 {
                                    delay
                                } else {
                                    delay.max(UNPROVEN_RETRY)
                                }
                            && !already_requested(chunk) =>
                    {
                        retry = Some((*chunk, slot, delay));
                    }
                    _ => {}
                }
            }
            // Recover a stalled opening block before starting the next piece.
            // Keep the original request live. Either response may win, once.
            if let Some((chunk, slot, delay)) = retry {
                *slot = Slot::Requested(peer, now, (delay * 2).min(MAX_BACKOFF));
                return Some(Work::Block(chunk));
            }
        }
        waiting.then_some(Work::Wait)
    }

    pub(super) fn release_opening(&mut self, peer: PeerHandle) {
        for piece in &mut self.opening {
            for (_, slot) in &mut piece.blocks {
                if matches!(*slot, Slot::Requested(owner, _, _) if owner == peer) {
                    *slot = Slot::Free;
                }
            }
        }
    }

    pub(crate) fn claim_opening_block(&mut self, chunk: &ChunkInfo) -> bool {
        let Some(piece) = self
            .opening
            .iter_mut()
            .find(|p| p.index == chunk.piece_index)
        else {
            return false;
        };
        let Some((_, slot)) = piece.blocks.get_mut(chunk.chunk_index as usize) else {
            return false;
        };
        if !matches!(slot, Slot::Requested(..)) {
            return false;
        }
        *slot = Slot::Claimed;
        piece.claimed += 1;
        while matches!(
            piece.blocks.get(piece.first_pending),
            Some((_, Slot::Claimed))
        ) {
            piece.first_pending += 1;
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{bitv::BitV, chunk_tracker::ChunkTracker, file_info::FileInfo, type_aliases::BF};
    use librqbit_core::lengths::Lengths;

    const SIZE: u64 = 47 * MIB + 123;
    fn tracker() -> PieceTracker {
        let lengths = Lengths::new(SIZE, 8 * MIB as u32).unwrap();
        let have = BF::from_boxed_slice(vec![0].into_boxed_slice());
        let selected = BF::from_boxed_slice(vec![0xfc].into_boxed_slice());
        let files = vec![FileInfo {
            relative_filename: "test.mkv".into(),
            offset_in_torrent: 0,
            len: SIZE,
            piece_range: 0..6,
            attrs: Default::default(),
        }];
        PieceTracker::new(ChunkTracker::new(have.into_dyn(), selected, lengths, &files).unwrap())
    }

    fn peer(port: u16) -> PeerHandle {
        ([127, 0, 0, 1], port).into()
    }

    fn get_block(t: &mut PieceTracker, port: u16, now: Instant) -> ChunkInfo {
        let Some(Work::Block(c)) = t.opening_work(peer(port), 0, 8, |_| true, |_| false, now)
        else {
            panic!("no block")
        };
        c
    }

    #[test]
    fn header_is_split_and_only_final_piece_is_prioritized_for_index() {
        let mut t = tracker();
        let now = Instant::now();
        assert!(!t.prioritize_opening(0, SIZE, 12 * MIB));
        assert!(t.prioritize_opening(0, SIZE, SIZE - 8 * MIB));
        assert!(!t.prioritize_opening(0, SIZE, 0));
        assert_eq!(
            t.opening.iter().map(|p| p.index.get()).collect::<Vec<_>>(),
            [0, 5, 1, 2]
        );
        let one = get_block(&mut t, 1, now);
        let two = get_block(&mut t, 2, now);
        assert_eq!(one.piece_index, two.piece_index);
        assert_ne!(one.chunk_index, two.chunk_index);
        assert!(matches!(
            t.opening_work(peer(2), opening_window(8), 8, |_| true, |_| false, now),
            Some(Work::Wait)
        ));
        assert!(
            t.opening_work(peer(2), 0, 8, |_| false, |_| false, now)
                .is_none()
        );
        let Some(Work::Block(tail)) =
            t.opening_work(peer(3), 0, 8, |p| p.get() == 5, |_| false, now)
        else {
            panic!()
        };
        assert_eq!(tail.piece_index.get(), 5);
        assert_eq!(t.opening[1].blocks.last().unwrap().0.size, 123);
    }

    #[test]
    fn retries_missing_blocks_only_and_late_data_cannot_overwrite() {
        let mut t = tracker();
        let now = Instant::now();
        t.prioritize_opening(0, SIZE, 0);
        let slow = get_block(&mut t, 1, now);
        let total: usize = t.opening.iter().map(|piece| piece.blocks.len()).sum();
        for _ in 1..total {
            let other = get_block(&mut t, 2, now);
            assert!(t.claim_opening_block(&other));
        }
        assert!(matches!(
            t.opening_work(peer(2), 0, 8, |_| true, |_| false, now),
            Some(Work::Wait)
        ));
        assert!(matches!(
            t.opening_work(peer(1), 0, 8, |_| true, |_| false, now + RETRY),
            Some(Work::Wait)
        ));
        assert_eq!(get_block(&mut t, 2, now + RETRY), slow);
        assert!(matches!(
            t.opening_work(peer(3), 0, 8, |_| true, |_| false, now + RETRY + RETRY),
            Some(Work::Wait)
        ));
        assert!(t.claim_opening_block(&slow));
        assert!(!t.claim_opening_block(&slow));
        assert!(t.take_inflight(slow.piece_index).is_some());
        assert!(!t.chunks.is_piece_have(slow.piece_index));
        assert!(!t.prioritize_opening(0, SIZE, 0));
        t.mark_piece_hash_ok(slow.piece_index);
        assert!(t.chunks.is_piece_have(slow.piece_index));
        assert!(!t.prioritize_opening(0, SIZE, 0));
    }

    #[test]
    fn peers_earn_more_opening_blocks_as_data_arrives() {
        let mut t = tracker();
        let now = Instant::now();
        t.prioritize_opening(0, SIZE, 0);
        for (delivered, limit) in [(0, 4), (1, 16), (4, 32), (16, 64), (40, 80), (u32::MAX, 80)] {
            assert!(matches!(
                t.opening_work(peer(1), limit, delivered, |_| true, |_| false, now),
                Some(Work::Wait)
            ));
            assert!(matches!(
                t.opening_work(peer(1), limit - 1, delivered, |_| true, |_| false, now),
                Some(Work::Block(_))
            ));
        }
    }

    #[test]
    fn only_a_proven_peer_can_rescue_the_last_eighth_early() {
        let mut t = tracker();
        let now = Instant::now();
        t.prioritize_opening(0, SIZE, 0);
        let size = t.opening[0].blocks.len();
        let chunks: Vec<_> = (0..size).map(|_| get_block(&mut t, 1, now)).collect();
        let has = |index| index == chunks[0].piece_index;
        let early = now + RETRY / 2;
        let last = size * 7 / 8;
        for chunk in &chunks[1..last] {
            assert!(t.claim_opening_block(chunk));
        }
        assert_eq!(t.opening[0].first_pending, 0);
        assert!(matches!(
            t.opening_work(peer(2), 0, 32, has, |_| false, early),
            Some(Work::Wait)
        ));
        assert!(t.claim_opening_block(&chunks[0]));
        assert_eq!(t.opening[0].first_pending, last);
        assert!(matches!(
            t.opening_work(peer(2), 0, 31, has, |_| false, early),
            Some(Work::Wait)
        ));
        assert!(matches!(
            t.opening_work(peer(2), 0, 32, has, |_| false, early),
            Some(Work::Block(c)) if c == chunks[last]
        ));
        assert!(t.claim_opening_block(&chunks[last]));
        assert!(!t.claim_opening_block(&chunks[last]));
        assert_eq!(t.opening[0].claimed, last + 1);
        t.release_opening(peer(1));
        assert_eq!(get_block(&mut t, 3, early), chunks[last + 1]);
    }

    #[test]
    fn retries_favor_responsive_peers_but_still_work_on_a_slow_swarm() {
        let mut t = tracker();
        let now = Instant::now();
        t.prioritize_opening(0, SIZE, 0);
        let missing = get_block(&mut t, 1, now);
        let has = |p| p == missing.piece_index;
        let mut attempt = |port, delivered, elapsed| {
            t.opening_work(
                peer(port),
                0,
                delivered,
                has,
                |c| *c != missing,
                now + elapsed,
            )
        };
        assert!(matches!(attempt(2, 0, RETRY), Some(Work::Wait)));
        assert!(matches!(attempt(2,0,UNPROVEN_RETRY), Some(Work::Block(c)) if c == missing));
        assert!(matches!(
            attempt(3, 10, UNPROVEN_RETRY + RETRY),
            Some(Work::Wait)
        ));
        assert!(
            matches!(attempt(3,10,UNPROVEN_RETRY + 2 * RETRY), Some(Work::Block(c)) if c == missing)
        );
        assert!(t.claim_opening_block(&missing));
        assert!(!t.claim_opening_block(&missing));
    }

    #[test]
    fn disconnect_releases_only_missing_blocks_and_bad_piece_requeues() {
        let mut t = tracker();
        let now = Instant::now();
        t.prioritize_opening(0, SIZE, 0);
        let done = get_block(&mut t, 1, now);
        let pending = get_block(&mut t, 1, now);
        assert!(t.claim_opening_block(&done));
        t.release_pieces_owned_by(peer(1));
        assert_eq!(get_block(&mut t, 2, now), pending);
        assert!(!t.claim_opening_block(&done));
        t.mark_piece_hash_failed(done.piece_index);
        assert!(!t.chunks.is_piece_have(done.piece_index));
        assert!(t.prioritize_opening(0, SIZE, 0));
        assert_eq!(get_block(&mut t, 2, now).piece_index.get(), 5);
        assert!(!t.claim_opening_block(&pending));
    }

    #[test]
    fn opening_respects_episode_offset_and_pause_restores_queue() {
        let mut t = tracker();
        assert!(!t.prioritize_opening(0, 31 * MIB, 0));
        assert!(t.prioritize_opening(9 * MIB, SIZE - 9 * MIB, 0));
        assert!(
            t.opening
                .iter()
                .all(|p| matches!(p.index.get(), 1 | 2 | 3 | 5))
        );
        let chunks = t.into_chunks();
        let mut resumed = PieceTracker::new(chunks);
        assert!(resumed.prioritize_opening(0, SIZE, 0));
        assert_eq!(resumed.opening.len(), 4);
    }
}
