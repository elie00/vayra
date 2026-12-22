import type { Meta } from "@/lib/cinemeta";
import { downloadSnapshot } from "@/lib/download/downloads-store";
import { completedDownloadFor } from "@/lib/download/offline-playback";
import { findLocalSeriesEpisodes, localShowEpisodes, readLocalLibrary } from "@/lib/local-library";
import { resolveLocalPlay } from "@/lib/local-library/playback";
import { parseEpisodeSubtitleMeta } from "@/lib/player/episode-display";
import type { PlayEpisode } from "@/lib/view";

const CACHE_KEY = "vayra.episodes.cache.v1";
const CACHE_LIMIT = 80;

type CompactEpisode = {
  s: number;
  e: number;
  n?: string;
  a?: string;
  k?: string;
  v?: string;
  i?: string;
  is?: number;
  ie?: number;
  ab?: number;
  r?: number;
};

type CachePayload = {
  order: string[];
  entries: Record<string, CompactEpisode[]>;
};

let memoryCache: CachePayload | null = null;

function emptyCache(): CachePayload {
  return { order: [], entries: {} };
}

function readCache(): CachePayload {
  if (memoryCache) return memoryCache;
  if (typeof localStorage === "undefined") {
    memoryCache = emptyCache();
    return memoryCache;
  }
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) {
      memoryCache = emptyCache();
      return memoryCache;
    }
    const parsed = JSON.parse(raw) as Partial<CachePayload> | null;
    if (!parsed || typeof parsed !== "object" || !parsed.entries || typeof parsed.entries !== "object") {
      memoryCache = emptyCache();
      return memoryCache;
    }
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((id): id is string => typeof id === "string" && Array.isArray(parsed.entries![id]))
      : Object.keys(parsed.entries);
    memoryCache = { order, entries: parsed.entries };
    return memoryCache;
  } catch {
    memoryCache = emptyCache();
    return memoryCache;
  }
}

function writeCache(payload: CachePayload): void {
  memoryCache = payload;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    /* ignore storage quota or availability errors */
  }
}

function episodeKey(ep: { season: number; episode: number }): string {
  return `${ep.season}:${ep.episode}`;
}

function sortEpisodes(eps: PlayEpisode[]): PlayEpisode[] {
  return eps.slice().sort((a, b) => a.season - b.season || a.episode - b.episode);
}

function toCompact(ep: PlayEpisode): CompactEpisode {
  const out: CompactEpisode = { s: ep.season, e: ep.episode };
  if (ep.name) out.n = ep.name;
  if (ep.airDate) out.a = ep.airDate;
  if (ep.kitsuStreamId) out.k = ep.kitsuStreamId;
  if (ep.videoId) out.v = ep.videoId;
  if (ep.imdbId) out.i = ep.imdbId;
  if (ep.imdbSeason != null) out.is = ep.imdbSeason;
  if (ep.imdbEpisode != null) out.ie = ep.imdbEpisode;
  if (ep.absoluteEpisode != null) out.ab = ep.absoluteEpisode;
  if (ep.runtime != null) out.r = ep.runtime;
  return out;
}

function fromCompact(c: CompactEpisode): PlayEpisode | null {
  if (
    !c ||
    typeof c.s !== "number" ||
    typeof c.e !== "number" ||
    !Number.isFinite(c.s) ||
    !Number.isFinite(c.e) ||
    c.s < 1 ||
    c.e < 1
  ) {
    return null;
  }
  const ep: PlayEpisode = { season: Math.floor(c.s), episode: Math.floor(c.e) };
  if (c.n) ep.name = c.n;
  if (c.a) ep.airDate = c.a;
  if (c.k) ep.kitsuStreamId = c.k;
  if (c.v) ep.videoId = c.v;
  if (c.i) ep.imdbId = c.i;
  if (typeof c.is === "number") ep.imdbSeason = c.is;
  if (typeof c.ie === "number") ep.imdbEpisode = c.ie;
  if (typeof c.ab === "number") ep.absoluteEpisode = c.ab;
  if (typeof c.r === "number") ep.runtime = c.r;
  return ep;
}

