import type { Meta } from "@/lib/cinemeta";
import { registerEvictable } from "@/lib/maintenance";
import { adultContentHidden, isAdultText } from "@/lib/addons-store/adult-filter";
import { setItemWithRecovery } from "@/lib/storage-recovery";

const JIKAN = "https://api.jikan.moe/v4";

const ARM_KEY = "harbor.armcache";
const ARM_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type JikanPriority = "high" | "low";

type ArmEntry = { kitsu?: number; anilist?: number; t: number; neg?: boolean };
type ArmCache = Record<string, ArmEntry>;

function readCache(): ArmCache {
  try {
    return JSON.parse(localStorage.getItem(ARM_KEY) ?? "{}");
  } catch {
    return {};
  }
}

let armMem: ArmCache | null = null;
function getArmMem(): ArmCache {
  if (!armMem) armMem = readCache();
  return armMem;
}

export function cachedKitsuIdForMal(malId: number): number | undefined {
  const hit = getArmMem()[malId];
  if (hit && !hit.neg && Date.now() - hit.t < ARM_TTL_MS && hit.kitsu) {
    return hit.kitsu;
  }
  return undefined;
}

export type JikanAnime = {
  mal_id: number;
  title?: string;
  title_english?: string;
  title_japanese?: string;
  type?: string;
  status?: string;
  episodes?: number;
  duration?: string;
  rating?: string;
  score?: number;
  scored_by?: number;
  rank?: number;
  popularity?: number;
  members?: number;
  year?: number;
  synopsis?: string;
  aired?: { from?: string; to?: string };
  images?: {
    jpg?: { large_image_url?: string; image_url?: string };
    webp?: { large_image_url?: string; image_url?: string };
  };
  genres?: Array<{ name: string }>;
  studios?: Array<{ name: string }>;
  trailer?: { youtube_id?: string };
};

const SERIES_TYPES = new Set(["TV", "OVA", "ONA", "Special"]);

function bestPoster(a: JikanAnime): string | undefined {
  return (
    a.images?.webp?.large_image_url ??
    a.images?.jpg?.large_image_url ??
    a.images?.webp?.image_url ??
    a.images?.jpg?.image_url
  );
}

function bestTitle(a: JikanAnime): string {
  return a.title_english || a.title || a.title_japanese || "Unknown";
}

const FRANCHISE_STRIP_RX: RegExp[] = [
  /\s*[-:]?\s*(?:1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|11th|12th|First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|Final|Last)\s+(?:Season|Cour|Part)\b.*$/i,
  /\s*[-:]?\s*Season\s+\d+\b.*$/i,
  /\s+S\d+(?:\s|$).*/i,
  /\s*[-:]?\s*(?:Part|Cour|Chapter)\s+\d+\b.*$/i,
  /\s+(?:II|III|IV|V|VI|VII|VIII|IX|X)\s*$/,
];

