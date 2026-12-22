/** All inputs must use the same time unit. A missing duration never implies completion. */
export const FINISHED_RATIO = 0.9;

export function viewingProgress(position: number, duration: number, ended = false) {
  const valid = Number.isFinite(position) && position > 0;
  const ratio = valid && Number.isFinite(duration) && duration > 0 ? Math.min(1, position / duration) : 0;
  const finished = ended || ratio >= FINISHED_RATIO;
  return { ratio, finished, resume: valid && !finished ? position : 0 };
}

/** Count elapsed playback, excluding seeks, backward jumps and suspended clocks. */
export function playedSeconds(delta: number, elapsed: number, rate = 1): number {
  if (!(elapsed > 0 && elapsed <= 5 && delta > 0 && rate > 0)) return 0;
  const seconds = delta / rate;
  return seconds > elapsed + 0.75 ? 0 : Math.min(seconds, elapsed);
}