function dedupeAndSort(episodes: PlayEpisode[]): PlayEpisode[] {
  const byKey = new Map<string, PlayEpisode>();
  for (const ep of episodes) {
    if (!Number.isFinite(ep.season) || !Number.isFinite(ep.episode) || ep.season < 1 || ep.episode < 1) continue;
    const key = episodeKey(ep);
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeEpisodePair(existing, ep) : { ...ep });
  }
  return sortEpisodes([...byKey.values()]);
}

function mergeEpisodePair(primary: PlayEpisode, secondary: PlayEpisode): PlayEpisode {
  return {
    season: primary.season,
    episode: primary.episode,
    name: primary.name || secondary.name,
    still: primary.still || secondary.still,
    overview: primary.overview || secondary.overview,
    rating: primary.rating ?? secondary.rating,
    airDate: primary.airDate || secondary.airDate,
    runtime: primary.runtime ?? secondary.runtime,
    kitsuStreamId: primary.kitsuStreamId || secondary.kitsuStreamId,
    videoId: primary.videoId || secondary.videoId,
    imdbId: primary.imdbId || secondary.imdbId,
    imdbSeason: primary.imdbSeason ?? secondary.imdbSeason,
    imdbEpisode: primary.imdbEpisode ?? secondary.imdbEpisode,
    absoluteEpisode: primary.absoluteEpisode ?? secondary.absoluteEpisode,
  };
}

export function clearEpisodeCache(): void {
  memoryCache = emptyCache();
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    /* ignore storage cleanup errors */
  }
}

export function saveCachedEpisodes(metaId: string, episodes: PlayEpisode[]): void {
  if (!metaId || episodes.length === 0) return;
  const normalized = dedupeAndSort(episodes);
  if (normalized.length === 0) return;
  const cur = readCache();
  const entries = { ...cur.entries, [metaId]: normalized.map(toCompact) };
  const order = cur.order.filter((id) => id !== metaId);
  order.push(metaId);
  while (order.length > CACHE_LIMIT) {
    const oldest = order.shift();
    if (oldest !== undefined) delete entries[oldest];
  }
  writeCache({ order, entries });
}

export function readCachedEpisodes(metaId: string): PlayEpisode[] | null {
  if (!metaId) return null;
  const cache = readCache();
  const raw = cache.entries[metaId];
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const expanded = raw
    .map(fromCompact)
    .filter((ep): ep is PlayEpisode => ep !== null);
  if (expanded.length === 0) return null;
  return sortEpisodes(expanded);
}

export function mergeCachedSeasonEpisodes(metaId: string, season: number, episodes: PlayEpisode[]): void {
  if (!metaId || season < 1 || episodes.length === 0) return;
  const existing = readCachedEpisodes(metaId) ?? [];
  const otherSeasons = existing.filter((ep) => ep.season !== season);
  const seasonEps = episodes.map((ep) => ({ ...ep, season: ep.season >= 1 ? ep.season : season }));
  saveCachedEpisodes(metaId, [...otherSeasons, ...seasonEps]);
}

export function downloadEpisodesFor(metaId: string): PlayEpisode[] {
  if (!metaId) return [];
  const downloads = downloadSnapshot();
  const out: PlayEpisode[] = [];
  for (const d of downloads) {
    if (
      d.metaId !== metaId ||
      d.status !== "done" ||
      d.receivedBytes <= 0 ||
      d.season == null ||
      d.episode == null ||
      d.season < 1 ||
      d.episode < 1
    ) {
      continue;
    }
    const parsedSub = parseEpisodeSubtitleMeta(d.subtitle);
    const ep: PlayEpisode = {
      season: d.season,
      episode: d.episode,
      name: parsedSub?.name,
      imdbSeason:
        parsedSub?.season != null && parsedSub.season !== d.season ? parsedSub.season : undefined,
      imdbEpisode:
        parsedSub?.episode != null && parsedSub.episode !== d.episode ? parsedSub.episode : undefined,
    };
    if (metaId.startsWith("kitsu:")) {
      ep.kitsuStreamId = `${metaId}:${d.episode}`;
    }
    out.push(ep);
  }
  return dedupeAndSort(out);
}