export function stripFranchiseSuffix(name: string): string {
  let t = name;
  for (const rx of FRANCHISE_STRIP_RX) t = t.replace(rx, "");
  return t.replace(/[\s°'."’˚_:\-]+$/g, "").trim();
}

export function animeFranchiseKey(name: string): string {
  return stripFranchiseSuffix(name).toLowerCase();
}

function franchiseKey(a: JikanAnime): string {
  return animeFranchiseKey(a.title_english || a.title || a.title_japanese || "");
}

function franchiseAge(a: JikanAnime): number {
  if (a.year) return a.year;
  const m = a.aired?.from?.match(/^(\d{4})/);
  if (m) return parseInt(m[1], 10);
  return 9999;
}

function pickFranchiseAnchor(group: JikanAnime[]): JikanAnime {
  return [...group].sort((x, y) => {
    const da = franchiseAge(x);
    const db = franchiseAge(y);
    if (da !== db) return da - db;
    return x.mal_id - y.mal_id;
  })[0];
}

function toMeta(a: JikanAnime, id: string): Meta {
  const isSeries = !a.type || SERIES_TYPES.has(a.type);
  const releaseInfo = a.year
    ? String(a.year)
    : a.aired?.from
      ? a.aired.from.slice(0, 4)
      : undefined;
  const poster = bestPoster(a);
  return {
    id,
    type: isSeries ? "series" : "movie",
    name: bestTitle(a),
    malId: a.mal_id,
    poster,
    background: poster,
    description: a.synopsis,
    releaseInfo,
    imdbRating: typeof a.score === "number" ? a.score.toFixed(1) : undefined,
    genres: a.genres?.map((g) => g.name),
    trailerStreams: a.trailer?.youtube_id ? [{ ytId: a.trailer.youtube_id }] : undefined,
  };
}

function isAdultJikan(a: JikanAnime): boolean {
  if (a.rating?.startsWith("Rx")) return true;
  if (a.genres?.some((g) => g.name === "Hentai" || g.name === "Erotica")) return true;
  return isAdultText(a.title_english, a.title, a.title_japanese);
}

export function metasFromJikan(items: JikanAnime[]): Meta[] {
  if (items.length === 0) return [];
  if (adultContentHidden()) items = items.filter((a) => !isAdultJikan(a));

  const groups = new Map<string, JikanAnime[]>();
  for (const a of items) {
    const fk = franchiseKey(a);
    const arr = groups.get(fk) ?? [];
    arr.push(a);
    groups.set(fk, arr);
  }
  const anchorByFk = new Map<string, JikanAnime>();
  for (const [fk, group] of groups) {
    anchorByFk.set(fk, pickFranchiseAnchor(group));
  }

  const seenFk = new Set<string>();
  const ordered: JikanAnime[] = [];
  for (const a of items) {
    const fk = franchiseKey(a);
    if (seenFk.has(fk)) continue;
    seenFk.add(fk);
    const anchor = anchorByFk.get(fk);
    if (anchor) ordered.push(anchor);
  }

  const mapped = ordered.map((a) => {
    const kitsuId = cachedKitsuIdForMal(a.mal_id);
    const id = kitsuId ? `kitsu:${kitsuId}` : `mal:${a.mal_id}`;
    return toMeta(a, id);
  });

  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const out: Meta[] = [];
  for (const m of mapped) {
    const nameKey = m.name.trim().toLowerCase();
    if (seenIds.has(m.id) || seenNames.has(nameKey)) continue;
    seenIds.add(m.id);
    seenNames.add(nameKey);
    out.push(m);
  }
  return out;
}

const inflight = new Map<string, Promise<Meta[]>>();
const cache = new Map<string, { metas: Meta[]; t: number }>();
const CACHE_FRESH_TTL = 6 * 60 * 60 * 1000;
const CACHE_MAX_STALE = 48 * 60 * 60 * 1000;

const CATALOG_KEY = "harbor.jikancatalog2";
const CATALOG_MAX = 60;
const PERSIST_DESC_MAX = 500;

let catalogHydrated = false;

function ensureCatalogHydrated(): void {
  if (catalogHydrated) return;
  catalogHydrated = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = JSON.parse(localStorage.getItem(CATALOG_KEY) ?? "{}") as Record<
      string,
      { metas: Meta[]; t: number }
    >;
    const now = Date.now();
    for (const [k, e] of Object.entries(raw)) {
      if (e && Array.isArray(e.metas) && typeof e.t === "number" && now - e.t < CACHE_MAX_STALE) {
        cache.set(k, e);
      }
    }
  } catch {
    try {
      localStorage.removeItem(CATALOG_KEY);
    } catch {
      /* ignore */
    }
  }
}

let catalogFlushTimer = 0;

function persistCatalog(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  window.clearTimeout(catalogFlushTimer);
  catalogFlushTimer = window.setTimeout(() => {
    const now = Date.now();
    const entries = [...cache.entries()]
      .filter(([, e]) => now - e.t < CACHE_MAX_STALE)
      .sort((a, b) => b[1].t - a[1].t)
      .slice(0, CATALOG_MAX)
      .map(([k, e]) => [
        k,
        {
          t: e.t,
          metas: e.metas.map((m) =>
            m.description && m.description.length > PERSIST_DESC_MAX
              ? { ...m, description: `${m.description.slice(0, PERSIST_DESC_MAX)}...` }
              : m,
          ),
        },
      ]);
    setItemWithRecovery(CATALOG_KEY, JSON.stringify(Object.fromEntries(entries)));
  }, 800);
}

registerEvictable("jikan-catalog", (aggressive) => {
  if (aggressive) return cache.clear();
  const now = Date.now();
  for (const [k, e] of cache) if (now - e.t > CACHE_MAX_STALE) cache.delete(k);
});

const MIN_INTERVAL_MS = 350;

type QueuedFetch = {
  url: string;
  signal: AbortSignal;
  timeoutMs?: number;
  resolve: (r: Response) => void;
  reject: (e: unknown) => void;
};

const highQueue: QueuedFetch[] = [];
const lowQueue: QueuedFetch[] = [];
let lastStartAt = 0;
let pauseUntil = 0;
let drainTimer: ReturnType<typeof setTimeout> | null = null;

function nextLiveEntry(): QueuedFetch | null {
  while (highQueue.length > 0) {
    const entry = highQueue.shift()!;
    if (!entry.signal.aborted) return entry;
  }
  while (lowQueue.length > 0) {
    const entry = lowQueue.shift()!;
    if (!entry.signal.aborted) return entry;
  }
  return null;
}

function hasQueuedEntries(): boolean {
  return highQueue.length > 0 || lowQueue.length > 0;
}

function runPump(): void {
  if (drainTimer != null) return;
  if (!hasQueuedEntries()) return;

  const nextSlotAt = Math.max(lastStartAt + MIN_INTERVAL_MS, pauseUntil);
  const wait = Math.max(0, nextSlotAt - Date.now());
  if (wait > 0) {
    drainTimer = setTimeout(() => {
      drainTimer = null;
      runPump();
    }, wait);
    return;
  }

  const entry = nextLiveEntry();
  if (!entry) return;

  lastStartAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let signal: AbortSignal = entry.signal;
  if (entry.timeoutMs != null) {
    const localAc = new AbortController();
    const onParentAbort = () => localAc.abort(entry.signal.reason);
    if (entry.signal.aborted) {
      localAc.abort(entry.signal.reason);
    } else {
      entry.signal.addEventListener("abort", onParentAbort, { once: true });
    }
    timer = setTimeout(() => localAc.abort(new DOMException("Timeout", "AbortError")), entry.timeoutMs);
    signal = localAc.signal;
  }

  void fetch(entry.url, { signal })
    .then((res) => {
      if (timer != null) clearTimeout(timer);
      if (res.status === 429) {
        pauseUntil = Math.max(pauseUntil, Date.now() + 1500);
      }
      entry.resolve(res);
    })
    .catch((err) => {
      if (timer != null) clearTimeout(timer);
      entry.reject(err);
    });

  if (hasQueuedEntries()) {
    const nextWait = Math.max(MIN_INTERVAL_MS, pauseUntil - Date.now());
    drainTimer = setTimeout(() => {
      drainTimer = null;
      runPump();
    }, nextWait);
  }
}

function scheduleDrain(): void {
  runPump();
}

export function throttledJikanFetch(
  url: string,
  signal: AbortSignal,
  priority: JikanPriority = "high",
  timeoutMs?: number,
): Promise<Response> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<Response>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const wrapped: QueuedFetch = {
      url,
      signal,
      timeoutMs,
      resolve: (res) => {
        signal.removeEventListener("abort", onAbort);
        resolve(res);
      },
      reject: (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    };
    if (priority === "low") lowQueue.push(wrapped);
    else highQueue.push(wrapped);
    scheduleDrain();
  });
}

