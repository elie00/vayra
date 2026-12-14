import { meta as cinemetaMeta } from "./cinemeta";
import { library, type LibraryItem } from "./stremio";
import { readLocalEntries } from "./watchlist";
import { fetchWatchlist as fetchTraktWatchlist } from "./trakt/watchlist";
import { tvmazeUpcoming } from "./providers/tvmaze";
import {
  tmdbFindByImdb,
  tmdbMovieRelease,
  tmdbTvUpcoming,
} from "./providers/tmdb/tmdb-calendar";
import { aniZipByAnilist, aniZipByKitsu, aniZipByMal, pickEpisodeTitle } from "./providers/anizip";
import { readLibrarySnapshot } from "@/views/home/home-snapshot";
import type { CalendarItem } from "./calendar";

const SERIES_LIMIT = 80;
const MOVIE_LIMIT = 80;
const TMDB_CONCURRENCY = 12;
const TVMAZE_CONCURRENCY = 6;

export type SavedCandidate = {
  id: string;
  type: "movie" | "series";
  name: string;
  mtime: number;
  temp: boolean;
};

type Candidate = SavedCandidate;

type ResolvedEpisode = {
  season: number;
  number: number;
  name: string;
  airDate: string;
  image: string | null;
  overview: string;
  voteAverage: number;
};

type ResolvedSeries = {
  name: string;
  poster: string | null;
  isAnime: boolean;
  episodes: ResolvedEpisode[];
};

const CACHE_TTL_MS = 30 * 60 * 1000;
const seriesCache = new Map<string, { at: number; series: ResolvedSeries | null }>();
const movieCache = new Map<string, { at: number; movie: CalendarItem | null }>();

