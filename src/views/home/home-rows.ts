import { createAddonCatalogFetcher, normalizeName, type AddonRow } from "@/lib/addons";
import { fetchAnilistTopAnime, fetchAnilistTrendingAnime } from "@/lib/anilist/browse";
import { topMovies, topSeries, type Meta } from "@/lib/cinemeta";
import {
  jikanNewReleases,
  jikanTopAiring,
  stripFranchiseSuffix,
} from "@/lib/providers/jikan";
import { tmdbMovieRow, tmdbRecentMovies, tmdbSeriesRow, tmdbTrending } from "@/lib/providers/tmdb";
import { type Settings } from "@/lib/settings";
import type { HomeRow, RowSpec } from "./home-types";
import type { RequestDiagnostics } from "@/lib/request-outcome";

export const MAX_PER_ROW = 30;

export function buildTmdbSpecs(settings: Settings, diagnostics?: RequestDiagnostics): RowSpec[] {
  const key = settings.tmdbKey;
  const region = settings.region;
  return [
    { key: "tmdb-trending-movies", type: "movie", name: "Trending This Week", fetcher: (p) => tmdbTrending(key, "movie", "week", p, diagnostics) },
    { key: "tmdb-recent-movies", type: "movie", name: "Recent releases", fetcher: (p) => tmdbRecentMovies(key, p, diagnostics) },
    { key: "tmdb-trending-tv", type: "series", name: "Trending Series", fetcher: (p) => tmdbTrending(key, "tv", "week", p, diagnostics) },
    { key: "tmdb-on-the-air", type: "series", name: "On The Air", fetcher: (p) => tmdbSeriesRow(key, "on_the_air", p, diagnostics) },
    { key: "tmdb-top-rated-tv", type: "series", name: "Top Rated Series", fetcher: (p) => tmdbSeriesRow(key, "top_rated", p, diagnostics) },
    { key: "tmdb-top-rated-movies", type: "movie", name: "Top Rated Movies", fetcher: (p) => tmdbMovieRow(key, "top_rated", region, p, diagnostics) },
  ];
}

type HomeBatch = { rows: HomeRow[]; hero: Meta[] };
type Preview = (batch: HomeBatch) => void;

export async function buildTmdbRows(settings: Settings, diagnostics?: RequestDiagnostics, preview?: Preview) {
  const specs = buildTmdbSpecs(settings, diagnostics);
  const pages = specs.map((s) => s.fetcher(1).catch(() => {
    if (diagnostics) diagnostics.failed = true;
    return [] as Meta[];
  }));
  if (preview) {
    const first = await pages[0];
    if (first.length) preview(tmdbBatch(specs.slice(0, 1), [first]));
  }
  return tmdbBatch(specs, await Promise.all(pages));
}

function tmdbBatch(specs: RowSpec[], firstPages: Meta[][]): HomeBatch {
  const rows: HomeRow[] = specs
    .map((spec, i) => ({
      key: spec.key,
      type: spec.type,
      name: spec.name,
      metas: firstPages[i],
      page: 1,
      hasMore: firstPages[i].length > 0,
      noDedup: spec.noDedup,
      fetcher: spec.fetcher,
    }))
    .filter((r) => r.metas.length > 0);

  const byKey = (k: string) => rows.find((r) => r.key === k)?.metas ?? [];
  const hero = [
    byKey("tmdb-trending-movies")[0],
    byKey("tmdb-trending-tv")[0],
    byKey("tmdb-recent-movies")[0],
    byKey("tmdb-on-the-air")[0],
  ].filter(Boolean) as Meta[];
  return { rows, hero };
}

export async function buildCinemetaRows(diagnostics?: RequestDiagnostics, preview?: Preview) {
  const emptyOnFailure = () => { if (diagnostics) diagnostics.failed = true; return [] as Meta[]; };
  const movie = (genre?: string) => topMovies(genre, 0, diagnostics).catch(emptyOnFailure);
  const seriesCatalog = (genre?: string) => topSeries(genre, 0, diagnostics).catch(emptyOnFailure);
  const pages = [
    movie(), seriesCatalog(), movie("Drama"), movie("Comedy"), movie("Action"),
    movie("Sci-Fi"), movie("Thriller"), movie("Animation"), movie("Horror"),
    movie("Romance"), movie("Adventure"), movie("Documentary"), movie("Mystery"),
    movie("Fantasy"), seriesCatalog("Drama"), seriesCatalog("Comedy"), seriesCatalog("Crime"),
  ];
  if (preview) {
    const first = await pages[0];
    if (first.length) preview(cinemetaBatch([first]));
  }
  return cinemetaBatch(await Promise.all(pages));
}

