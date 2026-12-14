import { setItemWithRecovery } from "@/lib/storage-recovery";
import type { CalendarItem } from "./calendar";

const CACHE_KEY = "vayra.calendar.cache.v1";
const CACHE_VERSION = 1;
export const CALENDAR_FRESH_TTL_MS = 30 * 60 * 1000;
export const CALENDAR_MAX_STALE_MS = 48 * 60 * 60 * 1000;
export const CALENDAR_MAX_ENTRIES = 12;

type PersistedEntry = {
  items: CalendarItem[];
  updatedAt: number;
};

type PersistedStore = {
  v: number;
  entries: Record<string, PersistedEntry>;
};

const memoryCache = new Map<string, PersistedEntry>();
let hydratedFromStorage = false;

function readStorage(): Record<string, PersistedEntry> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PersistedStore;
    if (!parsed || parsed.v !== CACHE_VERSION || typeof parsed.entries !== "object" || !parsed.entries) {
      return {};
    }
    const now = Date.now();
    const clean: Record<string, PersistedEntry> = {};
    for (const [k, entry] of Object.entries(parsed.entries)) {
      if (
        entry &&
        Array.isArray(entry.items) &&
        Number.isFinite(entry.updatedAt) &&
        now - entry.updatedAt <= CALENDAR_MAX_STALE_MS
      ) {
        clean[k] = entry;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function ensureHydrated(): void {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  for (const [key, entry] of Object.entries(readStorage())) {
    memoryCache.set(key, entry);
  }
}

function persistMemory(now: number = Date.now()): void {
  if (typeof localStorage === "undefined") return;
  const valid = [...memoryCache.entries()]
    .filter(([, entry]) => now - entry.updatedAt <= CALENDAR_MAX_STALE_MS)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, CALENDAR_MAX_ENTRIES);

  memoryCache.clear();
  const entries: Record<string, PersistedEntry> = {};
  for (const [k, entry] of valid) {
    memoryCache.set(k, entry);
    entries[k] = entry;
  }

  const payload: PersistedStore = {
    v: CACHE_VERSION,
    entries,
  };
  setItemWithRecovery(CACHE_KEY, JSON.stringify(payload));
}

export function calendarCacheKey(args: {
  source: string;
  year: number;
  month: number;
  region?: string;
  signedIn?: boolean;
  customSig?: string;
}): string {
  const region = args.region ?? "";
  const signedIn = args.signedIn ? "1" : "0";
  const customSig = args.customSig ?? "";
  return `${args.source}:${args.year}-${args.month}:r=${region}:s=${signedIn}:c=${customSig}`;
}

export function readCalendarCache(
  key: string,
  now: number = Date.now(),
): { items: CalendarItem[]; fresh: boolean } | null {
  ensureHydrated();
  const entry = memoryCache.get(key);
  if (!entry) return null;
  const age = now - entry.updatedAt;
  if (age > CALENDAR_MAX_STALE_MS) {
    memoryCache.delete(key);
    return null;
  }
  return {
    items: entry.items,
    fresh: age < CALENDAR_FRESH_TTL_MS,
  };
}

export function writeCalendarCache(
  key: string,
  items: CalendarItem[],
  now: number = Date.now(),
): void {
  ensureHydrated();
  memoryCache.set(key, { items, updatedAt: now });
  persistMemory(now);
}

export function clearPersistentCalendarCache(): void {
  memoryCache.clear();
  hydratedFromStorage = false;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    /* ignore storage cleanup errors */
  }
}
