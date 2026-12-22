export type ContextualResumeAdvice =
  | { kind: "direct" }
  | { kind: "rewind_offer"; gapDays: number; rewindSec: number; targetSec: number }
  | { kind: "long_break"; gapDays: number; rewindSec: number; targetSec: number };

const DAY_MS = 86_400_000;
export const CONTEXTUAL_REWIND_MIN_DAYS = 3;
export const CONTEXTUAL_LONG_BREAK_DAYS = 21;
const MIN_RESUMED_SEC = 45;

/**
 * Classifies how long ago playback was paused to tailor the resume experience:
 * - < 3 days: resume directly with zero prompt
 * - 3–20 days: offer a light 45 s rewind chip to refresh memory
 * - >= 21 days: offer a 60 s rewind, restart, or spoiler-free recap
 */
export function evaluateContextualResume(input: {
  resumedAtSec: number;
  lastPlayedAt: number | null | undefined;
  now?: number;
}): ContextualResumeAdvice {
  const { resumedAtSec, lastPlayedAt } = input;
  if (!Number.isFinite(resumedAtSec) || resumedAtSec < MIN_RESUMED_SEC) {
    return { kind: "direct" };
  }
  if (!lastPlayedAt || !Number.isFinite(lastPlayedAt) || lastPlayedAt <= 0) {
    return { kind: "direct" };
  }
  const now = input.now ?? Date.now();
  const elapsedMs = now - lastPlayedAt;
  if (elapsedMs < CONTEXTUAL_REWIND_MIN_DAYS * DAY_MS) {
    return { kind: "direct" };
  }
  const gapDays = Math.floor(elapsedMs / DAY_MS);
  if (gapDays >= CONTEXTUAL_LONG_BREAK_DAYS) {
    const rewindSec = 60;
    return {
      kind: "long_break",
      gapDays,
      rewindSec,
      targetSec: Math.max(0, Math.floor(resumedAtSec - rewindSec)),
    };
  }
  const rewindSec = 45;
  return {
    kind: "rewind_offer",
    gapDays,
    rewindSec,
    targetSec: Math.max(0, Math.floor(resumedAtSec - rewindSec)),
  };
}