function cinemetaBatch(pages: Meta[][]): HomeBatch {
  const [
    movies, series = [], mDrama = [], mComedy = [], mAction = [], mScifi = [],
    mThriller = [], mAnimation = [], mHorror = [], mRomance = [], mAdventure = [],
    mDocumentary = [], mMystery = [], mFantasy = [], sDrama = [], sComedy = [], sCrime = [],
  ] = pages;
  const make = (
    key: string,
    type: "movie" | "series",
    name: string,
    metas: Meta[],
  ): HomeRow => ({ key, type, name, metas, page: 1, hasMore: false });
  const rows: HomeRow[] = [
    make("cm-top-movies", "movie", "Top 10 on Stremio", movies.slice(0, 10)),
    make("cm-popular", "movie", "Popular Movies", movies.slice(10, 40)),
    make("cm-drama", "movie", "Top 10 Drama", mDrama.slice(0, 10)),
    make("cm-trending-tv", "series", "Trending Series", series.slice(0, 30)),
    make("cm-comedy", "movie", "Top 10 Comedy", mComedy.slice(0, 10)),
    make("cm-action", "movie", "Action Hits", mAction.slice(0, 30)),
    make("cm-scifi", "movie", "Sci-Fi & Fantasy", mScifi.slice(0, 30)),
    make("cm-thriller", "movie", "Thrillers", mThriller.slice(0, 30)),
    make("cm-animation", "movie", "Animated Movies", mAnimation.slice(0, 30)),
    make("cm-horror", "movie", "Horror", mHorror.slice(0, 30)),
    make("cm-romance", "movie", "Romance", mRomance.slice(0, 30)),
    make("cm-adventure", "movie", "Adventure", mAdventure.slice(0, 30)),
    make("cm-documentary", "movie", "Documentaries", mDocumentary.slice(0, 30)),
    make("cm-mystery", "movie", "Mystery", mMystery.slice(0, 30)),
    make("cm-fantasy", "movie", "Fantasy", mFantasy.slice(0, 30)),
    make("cm-drama-tv", "series", "Drama Series", sDrama.slice(0, 30)),
    make("cm-comedy-tv", "series", "Comedy Series", sComedy.slice(0, 30)),
    make("cm-crime-tv", "series", "Crime Series", sCrime.slice(0, 30)),
  ].filter((r) => r.metas.length > 0);
  const hero = [movies[0], series[0], mDrama[0], mComedy[0], mAction[0], mScifi[0]]
    .filter(Boolean) as Meta[];
  return { rows, hero };
}

