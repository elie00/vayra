import { lruGet, lruSet } from "@/lib/cache";
import { safeFetch } from "@/lib/safe-fetch";

const ENDPOINT = "https://api.ani.zip/mappings";
const GAP_MS = 90;
const CACHE_MAX = 80;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map<string, { value: AniZipMapping; at: number }>();
const inflight = new Map<string, Promise<AniZipMapping | null>>();

// Space request starts, not responses. A slow show must not consume the
// timeout of the next one before its request has even started.
const MAX_CONCURRENT = 3;
let active = 0;
const waiting: Array<() => void> = [];
let nextStart = 0;

async function waitForSlot(): Promise<void> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  const now = Date.now();
  const delay = Math.max(0, nextStart - now);
  nextStart = now + delay + GAP_MS;
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
}

function releaseSlot(): void {
  const next = waiting.shift();
  if (next) next();
  else active--;
}

export type AniZipEpisode = {
  seasonNumber?: number;
  episodeNumber: number;
  absoluteEpisodeNumber?: number;
  tvdbShowId?: number;
  tvdbId?: number;
  anidbEid?: number;
  airDate?: string;
  airDateUtc?: string;
  runtime?: number;
  overview?: string;
  image?: string;
  rating?: string;
  finaleType?: string;
  filler?: boolean;
  titles?: Record<string, string>;
};

export type AniZipMapping = {
  titles?: Record<string, string>;
  episodes?: Record<string, AniZipEpisode>;
  mappings?: {
    anilist_id?: number;
    kitsu_id?: number;
    mal_id?: number;
    anidb_id?: number;
    thetvdb_id?: number;
    themoviedb_id?: number;
    imdb_id?: string;
  };
};

export async function aniZipByKitsu(kitsuId: number): Promise<AniZipMapping | null> {
  return get(`kitsu_id=${kitsuId}`);
}

export async function aniZipByAnilist(anilistId: number): Promise<AniZipMapping | null> {
  return get(`anilist_id=${anilistId}`);
}

export async function aniZipByMal(malId: number): Promise<AniZipMapping | null> {
  return get(`mal_id=${malId}`);
}

export async function aniZipByAnidb(anidbId: number): Promise<AniZipMapping | null> {
  return get(`anidb_id=${anidbId}`);
}

export async function aniZipByImdb(imdbId: string): Promise<AniZipMapping | null> {
  return get(`imdb_id=${imdbId}`);
}

export async function aniZipByTmdbTv(tmdbId: number): Promise<AniZipMapping | null> {
  return get(`themoviedb_id=${tmdbId}`);
}

const TIMEOUT_MS = 4000;

async function get(query: string): Promise<AniZipMapping | null> {
  const hit = lruGet(cache, query);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const existing = inflight.get(query);
  if (existing) return existing;
  const p = (async () => {
    await waitForSlot();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const res = await safeFetch(`${ENDPOINT}?${query}`, { signal: ac.signal });
      if (!res.ok) return null;
      const json = (await res.json()) as AniZipMapping;
      if (!json || typeof json !== "object" || ac.signal.aborted) return null;
      lruSet(cache, query, { value: json, at: Date.now() }, CACHE_MAX);
      return json;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      releaseSlot();
      inflight.delete(query);
    }
  })();
  inflight.set(query, p);
  return p;
}

export function pickEpisodeTitle(ep: AniZipEpisode | undefined): string | null {
  if (!ep?.titles) return null;
  return ep.titles.en ?? ep.titles["x-jat"] ?? ep.titles.ja ?? null;
}