export function jikanQueryKey(path: string, params: Record<string, string | number> = {}): string {
  const effective = adultContentHidden() ? { sfw: "true", ...params } : params;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(effective)) qs.set(k, String(v));
  return `${path}?${qs.toString()}`;
}

export function peekJikanKey(key: string): { metas: Meta[]; fresh: boolean } | null {
  ensureCatalogHydrated();
  const hit = cache.get(key);
  if (!hit) return null;
  const age = Date.now() - hit.t;
  if (age >= CACHE_MAX_STALE) {
    cache.delete(key);
    return null;
  }
  return {
    metas: hit.metas,
    fresh: age < CACHE_FRESH_TTL,
  };
}

async function jikanQuery(
  path: string,
  params: Record<string, string | number> = {},
  priority: JikanPriority = "high",
): Promise<Meta[]> {
  ensureCatalogHydrated();
  const key = jikanQueryKey(path, params);

  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_FRESH_TTL) return hit.metas;

  const existing = inflight.get(key);
  if (existing) return existing;

  const queryStr = key.slice(path.length + 1);
  const p = (async () => {
    const url = `${JIKAN}${path}${queryStr ? `?${queryStr}` : ""}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const ac = new AbortController();
      try {
        const r = await throttledJikanFetch(url, ac.signal, priority, 12000);
        if (r.status === 429) {
          const backoff = 2000 * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, backoff));
          continue;
        }
        if (!r.ok) return [];
        const j = await r.json();
        const items: JikanAnime[] = j?.data ?? [];
        const metas = metasFromJikan(items);
        cache.set(key, { metas, t: Date.now() });
        persistCatalog();
        return metas;
      } catch {
        return [];
      }
    }
    return [];
  })();

  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}

export const jikanAiringNow = (page = 1) => jikanQuery("/seasons/now", { page });
export const jikanUpcoming = (page = 1) => jikanQuery("/seasons/upcoming", { page });
export const jikanTopAnime = (page = 1) => jikanQuery("/top/anime", { page });
export const jikanTopAiring = (page = 1) => jikanQuery("/top/anime", { filter: "airing", page });
export const jikanTopPopular = (page = 1) => jikanQuery("/top/anime", { filter: "bypopularity", page });
export const jikanTopMovies = (page = 1) => jikanQuery("/top/anime", { type: "movie", page });
export const jikanTopTv = (page = 1) => jikanQuery("/top/anime", { type: "tv", page });
export const jikanNewReleases = (page = 1) =>
  jikanQuery("/anime", {
    order_by: "start_date",
    sort: "desc",
    status: "airing",
    min_score: 6,
    page,
  });

export const peekJikanAiringNow = (page = 1) => peekJikanKey(jikanQueryKey("/seasons/now", { page }));
export const peekJikanUpcoming = (page = 1) => peekJikanKey(jikanQueryKey("/seasons/upcoming", { page }));
export const peekJikanTopAnime = (page = 1) => peekJikanKey(jikanQueryKey("/top/anime", { page }));
export const peekJikanTopAiring = (page = 1) =>
  peekJikanKey(jikanQueryKey("/top/anime", { filter: "airing", page }));
export const peekJikanTopPopular = (page = 1) =>
  peekJikanKey(jikanQueryKey("/top/anime", { filter: "bypopularity", page }));
export const peekJikanTopMovies = (page = 1) =>
  peekJikanKey(jikanQueryKey("/top/anime", { type: "movie", page }));
export const peekJikanTopTv = (page = 1) =>
  peekJikanKey(jikanQueryKey("/top/anime", { type: "tv", page }));

export const GENRE = {
  Action: 1,
  Adventure: 2,
  Comedy: 4,
  Drama: 8,
  Fantasy: 10,
  Horror: 14,
  Mystery: 7,
  Romance: 22,
  SciFi: 24,
  SliceOfLife: 36,
  Sports: 30,
  Supernatural: 37,
  Thriller: 41,
  Mecha: 18,
  Music: 19,
  Psychological: 40,
} as const;

export const jikanByGenre = (genreId: number, page = 1) =>
  jikanQuery("/anime", {
    genres: genreId,
    order_by: "score",
    sort: "desc",
    min_score: 7,
    sfw: "true",
    page,
  });

export const peekJikanByGenre = (genreId: number, page = 1) =>
  peekJikanKey(
    jikanQueryKey("/anime", {
      genres: genreId,
      order_by: "score",
      sort: "desc",
      min_score: 7,
      sfw: "true",
      page,
    }),
  );

export const jikanSearchByTitle = (title: string, limit = 1, priority: JikanPriority = "high") =>
  jikanQuery(
    "/anime",
    {
      q: title,
      limit,
      sfw: "true",
    },
    priority,
  );

export async function jikanResolveMalId(
  title: string,
  priority: JikanPriority = "high",
): Promise<number | null> {
  const url = `${JIKAN}/anime?q=${encodeURIComponent(title)}&limit=1&sfw=true&order_by=popularity&sort=desc`;
  const ac = new AbortController();
  try {
    const r = await throttledJikanFetch(url, ac.signal, priority, 12000);
    if (!r.ok) return null;
    const j = await r.json();
    const items: Array<{ mal_id?: number }> = j?.data ?? [];
    return items[0]?.mal_id ?? null;
  } catch {
    return null;
  }
}

export async function jikanRecommendationsForMalId(
  malId: number,
  priority: JikanPriority = "high",
): Promise<Meta[]> {
  const url = `${JIKAN}/anime/${malId}/recommendations`;
  const ac = new AbortController();
  try {
    const r = await throttledJikanFetch(url, ac.signal, priority, 12000);
    if (!r.ok) return [];
    const j = await r.json();
    const items: Array<{ entry?: JikanAnime; votes?: number }> = j?.data ?? [];
    items.sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
    const animes = items
      .map((it) => it.entry)
      .filter((e): e is JikanAnime => !!e?.mal_id)
      .slice(0, 12);
    if (animes.length === 0) return [];
    return metasFromJikan(animes);
  } catch {
    return [];
  }
}

export const jikanByEra = (start: string, end: string, page = 1) =>
  jikanQuery("/anime", {
    start_date: start,
    end_date: end,
    order_by: "score",
    sort: "desc",
    min_score: 7.5,
    sfw: "true",
    page,
  });

export const peekJikanByEra = (start: string, end: string, page = 1) =>
  peekJikanKey(
    jikanQueryKey("/anime", {
      start_date: start,
      end_date: end,
      order_by: "score",
      sort: "desc",
      min_score: 7.5,
      sfw: "true",
      page,
    }),
  );

const GEM_MEMBER_CEILING = 350_000;
const GEM_SCORED_BY_FLOOR = 4_000;

const SEQUEL_RX = /\b(?:1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|11th|12th|Final|Last|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth)\s+(?:Season|Cour|Part)\b|\bSeason\s+\d+\b|\bS\d+\b|\b(?:Part|Cour)\s+\d+\b|\s(?:II|III|IV|V|VI|VII|VIII|IX|X)$/i;

function isSequelTitle(a: JikanAnime): boolean {
  const candidates = [a.title_english, a.title, a.title_japanese].filter(Boolean) as string[];
  return candidates.some((t) => SEQUEL_RX.test(t));
}

async function fetchRawAnimePage(
  params: Record<string, string | number>,
  priority: JikanPriority = "high",
): Promise<JikanAnime[]> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) qs.set(k, String(v));
  const url = `${JIKAN}/anime?${qs.toString()}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ac = new AbortController();
    try {
      const r = await throttledJikanFetch(url, ac.signal, priority, 8000);
      if (r.status === 429) {
        await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
        continue;
      }
      if (!r.ok) return [];
      const j = await r.json();
      return (j?.data ?? []) as JikanAnime[];
    } catch {
      return [];
    }
  }
  return [];
}

