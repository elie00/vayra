import { isCompletedPlayback } from "@/lib/continuity";
import { safeFetch as fetch } from "@/lib/safe-fetch";
import { registerEvictable } from "@/lib/maintenance";
import { isMovieWatchedLocal } from "@/lib/movie-watched";
import { readResumeEntry } from "@/lib/resume";
import { isDetectedAnime } from "./anime-detect";

const API = "https://api.strem.io/api";

const LIBRARY_CACHE_TTL_MS = 15_000;

type LibraryCacheEntry = { items: LibraryItem[]; expiresAt: number };
const libraryCache = new Map<string, LibraryCacheEntry>();
const libraryInflight = new Map<string, Promise<LibraryItem[]>>();
const libraryGeneration = new Map<string, number>();
let globalLibraryGeneration = 0;

export function invalidateStremioLibraryCache(authKey?: string): void {
  if (authKey) {
    libraryGeneration.set(authKey, (libraryGeneration.get(authKey) ?? 0) + 1);
    libraryCache.delete(authKey);
    libraryInflight.delete(authKey);
  } else {
    globalLibraryGeneration += 1;
    libraryGeneration.clear();
    libraryCache.clear();
    libraryInflight.clear();
  }
}

registerEvictable("stremio-library", (aggressive) => {
  if (aggressive) {
    invalidateStremioLibraryCache();
    return;
  }
  const now = Date.now();
  for (const [k, v] of libraryCache) {
    if (now >= v.expiresAt) libraryCache.delete(k);
  }
});

export type User = {
  _id: string;
  email: string;
  fullname?: string;
  avatar?: string;
};

export type LibraryItem = {
  _id: string;
  type: string;
  name: string;
  poster?: string;
  background?: string;
  state?: {
    timeOffset: number;
    duration: number;
    season?: number;
    episode?: number;
    timeWatched?: number;
    timesWatched?: number;
    flaggedWatched?: number;
    watched?: string;
    video_id?: string;
    lastWatched?: string;
  };
  removed: boolean;
  temp: boolean;
  _ctime: string;
  _mtime: string;
  external?: "simkl";
  isAnime?: boolean;
  upNext?: boolean;
  local?: boolean;
  manualWatched?: boolean;
};

export function libraryMetaType(t: string): import("@/lib/cinemeta").MetaType {
  return t === "series" || t === "channel" || t === "tv" || t === "anime" || t === "other"
    ? t
    : "movie";
}

export function isAnimeCwItem(i: LibraryItem): boolean {
  return /^(kitsu|mal|anilist|anidb):/.test(i._id) || i.isAnime === true || isDetectedAnime(i._id);
}

export function episodeFromVideoId(
  videoId: string | undefined | null,
): { season: number; episode: number } | null {
  if (!videoId) return null;
  const parts = videoId.split(":");
  if (parts.length < 3) return null;
  const season = Number(parts[parts.length - 2]);
  const episode = Number(parts[parts.length - 1]);
  if (!Number.isInteger(season) || !Number.isInteger(episode) || season < 0 || episode < 0) {
    return null;
  }
  return { season, episode };
}

function resumeForItem(i: LibraryItem): { ms: number; t: number } | null {
  const vid = i.state?.video_id ?? "";
  const kitsuThreeSeg = /^(kitsu|mal|anilist|anidb):/.test(i._id) && vid.split(":").length === 3;
  const se = kitsuThreeSeg ? null : episodeFromVideoId(i.state?.video_id);
  const season = i.state?.season ?? (kitsuThreeSeg ? 1 : se?.season);
  const episode = i.state?.episode ?? (kitsuThreeSeg ? Number(vid.split(":")[2]) : se?.episode);
  return readResumeEntry(i._id, season, episode);
}

export function cwSortKey(i: LibraryItem): number {
  const fromState = Date.parse(i.state?.lastWatched ?? i._mtime ?? "");
  if (Number.isFinite(fromState)) return fromState;
  return resumeForItem(i)?.t ?? 0;
}

