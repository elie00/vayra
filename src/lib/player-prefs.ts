import { viewingKey } from "@/lib/active-profile-id";
const STORAGE_KEY = "harbor.player.prefs.v1";
const MAX_ENTRIES = 200;

export type PerShowPrefs = {
  rate?: number;
  subDelaySec?: number;
  audioDelaySec?: number;
  audioLang?: string;
  subLang?: string;
  subsOff?: boolean;
  updatedAt: number;
};

type Store = Record<string, PerShowPrefs>;

let cacheKey = "";
let cache: Store | null = null;

function loadStore(): Store {
  const key = viewingKey(STORAGE_KEY);
  if (cache && key === cacheKey) return cache;
  cacheKey = key;
  try {
    const raw = localStorage.getItem(key);
    cache = raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function persistStore(): void {
  if (!cache) return;
  const entries = Object.entries(cache);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    cache = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  }
  try {
    localStorage.setItem(viewingKey(STORAGE_KEY), JSON.stringify(cache));
  } catch {
    /* ignore */
  }
}

export function readPlayerPrefs(metaId: string): PerShowPrefs | null {
  if (!metaId) return null;
  const store = loadStore();
  return store[metaId] ?? null;
}

export function writePlayerPrefs(metaId: string, patch: Partial<PerShowPrefs>): void {
  if (!metaId) return;
  const store = loadStore();
  const prev = store[metaId] ?? { updatedAt: 0 };
  store[metaId] = { ...prev, ...patch, updatedAt: Date.now() };
  persistStore();
}

export function clearPlayerPrefs(metaId: string): void {
  if (!metaId) return;
  const store = loadStore();
  delete store[metaId];
  persistStore();
}
