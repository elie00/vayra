import { CONTINUITY_THRESHOLDS } from "./continuity/thresholds";
import { isCompletedPlayback } from "./continuity/state";

/** Playback positions and durations are milliseconds. A missing duration never implies completion. */
export const FINISHED_RATIO = CONTINUITY_THRESHOLDS.COMPLETED_RATIO;

export function viewingProgress(position: number, duration: number, ended = false) {
  const valid = Number.isFinite(position) && position > 0;
  const ratio = valid && Number.isFinite(duration) && duration > 0 ? Math.min(1, position / duration) : 0;
  const finished = isCompletedPlayback(position, duration, ended);
  return { ratio, finished, resume: valid && !finished ? position : 0 };
}

/** Count elapsed playback, excluding seeks, backward jumps and suspended clocks. */
export function playedSeconds(delta: number, elapsed: number, rate = 1): number {
  if (!(elapsed > 0 && elapsed <= 5 && delta > 0 && rate > 0)) return 0;
  const seconds = delta / rate;
  return seconds > elapsed + 0.75 ? 0 : Math.min(seconds, elapsed);
}

/** Offer a bounded replay of already watched footage after a long break. */
export function recapSeconds(positionSec: number, savedAt: number, now = Date.now()): number {
  const hours = (now - savedAt) / 3_600_000;
  if (!savedAt || hours < 6 || positionSec < 60) return 0;
  return Math.min(Math.floor(positionSec / 2), hours >= 168 ? 90 : hours >= 24 ? 45 : 20);
}
