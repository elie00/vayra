import type { XtreamContainer } from "./xtream";

const STORAGE_KEY = "harbor.settings";

let cachedRaw: string | null = null;
let cachedParsed: Record<string, unknown> = {};

function readSettings(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedRaw = null;
      cachedParsed = {};
      return cachedParsed;
    }
    if (raw === cachedRaw) return cachedParsed;
    const parsed = JSON.parse(raw);
    cachedRaw = raw;
    cachedParsed = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    return cachedParsed;
  } catch {
    return {};
  }
}

export function liveContainerPref(): XtreamContainer {
  const v = readSettings().iptvLiveContainer;
  return v === "m3u8" ? "m3u8" : "ts";
}

export function epgOffsetHoursPref(): number {
  const v = readSettings().iptvEpgOffsetHours;
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
