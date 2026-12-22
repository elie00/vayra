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
  languageUpdatedAt?: number;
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
  const now = Date.now();
  const languages = patch.audioLang != null || patch.subLang != null || patch.subsOff != null;
  store[metaId] = { ...prev, ...patch, updatedAt: now,
    ...(languages ? { languageUpdatedAt: now } : {}) };
  persistStore();
}

export function clearPlayerPrefs(metaId: string): void {
  if (!metaId) return;
  const store = loadStore();
  delete store[metaId];
  persistStore();
}

export type LanguageChoice = Pick<PerShowPrefs, "audioLang" | "subLang" | "subsOff" | "languageUpdatedAt">;

function languages(prefs: LanguageChoice): LanguageChoice {
  const valid = (value?: string) => value && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/i.test(value);
  return {
    ...(valid(prefs.audioLang) ? { audioLang: prefs.audioLang } : {}),
    ...(valid(prefs.subLang) ? { subLang: prefs.subLang } : {}),
    ...(typeof prefs.subsOff === "boolean" ? { subsOff: prefs.subsOff } : {}),
  };
}

export function portableLanguages(metaId: string): LanguageChoice {
  const prefs = readPlayerPrefs(metaId);
  if (!prefs) return {};
  const choice = languages(prefs);
  return Object.keys(choice).length ? { ...choice, languageUpdatedAt: prefs.languageUpdatedAt ?? prefs.updatedAt } : {};
}

export function importLanguages(metaId: string, remote: LanguageChoice): void {
  const at = remote.languageUpdatedAt;
  if (!metaId || metaId === "__proto__" || !at || !Number.isFinite(at) || at > Date.now() + 300_000) return;
  const store = loadStore();
  const prev = store[metaId];
  if ((prev?.languageUpdatedAt ?? prev?.updatedAt ?? 0) >= at) return;
  const choice = languages(remote);
  if (!Object.keys(choice).length) return;
  store[metaId] = { ...prev, ...choice, updatedAt: Math.max(at, prev?.updatedAt ?? 0), languageUpdatedAt: at };
  persistStore();
}