export function localLibraryEpisodesFor(meta: Pick<Meta, "id" | "name">): PlayEpisode[] {
  const id = meta.id;
  if (!id) return [];
  let entries;
  if (id.startsWith("local:")) {
    const entryId = id.slice("local:".length);
    const found = readLocalLibrary().find((e) => e.id === entryId);
    if (!found) return [];
    entries = localShowEpisodes({ imdbId: found.imdbId, title: found.title || meta.name });
  } else if (id.startsWith("tmdb:tv:")) {
    const tvId = parseInt(id.split(":")[2] ?? "", 10);
    if (!Number.isFinite(tvId)) return [];
    entries = findLocalSeriesEpisodes(tvId, null);
  } else if (id.startsWith("tt")) {
    entries = findLocalSeriesEpisodes(null, id);
  } else {
    return [];
  }
  const out: PlayEpisode[] = [];
  for (const e of entries) {
    if (e.season == null || e.episode == null || e.season < 1 || e.episode < 1) continue;
    out.push({
      season: e.season,
      episode: e.episode,
      imdbId: e.imdbId ?? undefined,
    });
  }
  return dedupeAndSort(out);
}

export function isEpisodeLocallyAvailable(
  meta: Pick<Meta, "id" | "name">,
  ep: { season: number; episode: number },
): boolean {
  if (completedDownloadFor(downloadSnapshot(), meta.id, ep)) return true;
  return resolveLocalPlay({ id: meta.id, type: "series", name: meta.name }, ep) != null;
}

export function mergeEpisodeLists(primary: PlayEpisode[], secondary: PlayEpisode[]): PlayEpisode[] {
  const byKey = new Map<string, PlayEpisode>();
  for (const ep of secondary) {
    if (ep.season < 1 || ep.episode < 1) continue;
    byKey.set(episodeKey(ep), { ...ep });
  }
  for (const ep of primary) {
    if (ep.season < 1 || ep.episode < 1) continue;
    const key = episodeKey(ep);
    const fallback = byKey.get(key);
    byKey.set(key, fallback ? mergeEpisodePair(ep, fallback) : { ...ep });
  }
  return sortEpisodes([...byKey.values()]);
}

export function offlinePlayableEpisodesFor(meta: Pick<Meta, "id" | "name">): PlayEpisode[] {
  const playable = mergeEpisodeLists(downloadEpisodesFor(meta.id), localLibraryEpisodesFor(meta));
  if (playable.length === 0) return [];
  const cached = readCachedEpisodes(meta.id);
  if (!cached || cached.length === 0) return playable;
  const cachedByKey = new Map(cached.map((ep) => [episodeKey(ep), ep]));
  return playable.map((ep) => {
    const hit = cachedByKey.get(episodeKey(ep));
    return hit ? mergeEpisodePair(ep, hit) : ep;
  });
}

export function offlineCatalogEpisodesFor(meta: Pick<Meta, "id" | "name">): {
  episodes: PlayEpisode[];
  hasCachedCatalog: boolean;
} {
  const cached = readCachedEpisodes(meta.id);
  const playable = mergeEpisodeLists(downloadEpisodesFor(meta.id), localLibraryEpisodesFor(meta));
  const hasCachedCatalog = cached != null && cached.length > 0;
  if (!hasCachedCatalog) return { episodes: playable, hasCachedCatalog: false };
  return {
    episodes: mergeEpisodeLists(cached, playable),
    hasCachedCatalog: true,
  };
}

export function synthesizeNextEpisode(
  metaId: string,
  cur: { season: number; episode: number },
  isWatched: (season: number, episode: number) => boolean,
): PlayEpisode | null {
  if (!metaId || cur.season < 1 || cur.episode < 1) return null;
  for (let offset = 1; offset <= 50; offset++) {
    const candidateEp = cur.episode + offset;
    if (!isWatched(cur.season, candidateEp)) {
      return {
        season: cur.season,
        episode: candidateEp,
        ...(metaId.startsWith("kitsu:") ? { kitsuStreamId: `${metaId}:${candidateEp}` } : {}),
      };
    }
  }
  return null;
}
