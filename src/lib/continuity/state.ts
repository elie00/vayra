import { CONTINUITY_THRESHOLDS } from "./thresholds";

export type ManualOverride = "watched" | "unwatched" | null;

export type ContinuityInput = {
  positionMs: number;
  durationMs: number;
  ended?: boolean;
  manualOverride?: ManualOverride;
  trackerConfirmed?: boolean;
};

export type ContinuityState = {
  ratio: number;
  started: boolean;
  inProgress: boolean;
  watched: boolean;
  completed: boolean;
  resumeMs: number;
};

export function isStartedPlayback(positionMs: number, durationMs: number): boolean {
  return (
    Number.isFinite(positionMs) &&
    Number.isFinite(durationMs) &&
    positionMs >= CONTINUITY_THRESHOLDS.STARTED_POSITION_MS &&
    durationMs >= CONTINUITY_THRESHOLDS.MIN_TRACKABLE_DURATION_MS
  );
}

export function isCompletedPlayback(
  positionMs: number,
  durationMs: number,
  ended = false,
): boolean {
  if (ended) return true;
  if (
    !Number.isFinite(positionMs) ||
    positionMs <= 0 ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0
  ) {
    return false;
  }
  const ratio = Math.min(1, positionMs / durationMs);
  if (ratio >= CONTINUITY_THRESHOLDS.COMPLETED_RATIO) return true;
  return (
    durationMs >= CONTINUITY_THRESHOLDS.MIN_TRACKABLE_DURATION_MS &&
    durationMs - positionMs <= CONTINUITY_THRESHOLDS.COMPLETED_REMAINING_MS
  );
}

export function evaluateContinuity(input: ContinuityInput): ContinuityState {
  const validPos = Number.isFinite(input.positionMs) && input.positionMs > 0;
  const pos = validPos ? input.positionMs : 0;
  const validDur = Number.isFinite(input.durationMs) && input.durationMs > 0;
  const dur = validDur ? input.durationMs : 0;
  const ratio = validPos && validDur ? Math.min(1, pos / dur) : 0;
  const started = isStartedPlayback(pos, dur);
  const completed = isCompletedPlayback(pos, dur, Boolean(input.ended));
  const watched =
    input.manualOverride !== "unwatched" &&
    (completed ||
      ratio >= CONTINUITY_THRESHOLDS.WATCHED_RATIO ||
      input.manualOverride === "watched" ||
      Boolean(input.trackerConfirmed));
  const resumeMs = !completed && validPos ? pos : 0;
  const inProgress = started && !completed && resumeMs > 0;
  return { ratio, started, inProgress, watched, completed, resumeMs };
}