export function isCwMember(i: LibraryItem): boolean {
  if (i.removed && !i.temp) return false;
  if (i.type === "movie" && isMovieWatchedLocal(i._id)) return false;
  if (!i.state) {
    const local = resumeForItem(i)?.ms ?? 0;
    return local > 0;
  }
  const duration = i.state.duration ?? 0;
  const offset = i.state.timeOffset ?? 0;
  if (i.type === "movie") {
    if (isCompletedPlayback(offset, duration)) return false;
    if (offset > 0) return true;
    if ((i.state.flaggedWatched ?? 0) > 0) return false;
    const local = resumeForItem(i)?.ms ?? 0;
    if (local <= 0) return false;
    if (isCompletedPlayback(local, duration)) return false;
    return true;
  }
  if (offset > 0) return true;
  if ((i.state.flaggedWatched ?? 0) > 0) return false;
  const local = resumeForItem(i)?.ms ?? 0;
  if (local <= 0) return false;
  if (isCompletedPlayback(local, duration)) return false;
  return true;
}

/** The request never reached Stremio, unlike an error Stremio answered with. */
class StremioUnreachable extends Error {}

async function call<T>(path: string, body: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new StremioUnreachable(e instanceof Error ? e.message : String(e), { cause: e });
  }
  const json = await res.json();
  if (json.error) throw new Error(json.error.message ?? "Request failed");
  return json.result as T;
}

export function login(email: string, password: string) {
  return call<{ authKey: string; user: User }>("login", {
    email,
    password,
    facebook: false,
  });
}

export function getUser(authKey: string) {
  return call<User>("getUser", { authKey });
}

export function logout(authKey: string) {
  invalidateStremioLibraryCache(authKey);
  return call<unknown>("logout", { authKey });
}

export async function library(authKey: string, opts?: { force?: boolean }): Promise<LibraryItem[]> {
  const force = !!opts?.force;
  if (force) {
    // Bump generation and drop any stale inflight handle so forced fetches
    // bypass prior inflight requests and stale completions cannot overwrite cache.
    libraryGeneration.set(authKey, (libraryGeneration.get(authKey) ?? 0) + 1);
    libraryInflight.delete(authKey);
  } else {
    const cached = libraryCache.get(authKey);
    if (cached && Date.now() < cached.expiresAt) return cached.items;
    const existing = libraryInflight.get(authKey);
    if (existing) return existing;
  }

  const startGlobal = globalLibraryGeneration;
  const startKeyGen = libraryGeneration.get(authKey) ?? 0;
  const isCurrentGeneration = () =>
    startGlobal === globalLibraryGeneration &&
    startKeyGen === (libraryGeneration.get(authKey) ?? 0);

  const pending = (async () => {
    const ids = await call<Array<[string, string]>>("datastoreMeta", {
      authKey,
      collection: "libraryItem",
    });
    if (!ids?.length) {
      if (isCurrentGeneration()) {
        libraryCache.set(authKey, { items: [], expiresAt: Date.now() + LIBRARY_CACHE_TTL_MS });
      }
      return [];
    }
    const items = await call<LibraryItem[]>("datastoreGet", {
      authKey,
      collection: "libraryItem",
      ids: ids.map(([id]) => id),
      all: true,
    });
    if (isCurrentGeneration()) {
      libraryCache.set(authKey, { items, expiresAt: Date.now() + LIBRARY_CACHE_TTL_MS });
    }
    return items;
  })().finally(() => {
    if (libraryInflight.get(authKey) === pending) libraryInflight.delete(authKey);
  });
  libraryInflight.set(authKey, pending);
  return pending;
}

export async function libraryGetOne(authKey: string, id: string, options?: { requireResponse?: boolean }): Promise<LibraryItem | null> {
  const items = await call<LibraryItem[]>("datastoreGet", {
    authKey,
    collection: "libraryItem",
    ids: [id],
    all: false,
  }).catch((error) => {
    if (options?.requireResponse) throw error;
    return [] as LibraryItem[];
  });
  return items?.find((it) => it._id === id) ?? null;
}

/** Waits before sending an item again: the put on leaving the player has no next tick. */
const PUT_RETRY_MS = [2000, 5000];

