import { useSyncExternalStore } from "react";
import { viewingKey } from "@/lib/active-profile-id";
import { registerProfileCacheReset } from "@/lib/profile-reset";

const STORAGE_KEY = "harbor.series.lifecycle.v1";
const DAY_MS = 86_400_000;
export const STALE_SERIES_THRESHOLD_DAYS = 30;

export type SeriesLifecycleStatus = "active" | "paused" | "abandoned" | "snoozed";

export type SeriesLifecycleEntry = {
  status: SeriesLifecycleStatus;
  updatedAt: number;
  snoozeUntil?: number;
};

let cache: Record<string, SeriesLifecycleEntry> | null = null;
let cacheScope = "";
let version = 0;
const listeners = new Set<() => void>();

function notify() {
  version += 1;
  for (const fn of listeners) fn();
}

function readAll(): Record<string, SeriesLifecycleEntry> {
  const scope = viewingKey(STORAGE_KEY);
  if (cache && scope === cacheScope) return cache;
  cacheScope = scope;
  try {
    const raw = localStorage.getItem(scope);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    cache =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, SeriesLifecycleEntry>)
        : {};
  } catch {
    cache = {};
  }
  return cache;
}

function writeAll(next: Record<string, SeriesLifecycleEntry>): void {
  cache = next;
  cacheScope = viewingKey(STORAGE_KEY);
  try {
    localStorage.setItem(cacheScope, JSON.stringify(next));
  } catch {
    /* constrained storage */
  }
  notify();
}

/**
 * Non-destructive lifecycle state for a series or movie ("paused", "abandoned",
 * or "snoozed" until a future date). Changing lifecycle NEVER erases resumeMs,
 * watched episodes, favorites, or offline downloads.
 */
export function setSeriesLifecycle(
  metaId: string,
  status: SeriesLifecycleStatus,
  opts: { snoozeDays?: number; now?: number } = {},
): void {
  if (!metaId) return;
  const now = opts.now ?? Date.now();
  const next = { ...readAll() };
  if (status === "active") {
    if (!(metaId in next)) return;
    delete next[metaId];
  } else if (status === "snoozed") {
    const days = Math.max(1, Math.round(opts.snoozeDays ?? 30));
    next[metaId] = { status: "snoozed", updatedAt: now, snoozeUntil: now + days * DAY_MS };
  } else {
    next[metaId] = { status, updatedAt: now };
  }
  writeAll(next);
}

export function clearSeriesLifecycle(metaId: string): void {
  setSeriesLifecycle(metaId, "active");
}

export function getSeriesLifecycle(metaId: string, now = Date.now()): SeriesLifecycleEntry | null {
  if (!metaId) return null;
  const entry = readAll()[metaId];
  if (!entry) return null;
  if (entry.status === "snoozed" && entry.snoozeUntil != null && now >= entry.snoozeUntil) {
    return null;
  }
  return entry;
}

export function isHiddenByLifecycle(metaId: string, now = Date.now()): boolean {
  const entry = getSeriesLifecycle(metaId, now);
  if (!entry) return false;
  return entry.status === "paused" || entry.status === "abandoned" || entry.status === "snoozed";
}

export function isStaleSeries(lastActivityMs: number | null | undefined, now = Date.now()): boolean {
  if (!lastActivityMs || !Number.isFinite(lastActivityMs) || lastActivityMs <= 0) return false;
  return now - lastActivityMs >= STALE_SERIES_THRESHOLD_DAYS * DAY_MS;
}

export function staleAgeDays(lastActivityMs: number | null | undefined, now = Date.now()): number {
  if (!lastActivityMs || !Number.isFinite(lastActivityMs) || lastActivityMs <= 0) return 0;
  return Math.max(0, Math.floor((now - lastActivityMs) / DAY_MS));
}

export function subscribeSeriesLifecycle(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useSeriesLifecycleVersion(): number {
  return useSyncExternalStore(subscribeSeriesLifecycle, () => version, () => version);
}

registerProfileCacheReset(() => {
  cache = null;
  cacheScope = "";
  notify();
});