function wideWindow(): (iso: string) => boolean {
  const lo = Date.now() - 31 * 864e5;
  const hi = Date.now() + 400 * 864e5;
  return (iso) => {
    if (!iso) return false;
    const t = Date.parse(iso);
    return Number.isFinite(t) && t >= lo && t <= hi;
  };
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function inMonthFactory(year: number, month: number): (iso: string) => boolean {
  return (iso) => {
    if (!iso) return false;
    const [y, m] = iso.split("-").map(Number);
    return y === year && (m ?? 0) - 1 === month;
  };
}

function isAnimationGenre(genres: string[] | undefined): boolean {
  if (!genres) return false;
  return genres.some((g) => {
    const l = g.toLowerCase();
    return l === "animation" || l === "anime";
  });
}

function isAnimeId(id: string): boolean {
  return id.startsWith("kitsu:") || id.startsWith("mal:") || id.startsWith("anilist:");
}

function animeNumericId(id: string): number | null {
  const n = Number(id.split(":")[1]);
  return Number.isFinite(n) ? n : null;
}

async function animeUpcoming(
  id: string,
  inWindow: (date: string) => boolean,
): Promise<ResolvedSeries | null> {
  const numId = animeNumericId(id);
  if (numId == null) return null;
  const mapping = id.startsWith("kitsu:")
    ? await aniZipByKitsu(numId)
    : id.startsWith("mal:")
      ? await aniZipByMal(numId)
      : await aniZipByAnilist(numId);
  if (!mapping?.episodes) return null;
  const episodes: ResolvedEpisode[] = [];
  for (const [k, ep] of Object.entries(mapping.episodes)) {
    const date = (ep.airDate ?? ep.airDateUtc ?? "").slice(0, 10);
    if (!date || !inWindow(date)) continue;
    episodes.push({
      season: ep.seasonNumber ?? 1,
      number: ep.episodeNumber ?? (Number(k) || 0),
      name: pickEpisodeTitle(ep) ?? "",
      airDate: date,
      image: ep.image ?? null,
      overview: ep.overview ?? "",
      voteAverage: 0,
    });
  }
  return {
    name: mapping.titles?.en ?? mapping.titles?.["x-jat"] ?? "",
    poster: null,
    isAnime: true,
    episodes,
  };
}

async function tmdbSeries(
  id: string,
  inWindow: (date: string) => boolean,
  tmdbKey: string,
): Promise<ResolvedSeries | null> {
  let tvId: number | null = null;
  if (id.startsWith("tmdb:tv:")) tvId = Number(id.split(":")[2]);
  else if (id.startsWith("tt")) tvId = (await tmdbFindByImdb(tmdbKey, id.split(":")[0])).tvId;
  if (tvId == null || !Number.isFinite(tvId)) return null;
  return tmdbTvUpcoming(tmdbKey, tvId, inWindow);
}

async function cinemetaSeriesUpcoming(
  id: string,
  inWindow: (date: string) => boolean,
): Promise<ResolvedSeries | null> {
  const imdb = id.startsWith("tt") ? id.split(":")[0] : null;
  if (!imdb) return null;
  const m = await cinemetaMeta("series", imdb).catch(() => null);
  if (!m?.videos) return null;
  const episodes: ResolvedEpisode[] = [];
  for (const v of m.videos) {
    const date = (v.released ?? v.firstAired ?? "").slice(0, 10);
    if (!date || !inWindow(date)) continue;
    const number = v.episode ?? v.number;
    if (number == null) continue;
    episodes.push({
      season: v.season ?? 0,
      number,
      name: v.name ?? v.title ?? "",
      airDate: date,
      image: v.thumbnail ?? null,
      overview: "",
      voteAverage: 0,
    });
  }
  if (episodes.length === 0) return null;
  return { name: m.name, poster: m.poster ?? null, isAnime: isAnimationGenre(m.genres), episodes };
}

async function seriesUpcoming(
  c: Candidate,
  inWindow: (date: string) => boolean,
  tmdbKey: string,
): Promise<ResolvedSeries | null> {
  if (isAnimeId(c.id)) return animeUpcoming(c.id, inWindow);
  if (c.id.startsWith("tt")) {
    const cm = await cinemetaSeriesUpcoming(c.id, inWindow);
    if (cm) return cm;
  }
  if (tmdbKey) {
    const t = await tmdbSeries(c.id, inWindow, tmdbKey).catch(() => null);
    if (t) return t;
  } else if (c.id.startsWith("tt")) {
    const up = await tvmazeUpcoming(c.id.split(":")[0], inWindow).catch(() => null);
    if (up) {
      return {
        name: up.show.name,
        poster: up.show.image,
        isAnime: up.show.isAnime,
        episodes: up.episodes.map((e) => ({
          season: e.season,
          number: e.number,
          name: e.name,
          airDate: e.airdate,
          image: e.image,
          overview: e.summary,
          voteAverage: 0,
        })),
      };
    }
  }
  return null;
}

async function movieRelease(
  c: Candidate,
  inWindow: (date: string) => boolean,
  tmdbKey: string,
): Promise<CalendarItem | null> {
  const imdb = c.id.startsWith("tt") ? c.id.split(":")[0] : null;
  let movieId: number | null = null;
  if (c.id.startsWith("tmdb:movie:")) movieId = Number(c.id.split(":")[2]);
  else if (imdb && tmdbKey) movieId = (await tmdbFindByImdb(tmdbKey, imdb)).movieId;

  if (movieId != null && Number.isFinite(movieId) && tmdbKey) {
    const m = await tmdbMovieRelease(tmdbKey, movieId);
    if (!m || !inWindow(m.releaseDate)) return null;
    return {
      id: c.id,
      imdbId: imdb,
      type: "movie",
      name: m.name || c.name,
      poster: m.poster,
      background: m.background,
      releaseDate: m.releaseDate,
      isAnime: m.isAnime,
      overview: m.overview,
      voteAverage: m.voteAverage,
    };
  }
  if (imdb) {
    const m = await cinemetaMeta("movie", imdb);
    if (!m) return null;
    const date = (m.releaseDate ?? "").slice(0, 10);
    if (!inWindow(date)) return null;
    return {
      id: m.id,
      imdbId: imdb,
      type: "movie",
      name: m.name,
      poster: m.poster ?? null,
      background: m.background ?? null,
      releaseDate: date,
      isAnime: isAnimationGenre(m.genres),
      overview: m.description ?? "",
      voteAverage: parseFloat(m.imdbRating ?? "0") || 0,
    };
  }
  return null;
}

function gatherCandidates(
  stremio: LibraryItem[],
  local: ReturnType<typeof readLocalEntries>,
  trakt: Awaited<ReturnType<typeof fetchTraktWatchlist>>,
): Candidate[] {
  const byId = new Map<string, Candidate>();
  const add = (c: Candidate) => {
    const prev = byId.get(c.id);
    if (!prev) byId.set(c.id, c);
    else
      byId.set(c.id, {
        ...prev,
        temp: prev.temp && c.temp,
        mtime: Math.max(prev.mtime, c.mtime),
        name: prev.name || c.name,
      });
  };
  for (const i of stremio) {
    if (i.removed) continue;
    add({
      id: i._id,
      type: i.type === "series" ? "series" : "movie",
      name: i.name ?? "",
      mtime: Date.parse(i._mtime ?? "") || 0,
      temp: !!i.temp,
    });
  }
  for (const e of local) {
    add({ id: e.id, type: e.type, name: e.name ?? "", mtime: e.addedAt || 0, temp: false });
  }
  for (const t of trakt) {
    const id =
      t.ids.imdb ??
      (t.ids.tmdb ? (t.type === "movie" ? `tmdb:movie:${t.ids.tmdb}` : `tmdb:tv:${t.ids.tmdb}`) : null);
    if (!id) continue;
    add({
      id,
      type: t.type === "show" ? "series" : "movie",
      name: t.title ?? "",
      mtime: Date.parse(t.contextDate ?? "") || 0,
      temp: false,
    });
  }
  return Array.from(byId.values());
}

const curatedFirst = (a: Candidate, b: Candidate) =>
  (a.temp ? 1 : 0) - (b.temp ? 1 : 0) || b.mtime - a.mtime;

export async function fetchLibraryCalendar(
  authKey: string,
  year: number,
  month: number,
  opts: {
    tmdbKey: string;
    includeTrakt: boolean;
    userId?: string;
    onPartial?: (items: CalendarItem[]) => void;
  },
): Promise<CalendarItem[]> {
  const local = readLocalEntries();
  let stremioFailed = false;
  const [stremioFetched, trakt] = await Promise.all([
    authKey
      ? library(authKey).catch(() => {
          stremioFailed = true;
          return [] as LibraryItem[];
        })
      : Promise.resolve([] as LibraryItem[]),
    opts.includeTrakt ? fetchTraktWatchlist().catch(() => []) : Promise.resolve([]),
  ]);

  const stremio =
    stremioFetched.length > 0
      ? stremioFetched
      : (readLibrarySnapshot(opts.userId) ?? []);

  const candidates = gatherCandidates(stremio, local, trakt);
  if (candidates.length === 0) {
    if (stremioFailed) throw new Error("Couldn't load your library");
    return [];
  }
  return resolveSavedCalendar(candidates, year, month, {
    tmdbKey: opts.tmdbKey,
    onPartial: opts.onPartial,
  });
}

async function resolveSeriesCached(c: SavedCandidate, tmdbKey: string): Promise<ResolvedSeries | null> {
  const hit = seriesCache.get(c.id);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.series;
  const series = await seriesUpcoming(c, wideWindow(), tmdbKey).catch(() => null);
  seriesCache.set(c.id, { at: Date.now(), series });
  return series;
}

async function resolveMovieCached(c: SavedCandidate, tmdbKey: string): Promise<CalendarItem | null> {
  const hit = movieCache.get(c.id);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.movie;
  const movie = await movieRelease(c, wideWindow(), tmdbKey).catch(() => null);
  movieCache.set(c.id, { at: Date.now(), movie });
  return movie;
}

function dedupeAndSortCalendarItems(items: CalendarItem[]): CalendarItem[] {
  const seen = new Set<string>();
  const deduped: CalendarItem[] = [];
  for (const item of items) {
    const ep = item.name.match(/\sS(\d+)E(\d+)/i);
    const show = ep ? item.name.slice(0, item.name.indexOf(ep[0])) : item.name;
    const norm = show.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const key = ep
      ? `tv|${norm}|s${Number(ep[1])}e${Number(ep[2])}|${item.releaseDate}`
      : `movie|${norm}|${item.releaseDate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  deduped.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));
  return deduped;
}

export async function resolveSavedCalendar(
  candidates: SavedCandidate[],
  year: number,
  month: number,
  opts: { tmdbKey: string; onPartial?: (items: CalendarItem[]) => void },
): Promise<CalendarItem[]> {
  const inMonth = inMonthFactory(year, month);
  const series = candidates.filter((c) => c.type === "series").sort(curatedFirst).slice(0, SERIES_LIMIT);
  const movies = candidates.filter((c) => c.type === "movie").sort(curatedFirst).slice(0, MOVIE_LIMIT);

  const collected: CalendarItem[] = [];
  const emitPartial = () => {
    if (opts.onPartial && collected.length > 0) {
      opts.onPartial(dedupeAndSortCalendarItems(collected));
    }
  };

  const seriesConc = opts.tmdbKey ? TMDB_CONCURRENCY : TVMAZE_CONCURRENCY;
  const maxSeriesChunks = Math.ceil(series.length / seriesConc);
  const maxMovieChunks = Math.ceil(movies.length / TMDB_CONCURRENCY);
  const waves = Math.max(maxSeriesChunks, maxMovieChunks);

  for (let wave = 0; wave < waves; wave++) {
    const seriesSlice = series.slice(wave * seriesConc, (wave + 1) * seriesConc);
    const movieSlice = movies.slice(wave * TMDB_CONCURRENCY, (wave + 1) * TMDB_CONCURRENCY);

    const [seriesResults, movieResults] = await Promise.all([
      Promise.all(
        seriesSlice.map(async (c) => ({
          c,
          r: await resolveSeriesCached(c, opts.tmdbKey),
        })),
      ),
      Promise.all(movieSlice.map((c) => resolveMovieCached(c, opts.tmdbKey))),
    ]);

    let added = false;
    for (const { c, r } of seriesResults) {
      if (!r) continue;
      const showName = r.name || c.name;
      for (const ep of r.episodes) {
        if (ep.season === 0 && ep.number === 0) continue;
        if (!inMonth(ep.airDate)) continue;
        const epLabel = `S${pad(ep.season)}E${pad(ep.number)}`;
        collected.push({
          id: `${c.id}:${ep.season}:${ep.number}`,
          imdbId: c.id.startsWith("tt") ? c.id.split(":")[0] : null,
          type: "tv",
          name: ep.name ? `${showName} ${epLabel}: ${ep.name}` : `${showName} ${epLabel}`,
          poster: ep.image ?? r.poster ?? null,
          background: null,
          releaseDate: ep.airDate,
          isAnime: r.isAnime,
          overview: ep.overview,
          voteAverage: ep.voteAverage,
        });
        added = true;
      }
    }
    for (const mi of movieResults) {
      if (mi && inMonth(mi.releaseDate)) {
        collected.push(mi);
        added = true;
      }
    }
    if (added) emitPartial();
  }

  return dedupeAndSortCalendarItems(collected);
}
