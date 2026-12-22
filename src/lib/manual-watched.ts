import { clearEpisodeResumes } from "@/lib/resume";
import { clearLocalCw, localCwEntry } from "@/lib/local-cw";
import { lumaStore } from "@/lib/luma/store";
import { viewingKey } from "@/lib/active-profile-id";
import type { LibraryItem } from "@/lib/stremio";
import { setItemWithRecovery } from "@/lib/storage-recovery";

const KEY = "harbor.manualwatched.v1";
const UNKEY = "harbor.manualunwatched.v1";
const METAKEY = "harbor.manualwatched.meta.v1";
const DISMISSKEY = "harbor.manualwatched.dismissed.v1";

export type ManualWatchedMeta = {
  type: "series";
  name: string;
  poster?: string;
  background?: string;
  isAnime?: boolean;
  markedAt?: string;
};

const subs = new Set<() => void>();
let version = 0;
let watchedCache: Set<string> | null = null;
let unwatchedCache: Set<string> | null = null;
let metaCache: Record<string, ManualWatchedMeta> | null = null;
let dismissedCache: Set<string> | null = null;

let profileKey = "";
function checkProfile() {
  const current = viewingKey(KEY);
  if (current === profileKey) return;
  profileKey = current;
  watchedCache = unwatchedCache = dismissedCache = metaCache = null;
}

function loadMeta(): Record<string, ManualWatchedMeta> {
  checkProfile();
  if (metaCache) return metaCache;
  try {
    const raw = localStorage.getItem(viewingKey(METAKEY));
    const parsed = raw ? JSON.parse(raw) : {};
    metaCache =
      parsed && typeof parsed === "object" ? (parsed as Record<string, ManualWatchedMeta>) : {};
  } catch {
    metaCache = {};
  }
  return metaCache;
}

function dismissedSet(): Set<string> {
  checkProfile();
  if (!dismissedCache) dismissedCache = loadSet(DISMISSKEY);
  return dismissedCache;
}

function undismiss(metaId: string): void {
  const set = dismissedSet();
  if (!set.has(metaId)) return;
  const next = new Set(set);
  next.delete(metaId);
  dismissedCache = next;
  try {
    localStorage.setItem(viewingKey(DISMISSKEY), JSON.stringify([...next]));
  } catch {
    return;
  }
  version += 1;
  for (const fn of subs) fn();
}

export function dismissManualWatched(metaId: string): void {
  const set = dismissedSet();
  if (set.has(metaId)) return;
  const next = new Set(set);
  next.add(metaId);
  dismissedCache = next;
  try {
    localStorage.setItem(viewingKey(DISMISSKEY), JSON.stringify([...next]));
  } catch {
    return;
  }
  version += 1;
  for (const fn of subs) fn();
}

