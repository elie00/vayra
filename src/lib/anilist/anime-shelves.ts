import type { Meta } from "@/lib/cinemeta";
import { adultContentHidden, isAdultText } from "@/lib/addons-store/adult-filter";
import { registerEvictable } from "@/lib/maintenance";
import { animeFranchiseKey, cachedKitsuIdForMal } from "@/lib/providers/jikan";
import { anilistRequest } from "./client";
import { anilistMediaToMeta } from "./to-meta";
import type { AnilistMedia } from "./types";

type ShelfDef = {
  key: string;
  alias: string;
  filter: string;
  batch: number;
};

const SHELF_DEFS: readonly ShelfDef[] = [
  { key: "airing", alias: "s_airing", filter: "type: ANIME, status: RELEASING, sort: [POPULARITY_DESC], isAdult: $isAdult", batch: 0 },
  { key: "top-airing", alias: "s_top_airing", filter: "type: ANIME, status: RELEASING, sort: [SCORE_DESC], isAdult: $isAdult", batch: 0 },
  { key: "upcoming", alias: "s_upcoming", filter: "type: ANIME, status: NOT_YET_RELEASED, sort: [POPULARITY_DESC], isAdult: $isAdult", batch: 0 },
  { key: "top-tv", alias: "s_top_tv", filter: "type: ANIME, format_in: [TV, TV_SHORT], sort: [SCORE_DESC], isAdult: $isAdult", batch: 0 },
  { key: "top-movies", alias: "s_top_movies", filter: "type: ANIME, format: MOVIE, sort: [SCORE_DESC], isAdult: $isAdult", batch: 0 },

  { key: "popular", alias: "s_popular", filter: "type: ANIME, sort: [POPULARITY_DESC], isAdult: $isAdult", batch: 1 },
  { key: "all-time", alias: "s_all_time", filter: "type: ANIME, sort: [SCORE_DESC], isAdult: $isAdult", batch: 1 },
  { key: "gems", alias: "s_gems", filter: "type: ANIME, format: TV, averageScore_greater: 78, popularity_lesser: 120000, popularity_greater: 5000, sort: [SCORE_DESC], isAdult: $isAdult", batch: 1 },
  { key: "era-2020s", alias: "s_era_2020s", filter: "type: ANIME, startDate_greater: 20200000, startDate_lesser: 20300000, averageScore_greater: 74, sort: [SCORE_DESC], isAdult: $isAdult", batch: 1 },
  { key: "era-2010s", alias: "s_era_2010s", filter: "type: ANIME, startDate_greater: 20100000, startDate_lesser: 20200000, averageScore_greater: 74, sort: [SCORE_DESC], isAdult: $isAdult", batch: 1 },

  { key: "era-2000s", alias: "s_era_2000s", filter: "type: ANIME, startDate_greater: 20000000, startDate_lesser: 20100000, averageScore_greater: 74, sort: [SCORE_DESC], isAdult: $isAdult", batch: 2 },
  { key: "era-1990s", alias: "s_era_1990s", filter: "type: ANIME, startDate_greater: 19900000, startDate_lesser: 20000000, averageScore_greater: 74, sort: [SCORE_DESC], isAdult: $isAdult", batch: 2 },
  { key: "genre-action", alias: "s_genre_action", filter: 'type: ANIME, genre: "Action", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 2 },
  { key: "genre-romance", alias: "s_genre_romance", filter: 'type: ANIME, genre: "Romance", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 2 },
  { key: "genre-slice", alias: "s_genre_slice", filter: 'type: ANIME, genre: "Slice of Life", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 2 },

  { key: "genre-mecha", alias: "s_genre_mecha", filter: 'type: ANIME, genre: "Mecha", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 3 },
  { key: "genre-fantasy", alias: "s_genre_fantasy", filter: 'type: ANIME, genre: "Fantasy", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 3 },
  { key: "genre-scifi", alias: "s_genre_scifi", filter: 'type: ANIME, genre: "Sci-Fi", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 3 },
  { key: "genre-psych", alias: "s_genre_psych", filter: 'type: ANIME, genre: "Psychological", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 3 },
  { key: "genre-horror", alias: "s_genre_horror", filter: 'type: ANIME, genre: "Horror", averageScore_greater: 70, sort: [SCORE_DESC], isAdult: $isAdult', batch: 3 },
];

const SHELF_BY_KEY = new Map(SHELF_DEFS.map((d) => [d.key, d]));

const MEDIA_FIELDS = `
  id
  idMal
  title { romaji english native userPreferred }
  coverImage { extraLarge large medium }
  bannerImage
  format
  episodes
  averageScore
  seasonYear
  countryOfOrigin
  description
`;

type StoredShelf = { metas: Meta[]; t: number };

const STORAGE_KEY = "vayra.anime.shelves.v1";
const FRESH_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_STALE_MS = 48 * 60 * 60 * 1000;
const PERSIST_DESC_MAX = 300;
const PER_PAGE = 25;

const cache = new Map<string, StoredShelf>();
const inflightBatches = new Map<number, Promise<Record<string, Meta[]>>>();
const inflightPages = new Map<string, Promise<Meta[]>>();
let hydrated = false;
let flushTimer = 0;

function ensureHydrated(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, StoredShelf>;
    const now = Date.now();
    for (const [k, e] of Object.entries(raw)) {
      if (e && Array.isArray(e.metas) && typeof e.t === "number" && now - e.t < MAX_STALE_MS) {
        cache.set(k, e);
      }
    }
  } catch {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
}

function writeCacheNow(): void {
  if (typeof localStorage === "undefined") return;
  const now = Date.now();
  // This is a regenerable cache. Keep the freshest shelves within the per-key
  // cleanup threshold, without evicting other data when WebKit is full.
  let remaining = 256 * 1024 - STORAGE_KEY.length - 2;
  const rows: string[] = [];
  for (const [k, e] of [...cache.entries()].sort((a, b) => b[1].t - a[1].t)) {
    if (now - e.t >= MAX_STALE_MS) continue;
    const shelf = {
      t: e.t,
      metas: e.metas.map((m) =>
        m.description && m.description.length > PERSIST_DESC_MAX
          ? { ...m, description: `${m.description.slice(0, PERSIST_DESC_MAX)}...` }
          : m,
      ),
    };
    const row = `${JSON.stringify(k)}:${JSON.stringify(shelf)}`;
    if (row.length + 1 > remaining) continue;
    remaining -= row.length + 1;
    rows.push(row);
  }
  try {
    localStorage.setItem(STORAGE_KEY, `{${rows.join(",")}}`);
  } catch {
    // The full cache remains available in memory.
  }
}

function schedulePersist(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(writeCacheNow, 400);
}

registerEvictable("anilist-anime-shelves", (aggressive) => {
  if (aggressive) {
    cache.clear();
    return;
  }
  const now = Date.now();
  for (const [k, e] of cache) {
    if (now - e.t > CACHE_MAX_AGE()) cache.delete(k);
  }
});

function CACHE_MAX_AGE(): number {
  return MAX_STALE_MS;
}

function storageScopeKey(key: string): string {
  return adultContentHidden() ? `sfw:${key}` : `all:${key}`;
}

function mapMediaList(list: AnilistMedia[] | undefined | null): Meta[] {
  if (!list || list.length === 0) return [];
  const hideAdult = adultContentHidden();
  const out: Meta[] = [];
  const seenIds = new Set<string>();
  const seenFranchise = new Set<string>();
  for (const item of list) {
    const meta = anilistMediaToMeta(item);
    if (!meta) continue;
    const kitsuId = item.idMal != null ? cachedKitsuIdForMal(item.idMal) : undefined;
    const resolvedMeta = kitsuId
      ? { ...meta, id: `kitsu:${kitsuId}`, malId: item.idMal ?? meta.malId }
      : meta;
    if (seenIds.has(resolvedMeta.id)) continue;
    if (hideAdult && isAdultText(resolvedMeta.name, item.title.native)) continue;
    const fk = animeFranchiseKey(resolvedMeta.name);
    if (fk && seenFranchise.has(fk)) continue;
    seenIds.add(resolvedMeta.id);
    if (fk) seenFranchise.add(fk);
    out.push(resolvedMeta);
  }
  return out;
}

function isShelfFresh(key: string): boolean {
  ensureHydrated();
  const hit = cache.get(storageScopeKey(key));
  return !!hit && hit.metas.length > 0 && Date.now() - hit.t < FRESH_TTL_MS;
}

export function peekAnimeShelf(key: string): { metas: Meta[]; fresh: boolean } | null {
  ensureHydrated();
  const scoped = storageScopeKey(key);
  const hit = cache.get(scoped);
  if (!hit) return null;
  const age = Date.now() - hit.t;
  if (age >= MAX_STALE_MS) {
    cache.delete(scoped);
    return null;
  }
  return { metas: hit.metas, fresh: age < FRESH_TTL_MS };
}

function adultVar(): { isAdult?: false } {
  return adultContentHidden() ? { isAdult: false } : {};
}

function fetchBatch(batchIndex: number): Promise<Record<string, Meta[]>> {
  const existing = inflightBatches.get(batchIndex);
  if (existing) return existing;

  const defs = SHELF_DEFS.filter((d) => d.batch === batchIndex);
  const selection = defs
    .map(
      (d) =>
        `${d.alias}: Page(page: 1, perPage: $perPage) { media(${d.filter}) { ${MEDIA_FIELDS} } }`,
    )
    .join("\n");
  const query = `query ($perPage: Int, $isAdult: Boolean) {\n${selection}\n}`;

  const p = anilistRequest<Record<string, { media?: AnilistMedia[] } | null>>(
    query,
    { perPage: PER_PAGE, ...adultVar() },
    undefined,
    true,
  )
    .then((data) => {
      const partial: Record<string, Meta[]> = {};
      const now = Date.now();
      for (const d of defs) {
        const metas = mapMediaList(data?.[d.alias]?.media);
        if (metas.length > 0) {
          cache.set(storageScopeKey(d.key), { metas, t: now });
          partial[d.key] = metas;
        }
      }
      if (Object.keys(partial).length > 0) {
        schedulePersist();
      }
      return partial;
    })
    .finally(() => {
      inflightBatches.delete(batchIndex);
    });

  inflightBatches.set(batchIndex, p);
  return p;
}

export async function fetchAllAnimeShelves(
  onBatch?: (partial: Record<string, Meta[]>) => void,
): Promise<Record<string, Meta[]>> {
  ensureHydrated();
  const result: Record<string, Meta[]> = {};
  const neededBatches = new Set<number>();

  for (const def of SHELF_DEFS) {
    if (isShelfFresh(def.key)) {
      const hit = cache.get(storageScopeKey(def.key));
      if (hit) result[def.key] = hit.metas;
    } else {
      neededBatches.add(def.batch);
    }
  }

  if (Object.keys(result).length > 0) {
    onBatch?.({ ...result });
  }

  if (neededBatches.size === 0) {
    return result;
  }

  await Promise.allSettled(
    [...neededBatches].map((batchIdx) =>
      fetchBatch(batchIdx).then((partial) => {
        if (Object.keys(partial).length > 0) {
          Object.assign(result, partial);
          onBatch?.(partial);
        }
      }),
    ),
  );

  return result;
}

export async function fetchAnimeShelfPage(key: string, page = 1): Promise<Meta[]> {
  ensureHydrated();
  if (page <= 1) {
    const hit = peekAnimeShelf(key);
    if (hit?.fresh && hit.metas.length > 0) return hit.metas;
  }

  const def = SHELF_BY_KEY.get(key);
  if (!def) return [];

  const reqKey = `${storageScopeKey(key)}:${page}`;
  const existing = inflightPages.get(reqKey);
  if (existing) return existing;

  const query = `query ($page: Int, $perPage: Int, $isAdult: Boolean) {
    Page(page: $page, perPage: $perPage) {
      media(${def.filter}) {
        ${MEDIA_FIELDS}
      }
    }
  }`;

  const p = anilistRequest<{ Page?: { media?: AnilistMedia[] } | null }>(
    query,
    { page, perPage: PER_PAGE, ...adultVar() },
    undefined,
    true,
  )
    .then((data) => {
      const metas = mapMediaList(data?.Page?.media);
      if (page <= 1 && metas.length > 0) {
        cache.set(storageScopeKey(key), { metas, t: Date.now() });
        schedulePersist();
      }
      return metas;
    })
    .finally(() => {
      inflightPages.delete(reqKey);
    });

  inflightPages.set(reqKey, p);
  return p;
}

export function clearAnimeShelvesCacheForTest(): void {
  cache.clear();
  inflightBatches.clear();
  inflightPages.clear();
  hydrated = false;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = 0;
  }
}
