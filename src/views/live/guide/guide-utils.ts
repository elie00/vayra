export const PX_PER_MIN = 5;
export const PX_PER_MS = PX_PER_MIN / 60_000;
export const CHANNEL_COL_PX = 200;
export const ROW_HEIGHT_PX = 76;
export const RULER_HEIGHT_PX = 52;
export const WINDOW_HOURS = 8;
export const WINDOW_PX = WINDOW_HOURS * 60 * PX_PER_MIN;

export function startOfWindow(nowMs: number, paddingBeforeMinutes = 60): number {
  const slotMs = 30 * 60_000;
  const aligned = Math.floor((nowMs - paddingBeforeMinutes * 60_000) / slotMs) * slotMs;
  return aligned;
}

export function formatTimeLabel(ms: number, locale?: string): string {
  const d = new Date(ms);
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function clampDuration(startMs: number, endMs: number, windowStart: number, windowEnd: number): {
  visibleStart: number;
  visibleEnd: number;
} | null {
  const visibleStart = Math.max(startMs, windowStart);
  const visibleEnd = Math.min(endMs, windowEnd);
  if (visibleEnd <= visibleStart) return null;
  return { visibleStart, visibleEnd };
}