export async function buildAnimeHomeRows(): Promise<HomeRow[]> {
  const cleanMetas = (list: Meta[]): Meta[] =>
    list.map((m) => {
      const cleaned = stripFranchiseSuffix(m.name);
      return cleaned === m.name ? m : { ...m, name: cleaned };
    });
  const fetchMany = async (
    fn: (page: number) => Promise<Meta[]>,
    pages: number,
  ): Promise<Meta[]> => {
    const results = await Promise.all(
      Array.from({ length: pages }, (_, i) => fn(i + 1).catch(() => [] as Meta[])),
    );
    const seen = new Set<string>();
    const out: Meta[] = [];
    for (const list of results) {
      for (const m of list) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        out.push(m);
      }
    }
    return out;
  };
  try {
    const [jikanAiring, jikanNewest] = await Promise.all([
      fetchMany(jikanTopAiring, 1),
      fetchMany(jikanNewReleases, 1),
    ]);
    const airing =
      jikanAiring.length >= 6
        ? jikanAiring
        : await fetchAnilistTrendingAnime(30).catch(() => jikanAiring);
    const airingIds = new Set(airing.map((m) => m.id));
    const newestRaw =
      jikanNewest.length >= 6
        ? jikanNewest
        : (await fetchAnilistTopAnime(30).catch(() => jikanNewest)).filter(
            (m) => !airingIds.has(m.id),
          );
    const newest = newestRaw.length > 0 ? newestRaw : jikanNewest;
    const out: HomeRow[] = [];
    if (airing.length >= 6) {
      out.push({
        key: "anime-airing",
        type: "series",
        name: "Trending Anime",
        metas: cleanMetas(airing).slice(0, 60),
        page: 1,
        hasMore: false,
        noDedup: true,
      });
    }
    if (newest.length >= 6) {
      out.push({
        key: "anime-new",
        type: "series",
        name: "New Anime Releases",
        metas: cleanMetas(newest).slice(0, 60),
        page: 1,
        hasMore: false,
        noDedup: true,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Weaves anime curated rows prominently near the top of Home rather than burying
 * them at the bottom after all movie/series rails.
 */
export function interleaveAnimeRows(mainRows: HomeRow[], animeRows: HomeRow[]): HomeRow[] {
  if (animeRows.length === 0) return mainRows;
  if (mainRows.length === 0) return animeRows;

  const out = [...mainRows];
  const insertAt2 = Math.min(2, out.length);
  out.splice(insertAt2, 0, animeRows[0]);
  if (animeRows[1]) {
    const insertAt5 = Math.min(5, out.length);
    out.splice(insertAt5, 0, animeRows[1]);
  }
  if (animeRows.length > 2) {
    out.push(...animeRows.slice(2));
  }
  return out;
}

/**
 * Mixes a flagship anime title into slot 2 of the fallback Home hero pool
 * so the top banner showcases movies, series, and anime together.
 */
export function mixAnimeIntoHeroPool(baseHero: Meta[], animeRows: HomeRow[]): Meta[] {
  if (animeRows.length === 0) return baseHero;
  const existingIds = new Set(baseHero.map((m) => m.id));
  const candidates = animeRows.flatMap((r) => r.metas);
  const pick =
    candidates.find((m) => !existingIds.has(m.id) && Boolean(m.background)) ??
    candidates.find((m) => !existingIds.has(m.id) && Boolean(m.poster));
  if (!pick) return baseHero;

  const out = [...baseHero];
  const idx = Math.min(2, out.length);
  out.splice(idx, 0, pick);
  return out;
}

const STREAMING_SERVICE_PATTERNS = [
  /\bnetflix\b/,
  /\bdisney\s*\+?\b/,
  /\bdisney\s*plus\b/,
  /\bhulu\b/,
  /\bprime\s*video\b/,
  /\bamazon\s*prime\b/,
  /\bapple\s*tv\s*\+?\b/,
  /\bappletv\b/,
  /\bhbo\s*max\b/,
  /\bmax\b/,
  /\bparamount\s*\+?\b/,
  /\bpeacock\b/,
  /\bstarz\b/,
  /\bshowtime\b/,
  /\bcrunchyroll\b/,
];

export function isStreamingServiceRow(name: string): boolean {
  const n = (name ?? "").toLowerCase();
  return STREAMING_SERVICE_PATTERNS.some((rx) => rx.test(n));
}

export function mergeRows(
  built: HomeRow[],
  addons: AddonRow[],
  opts: { dedup?: boolean } = {},
): HomeRow[] {
  const dedup = opts.dedup ?? true;
  const seen = new Set<string>();
  const out: HomeRow[] = [];
  for (const r of built) {
    if (dedup) seen.add(normalizeName(r.name, r.type));
    out.push(r);
  }
  for (const a of addons) {
    if (dedup) {
      const key = normalizeName(a.name, a.type);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const step = a.metas.length;
    const more = a.more;
    const origin = a.metas[0]?.addonOrigin;
    const canPage = !!more && step > 0;
    out.push({
      key: a.key,
      type: a.type as "movie" | "series",
      name: a.name,
      metas: a.metas,
      page: 1,
      hasMore: canPage,
      fetcher:
        canPage && more
          ? createAddonCatalogFetcher(more, {
              initialPageSize: step,
              mapMeta: origin ? (m) => ({ ...m, addonOrigin: origin }) : undefined,
            })
          : undefined,
    });
  }
  return out;
}