function loadSet(storageKey: string): Set<string> {
  try {
    const arr = JSON.parse(localStorage.getItem(viewingKey(storageKey)) ?? "[]");
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function watchedSet(): Set<string> {
  checkProfile();
  if (!watchedCache) watchedCache = loadSet(KEY);
  return watchedCache;
}

function unwatchedSet(): Set<string> {
  checkProfile();
  if (!unwatchedCache) unwatchedCache = loadSet(UNKEY);
  return unwatchedCache;
}

function persist(on: Set<string>, off: Set<string>): void {
  watchedCache = on;
  unwatchedCache = off;
  setItemWithRecovery(viewingKey(KEY), JSON.stringify([...on]));
  setItemWithRecovery(viewingKey(UNKEY), JSON.stringify([...off]));
  version += 1;
  for (const fn of subs) fn();
}

function key(metaId: string, season: number, episode: number): string {
  return `${metaId}|${season}|${episode}`;
}

export function isManuallyWatched(metaId: string, season: number, episode: number): boolean {
  return watchedSet().has(key(metaId, season, episode));
}

export function manualWatchedState(
  metaId: string,
  season: number,
  episode: number,
): boolean | undefined {
  const k = key(metaId, season, episode);
  if (watchedSet().has(k)) return true;
  if (unwatchedSet().has(k)) return false;
  return undefined;
}

export function setManualWatched(
  metaId: string,
  season: number,
  episode: number,
  watched: boolean,
  importedAt?: number,
): void {
  setManualWatchedMany(metaId, [{ season, episode }], watched, importedAt);
}

export function clearManualUnwatched(metaId: string, season: number, episode: number): void {
  const off = unwatchedSet();
  const k = key(metaId, season, episode);
  if (!off.has(k)) return;
  const nextOff = new Set(off);
  nextOff.delete(k);
  persist(new Set(watchedSet()), nextOff);
}

export function setManualWatchedUpTo(
  metaId: string,
  season: number,
  episode: number,
  watched: boolean,
): void {
  setManualWatchedMany(metaId, Array.from({ length: episode }, (_, i) => ({ season, episode: i + 1 })), watched);
}

export function setManualWatchedMany(
  metaId: string,
  episodes: Array<{ season: number; episode: number }>,
  watched: boolean,
  importedAt?: number,
): void {
  const on = new Set(watchedSet());
  const off = new Set(unwatchedSet());
  for (const { season, episode } of episodes) {
    const k = key(metaId, season, episode);
    if (watched) {
      on.add(k);
      off.delete(k);
    } else {
      on.delete(k);
      off.add(k);
    }
  }
  if (importedAt == null) clearEpisodeResumes(metaId, episodes);
  const local = localCwEntry(metaId);
  if (local && episodes.some((ep) => ep.season === local.season && ep.episode === local.episode)) {
    clearLocalCw(metaId);
  }
  const store = lumaStore();
  const { resumes, completed = [] } = store.getSnapshot().document;
  for (const { id, ref } of watched ? resumes : [...resumes, ...completed]) {
    if (ref.kind !== "catalog" || ref.metaId !== metaId) continue;
    if (episodes.some((ep) => ep.season === ref.episode?.season && ep.episode === ref.episode.episode)) {
      store.clearResume(id);
    }
  }
  persist(on, off);
}

export function recordManualWatchedMeta(metaId: string, meta: ManualWatchedMeta): void {
  const all = loadMeta();
  const prev = all[metaId];
  undismiss(metaId);
  const entry: ManualWatchedMeta = {
    ...meta,
    isAnime: meta.isAnime || prev?.isAnime || undefined,
    markedAt: new Date().toISOString(),
  };
  const next = { ...all, [metaId]: entry };
  metaCache = next;
  try {
    localStorage.setItem(viewingKey(METAKEY), JSON.stringify(next));
  } catch {
    return;
  }
  if (
    prev &&
    prev.name === entry.name &&
    prev.poster === entry.poster &&
    prev.background === entry.background &&
    prev.isAnime === entry.isAnime
  ) {
    return;
  }
  version += 1;
  for (const fn of subs) fn();
}

export function manualWatchedLibraryItems(): LibraryItem[] {
  const meta = loadMeta();
  const best = new Map<string, { season: number; episode: number }>();
  for (const k of watchedSet()) {
    const parts = k.split("|");
    if (parts.length !== 3) continue;
    const [metaId, s, e] = parts;
    const season = Number(s);
    const episode = Number(e);
    if (!metaId || !Number.isFinite(season) || !Number.isFinite(episode)) continue;
    const cur = best.get(metaId);
    if (!cur || season > cur.season || (season === cur.season && episode > cur.episode)) {
      best.set(metaId, { season, episode });
    }
  }
  const out: LibraryItem[] = [];
  const dismissed = dismissedSet();
  const now = new Date().toISOString();
  for (const [metaId, ep] of best) {
    const m = meta[metaId];
    if (!m || dismissed.has(metaId)) continue;
    const stamp = m.markedAt ?? now;
    out.push({
      _id: metaId,
      type: "series",
      name: m.name,
      poster: m.poster,
      background: m.background,
      isAnime: m.isAnime,
      state: {
        timeOffset: 0,
        duration: 0,
        season: ep.season,
        episode: ep.episode,
        video_id: metaId.startsWith("kitsu:")
          ? `${metaId}:${ep.episode}`
          : `${metaId}:${ep.season}:${ep.episode}`,
        flaggedWatched: 1,
        lastWatched: stamp,
      },
      removed: false,
      temp: false,
      _ctime: stamp,
      _mtime: stamp,
      manualWatched: true,
    });
  }
  return out;
}

export function subscribeManualWatched(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function manualWatchedVersion(): number {
  return version;
}