export async function libraryPut(
  authKey: string,
  item: LibraryItem,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  // Putting the same item again only writes it again, unchanged.
  for (let attempt = 0; ; attempt++) {
    try {
      await call<unknown>("datastorePut", { authKey, collection: "libraryItem", changes: [item] });
      invalidateStremioLibraryCache(authKey);
      return;
    } catch (e) {
      if (!(e instanceof StremioUnreachable) || attempt >= PUT_RETRY_MS.length) throw e;
      await wait(PUT_RETRY_MS[attempt]);
    }
  }
}

export async function removeStremioLibraryItem(authKey: string, id: string): Promise<void> {
  const items = await call<LibraryItem[]>("datastoreGet", {
    authKey,
    collection: "libraryItem",
    ids: [id],
    all: false,
  });
  const item = items?.find((it) => it._id === id);
  if (!item) return;
  await libraryPut(authKey, {
    ...item,
    removed: true,
    temp: false,
    _mtime: new Date().toISOString(),
  });
}

export const CLOUD_OK = /^(tt\d|kitsu:|mal:|anilist:|anidb:|tmdb:)/;

export function cloudWriteId(metaId: string, resolved: string | null, verified: boolean): string | null {
  if (metaId.startsWith("tt")) return metaId;
  if (verified && resolved && resolved.startsWith("tt")) return resolved;
  return CLOUD_OK.test(metaId) ? metaId : null;
}

export async function saveStremioBookmark(
  authKey: string,
  id: string,
  input: { type?: string; name?: string; poster?: string },
): Promise<void> {
  const now = new Date().toISOString();
  const existing = await libraryGetOne(authKey, id).catch(() => null);
  if (existing) {
    await libraryPut(authKey, { ...existing, removed: false, temp: false, _mtime: now });
    return;
  }
  const type =
    input.type === "series" || input.type === "tv" || input.type === "channel" ? "series" : "movie";
  const item = {
    _id: id,
    name: input.name ?? "",
    type,
    poster: input.poster ?? null,
    posterShape: "poster",
    removed: false,
    temp: false,
    _ctime: now,
    _mtime: now,
    state: {
      lastWatched: null,
      timeWatched: 0,
      timeOffset: 0,
      overallTimeWatched: 0,
      timesWatched: 0,
      flaggedWatched: 0,
      duration: 0,
      video_id: null,
      watched: null,
      lastVidReleased: null,
      noNotif: false,
    },
    behaviorHints: { defaultVideoId: null, featuredVideoId: null, hasScheduledVideos: false },
  };
  await libraryPut(authKey, item as unknown as LibraryItem);
}

export async function removeStremioBookmark(authKey: string, id: string): Promise<void> {
  const existing = await libraryGetOne(authKey, id).catch(() => null);
  if (!existing) return;
  const hasProgress =
    (existing.state?.timeOffset ?? 0) > 0 ||
    (existing.state?.timeWatched ?? 0) > 0 ||
    (existing.state?.timesWatched ?? 0) > 0 ||
    (existing.state?.flaggedWatched ?? 0) > 0 ||
    Boolean(existing.state?.watched);
  await libraryPut(authKey, {
    ...existing,
    removed: true,
    temp: hasProgress,
    _mtime: new Date().toISOString(),
  });
}

export async function removeStremioHistoryItem(authKey: string, id: string): Promise<void> {
  const existing = await libraryGetOne(authKey, id).catch(() => null);
  if (!existing) return;
  const now = new Date().toISOString();
  const baseState = existing.state ?? { timeOffset: 0, duration: 0 };
  const clearedState = {
    ...baseState,
    timeOffset: 0,
    timeWatched: 0,
    timesWatched: 0,
    flaggedWatched: 0,
    watched: null as unknown as string,
    lastWatched: null as unknown as string,
  };
  if (!existing.removed && !existing.temp) {
    await libraryPut(authKey, {
      ...existing,
      state: clearedState,
      _mtime: now,
    });
    return;
  }
  await libraryPut(authKey, {
    ...existing,
    removed: true,
    temp: false,
    state: clearedState,
    _mtime: now,
  });
}