function gemsCacheKey(page: number): string {
  return `/__gems__?page=${page}`;
}

export function peekJikanUnderratedGems(page = 1): { metas: Meta[]; fresh: boolean } | null {
  return peekJikanKey(gemsCacheKey(page));
}

export async function jikanUnderratedGems(
  page = 1,
  priority: JikanPriority = "high",
): Promise<Meta[]> {
  ensureCatalogHydrated();
  const key = gemsCacheKey(page);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_FRESH_TTL) return hit.metas;

  const existing = inflight.get(key);
  if (existing) return existing;

  const p = (async () => {
    const [p1, p2] = await Promise.all([
      fetchRawAnimePage(
        {
          order_by: "members",
          sort: "asc",
          min_score: 7.8,
          sfw: "true",
          type: "tv",
          page: page * 2 - 1,
        },
        priority,
      ),
      fetchRawAnimePage(
        {
          order_by: "members",
          sort: "asc",
          min_score: 7.8,
          sfw: "true",
          type: "tv",
          page: page * 2,
        },
        priority,
      ),
    ]);
    const raw = [...p1, ...p2];
    const seen = new Set<number>();
    const filtered: JikanAnime[] = [];
    for (const a of raw) {
      if (seen.has(a.mal_id)) continue;
      if ((a.members ?? 0) > GEM_MEMBER_CEILING) continue;
      if ((a.scored_by ?? 0) < GEM_SCORED_BY_FLOOR) continue;
      if (isSequelTitle(a)) continue;
      seen.add(a.mal_id);
      filtered.push(a);
    }
    filtered.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const metas = metasFromJikan(filtered);
    cache.set(key, { metas, t: Date.now() });
    persistCatalog();
    return metas;
  })();

  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}

export function clearJikanCacheForTest(): void {
  cache.clear();
  inflight.clear();
  catalogHydrated = false;
  armMem = null;
  highQueue.length = 0;
  lowQueue.length = 0;
  lastStartAt = 0;
  pauseUntil = 0;
  if (drainTimer != null) {
    clearTimeout(drainTimer);
    drainTimer = null;
  }
}
