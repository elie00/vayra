/** All inputs must use the same time unit. A missing duration never implies completion. */
export const FINISHED_RATIO = 0.9;

export function viewingProgress(position: number, duration: number, ended = false) {
  const valid = Number.isFinite(position) && position > 0;
  const ratio = valid && Number.isFinite(duration) && duration > 0 ? Math.min(1, position / duration) : 0;
  const finished = ended || ratio >= FINISHED_RATIO;
  return { ratio, finished, resume: valid && !finished ? position : 0 };
}
