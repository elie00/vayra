import { lruSet } from "@/lib/cache";
import { registerCache } from "@/lib/memory-profiler";
import { safeFetch as fetch } from "@/lib/safe-fetch";
import type { Meta } from "./cinemeta";
import { withAbsoluteEpisodes } from "@/lib/series-absolute";
import type { PlayEpisode } from "./view";
import { tmdbDetails, tmdbSeasonEpisodes } from "./providers/tmdb";
import { resolveMeta } from "./meta-resource";
import { animeKitsuMeta } from "./providers/anime-kitsu-addon";
import { externalToKitsu, kitsuToAnilist } from "./providers/anime-mapping";
import { parseKitsuId } from "./providers/kitsu";
import { aniZipByAnilist, aniZipByKitsu, pickEpisodeTitle } from "./providers/anizip";
import { fetchTvdbProxyImages, pickTvdbImage } from "./providers/tvdb-proxy";
import { franchiseRoot } from "./providers/anime-franchise-root";
import {
  mergeCachedSeasonEpisodes,
  offlineCatalogEpisodesFor,
  offlinePlayableEpisodesFor,
  saveCachedEpisodes,
} from "./offline-episodes";

function isEpisodicMeta(meta: Meta): boolean {
  return meta.type === "series" || meta.type === "anime" || isAnimeId(meta.id);
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function isAnimeId(id: string): boolean {
  return (
    id.startsWith("kitsu:") ||
    id.startsWith("mal:") ||
    id.startsWith("anilist:") ||
    id.startsWith("anidb:")
  );
}

export function animeSeriesFromStreamId(streamId: string | undefined): string | null {
  if (!streamId) return null;
  const m = /^(kitsu|mal|anilist|anidb):(\d+):/.exec(streamId);
  return m ? `${m[1]}:${m[2]}` : null;
}

async function resolveAnimeKitsuId(id: string): Promise<number | null> {
  const direct = parseKitsuId(id);
  if (direct != null) return direct;
  const ext: Array<[string, string]> = [
    ["mal:", "myanimelist"],
    ["anilist:", "anilist"],
    ["anidb:", "anidb"],
  ];
  for (const [prefix, source] of ext) {
    if (id.startsWith(prefix)) {
      const n = parseInt(id.slice(prefix.length), 10);
      return Number.isFinite(n) ? externalToKitsu(source, n) : null;
    }
  }
  return null;
}

async function getAnimeEpisodes(id: string): Promise<PlayEpisode[] | null> {
  const cacheKey = `anime:${id}`;
  if (addonEpsCache.has(cacheKey)) return addonEpsCache.get(cacheKey)!;
  const kitsuId = await resolveAnimeKitsuId(id).catch(() => null);
  if (kitsuId == null) return null;
  const addonMeta = await animeKitsuMeta(`kitsu:${kitsuId}`).catch(() => null);
  const raw = addonMeta?.videos ?? [];
  const eps: PlayEpisode[] = [];
  for (const v of raw) {
    if (!Number.isFinite(v.episode)) continue;
    const season = v.season >= 1 ? v.season : 1;
    const ep: PlayEpisode = {
      season,
      episode: v.episode,
      name: v.title || undefined,
      still: v.thumbnail ?? undefined,
      overview: v.overview ?? undefined,
      airDate: v.released,
    };
    if (v.id) ep.kitsuStreamId = v.id;
    if (v.imdb_id ?? addonMeta?.imdb_id) ep.imdbId = v.imdb_id ?? addonMeta?.imdb_id;
    if (v.imdbSeason != null) ep.imdbSeason = v.imdbSeason;
    if (v.imdbEpisode != null) ep.imdbEpisode = v.imdbEpisode;
    eps.push(ep);
  }
  if (eps.length === 0) return null;

  const distinctReleased = new Set(eps.map((e) => e.airDate).filter(Boolean));
  const bogusAirdates = eps.length > 1 && distinctReleased.size <= 1;
  if (bogusAirdates) for (const ep of eps) ep.airDate = undefined;

  const seriesImdb = addonMeta?.imdb_id ?? eps.find((e) => e.imdbId)?.imdbId ?? undefined;
  const rootId = await franchiseRoot(id).catch(() => id);
  const rootKitsu = parseKitsuId(rootId) ?? kitsuId;
  let az = await aniZipByKitsu(kitsuId).catch(() => null);
  if (!az?.mappings?.thetvdb_id) {
    const anilistId = await kitsuToAnilist(kitsuId).catch(() => null);
    if (anilistId != null) {
      const alt = await aniZipByAnilist(anilistId).catch(() => null);
      if (alt?.mappings?.thetvdb_id || (alt?.episodes && !az?.episodes)) az = alt;
    }
  }
  const tvdbImages = await fetchTvdbProxyImages({
    series: az?.mappings?.thetvdb_id,
    kitsuId: rootKitsu,
    imdb: seriesImdb ?? az?.mappings?.imdb_id,
  }).catch(() => ({}) as Record<string, string>);
  if (az?.episodes) {
    for (const ep of eps) {
      const m = az.episodes[String(ep.episode)];
      if (!m) continue;
      if (ep.imdbSeason == null && m.seasonNumber != null && m.seasonNumber >= 1) {
        ep.imdbSeason = m.seasonNumber;
      }
      if (ep.imdbEpisode == null && m.episodeNumber != null) ep.imdbEpisode = m.episodeNumber;
      const air = m.airDateUtc ?? m.airDate;
      if (air && (!ep.airDate || bogusAirdates)) ep.airDate = air;
      if (!ep.overview && m.overview) ep.overview = m.overview;
      if (!ep.name) ep.name = pickEpisodeTitle(m) ?? undefined;
      if (!ep.still && m.image) ep.still = m.image;
      if (ep.runtime == null && m.runtime && m.runtime > 0) ep.runtime = m.runtime;
      if (ep.rating == null && m.rating) {
        const r = Number(m.rating);
        if (Number.isFinite(r) && r > 0) ep.rating = r;
      }
    }
  }
  if (Object.keys(tvdbImages).length > 0) {
    for (const ep of eps) {
      const img = pickTvdbImage(tvdbImages, {
        number: ep.episode,
        seasonNumber: ep.season,
        imdbSeason: ep.imdbSeason,
        imdbEpisode: ep.imdbEpisode,
      });
      if (img) ep.still = img;
    }
  }
  eps.sort((a, b) => a.season - b.season || a.episode - b.episode);
  lruSet(addonEpsCache, cacheKey, eps, SEASON_CACHE_MAX);
  saveCachedEpisodes(id, eps);
  const canon = `kitsu:${kitsuId}`;
  if (id !== canon) saveCachedEpisodes(canon, eps);
  return eps;
}

async function getNonStandardEpisodes(meta: Meta): Promise<PlayEpisode[] | null> {
  if (isAnimeId(meta.id)) {
    const anime = await getAnimeEpisodes(meta.id);
    if (anime) return anime;
  }
  return getAddonEpisodes(meta.id);
}

type Adjacent = { prev: PlayEpisode | null; next: PlayEpisode | null; current?: PlayEpisode | null };

const TT_CACHE_MAX = 800;
const SEASON_CACHE_MAX = 400;
const ttCache = new Map<string, Adjacent>();
const tmdbSeasonCache = new Map<string, PlayEpisode[]>();
const addonEpsCache = new Map<string, PlayEpisode[]>();
const cinemetaListCache = new Map<string, PlayEpisode[]>();

registerCache("episodes:tt", () => ttCache.size);
registerCache("episodes:tmdbSeason", () => tmdbSeasonCache.size);
registerCache("episodes:addon", () => addonEpsCache.size);
registerCache("episodes:cinemetaList", () => cinemetaListCache.size);

function readAuthKey(): string | null {
  try {
    const raw = localStorage.getItem("harbor.auth");
    return raw ? ((JSON.parse(raw) as { authKey?: string }).authKey ?? null) : null;
  } catch {
    return null;
  }
}

async function getAddonEpisodes(id: string): Promise<PlayEpisode[] | null> {
  if (addonEpsCache.has(id)) return addonEpsCache.get(id)!;
  const m = await resolveMeta(readAuthKey(), "series", id).catch(() => null);
  const raw = m?.videos ?? [];
  const eps: PlayEpisode[] = [];
  for (const v of raw) {
    const season = typeof v.season === "number" ? v.season : null;
    const episode =
      typeof v.episode === "number" ? v.episode : typeof v.number === "number" ? v.number : null;
    if (season == null || episode == null || season < 1) continue;
    const ep: PlayEpisode = { season, episode, name: v.title || v.name || undefined, still: v.thumbnail };
    const vid = (v as { id?: string }).id;
    if (vid && (vid.startsWith("kitsu:") || vid.startsWith("mal:"))) ep.kitsuStreamId = vid;
    else if (vid) ep.videoId = vid;
    eps.push(ep);
  }
  if (eps.length === 0) return null;
  eps.sort((a, b) => a.season - b.season || a.episode - b.episode);
  lruSet(addonEpsCache, id, eps, SEASON_CACHE_MAX);
  saveCachedEpisodes(id, eps);
  return eps;
}

export async function fetchAdjacentEpisodes(
  meta: Meta,
  current: { season: number; episode: number },
  opts: { tmdbKey: string; kitsuStreamId?: string },
): Promise<Adjacent> {
  if (!isEpisodicMeta(meta) && !animeSeriesFromStreamId(opts.kitsuStreamId)) {
    return { prev: null, next: null };
  }
  const offlineFallback = (): Adjacent => {
    const playable = offlinePlayableEpisodesFor(meta);
    return playable.length > 0 ? computeAdjacentWithFallback(playable, current) : { prev: null, next: null };
  };
  if (isOffline()) {
    return offlineFallback();
  }

  let result: Adjacent = { prev: null, next: null };
  try {
    const animeSeries = animeSeriesFromStreamId(opts.kitsuStreamId);
    if (animeSeries) {
      const eps = await getAnimeEpisodes(animeSeries);
      if (eps) result = computeAdjacent(eps, current);
    } else if (meta.id.startsWith("tt")) {
      const key = `${meta.id}:${current.season}:${current.episode}`;
      if (ttCache.has(key)) {
        result = ttCache.get(key)!;
      } else {
        const eps = await loadCinemetaEpisodes(meta.id);
        if (eps) {
          result = computeAdjacent(eps, current);
          lruSet(ttCache, key, result, TT_CACHE_MAX);
        }
      }
    } else if (meta.id.startsWith("tmdb:tv:") && opts.tmdbKey) {
      const tvId = parseInt(meta.id.split(":")[2] ?? "", 10);
      if (Number.isFinite(tvId)) {
        result = await tmdbAdjacent(opts.tmdbKey, tvId, current);
      }
    } else {
      const eps = await getNonStandardEpisodes(meta);
      if (eps) result = computeAdjacent(eps, current);
    }
  } catch {
    result = { prev: null, next: null };
  }

  if (result.prev === null && result.next === null) {
    return offlineFallback();
  }
  return result;
}

async function loadCinemetaEpisodes(id: string): Promise<PlayEpisode[] | null> {
  if (cinemetaListCache.has(id)) return cinemetaListCache.get(id)!;
  let json: {
    meta?: {
      videos?: Array<{
        season?: number;
        episode?: number;
        number?: number;
        title?: string;
        name?: string;
        thumbnail?: string;
        overview?: string;
        description?: string;
        released?: string;
        firstAired?: string;
      }>;
    };
  } | null = null;
  try {
    const res = await fetch(`https://v3-cinemeta.strem.io/meta/series/${id}.json`);
    if (!res.ok) return null;
    json = await res.json();
  } catch {
    return null;
  }
  const raw = json?.meta?.videos ?? [];
  const eps: PlayEpisode[] = [];
  for (const v of raw) {
    const season = typeof v.season === "number" ? v.season : null;
    const episode =
      typeof v.episode === "number"
        ? v.episode
        : typeof v.number === "number"
          ? v.number
          : null;
    if (season == null || episode == null) continue;
    if (season < 1) continue;
    eps.push({
      season,
      episode,
      name: v.title || v.name || undefined,
      still: v.thumbnail,
      overview: v.overview || v.description,
      airDate: v.released || v.firstAired,
    });
  }
  eps.sort((a, b) => a.season - b.season || a.episode - b.episode);
  // The whole run is in hand here, so the absolute position can be derived once and
  // travel with every episode the app hands to the file matcher.
  const numbered = withAbsoluteEpisodes(eps);
  lruSet(cinemetaListCache, id, numbered, SEASON_CACHE_MAX);
  saveCachedEpisodes(id, numbered);
  return numbered;
}

function uniqueSeasons(eps: PlayEpisode[] | null): number[] {
  if (!eps) return [];
  const set = new Set<number>();
  for (const e of eps) if (e.season >= 1) set.add(e.season);
  return [...set].sort((a, b) => a - b);
}

function animeSeasonKey(e: PlayEpisode): number {
  return e.imdbSeason != null && e.imdbSeason >= 1 ? e.imdbSeason : e.season;
}

function uniqueAnimeSeasons(eps: PlayEpisode[] | null): number[] {
  if (!eps) return [];
  const set = new Set<number>();
  for (const e of eps) {
    const s = animeSeasonKey(e);
    if (s >= 1) set.add(s);
  }
  return [...set].sort((a, b) => a - b);
}

// How long each TMDB season is, remembered from the season list so one season's
// episodes can be placed in the whole run without a second request. Absent until
// the list has been asked for, in which case the absolute number is simply left out.
const tmdbSeasonLengths = new Map<string, Map<number, number>>();

function tmdbAbsoluteOffset(tvId: number, season: number): number {
  const lengths = tmdbSeasonLengths.get(String(tvId));
  if (!lengths) return 0;
  let offset = 0;
  for (const [num, count] of lengths) {
    if (num >= 1 && num < season) offset += count;
  }
  return offset;
}

export async function fetchSeasonList(meta: Meta, opts: { tmdbKey: string }): Promise<number[]> {
  if (!isEpisodicMeta(meta)) return [];
  const offlineSeasons = () => {
    const cached = offlineCatalogEpisodesFor(meta).episodes;
    return isAnimeId(meta.id) ? uniqueAnimeSeasons(cached) : uniqueSeasons(cached);
  };
  if (isOffline()) return offlineSeasons();
  if (meta.id.startsWith("tt")) {
    const eps = await loadCinemetaEpisodes(meta.id);
    const seasons = uniqueSeasons(eps);
    return seasons.length > 0 ? seasons : offlineSeasons();
  }
  if (meta.id.startsWith("tmdb:tv:") && opts.tmdbKey) {
    const detail = await tmdbDetails(opts.tmdbKey, meta).catch(() => null);
    const seasons = (detail?.seasons ?? []).filter((s) => s.seasonNumber >= 1);
    const tvId = meta.id.split(":")[2] ?? "";
    if (tvId && seasons.length > 0) {
      tmdbSeasonLengths.set(
        tvId,
        new Map(seasons.map((s) => [s.seasonNumber, s.episodeCount || 0])),
      );
    }
    const list = [...new Set(seasons.map((s) => s.seasonNumber))].sort((a, b) => a - b);
    return list.length > 0 ? list : offlineSeasons();
  }
  const eps = await getNonStandardEpisodes(meta);
  const seasons = uniqueAnimeSeasons(eps);
  return seasons.length > 0 ? seasons : offlineSeasons();
}

export async function fetchSeasonEpisodes(
  meta: Meta,
  season: number,
  opts: { tmdbKey: string },
): Promise<PlayEpisode[]> {
  if (!isEpisodicMeta(meta) || season < 1) return [];
  const offlineSeason = () => {
    const cached = offlineCatalogEpisodesFor(meta).episodes;
    return cached.filter((e) => (isAnimeId(meta.id) ? animeSeasonKey(e) === season : e.season === season));
  };
  if (isOffline()) return offlineSeason();
  if (meta.id.startsWith("tt")) {
    const eps = await loadCinemetaEpisodes(meta.id);
    const filtered = (eps ?? []).filter((e) => e.season === season);
    return filtered.length > 0 ? filtered : offlineSeason();
  }
  if (meta.id.startsWith("tmdb:tv:") && opts.tmdbKey) {
    const tvId = parseInt(meta.id.split(":")[2] ?? "", 10);
    if (!Number.isFinite(tvId)) return [];
    const eps = await tmdbSeason(opts.tmdbKey, tvId, season);
    if (eps.length === 0) return offlineSeason();
    const offset = tmdbAbsoluteOffset(tvId, season);
    if (offset === 0) return eps;
    return eps.map((e) => ({ ...e, absoluteEpisode: e.absoluteEpisode ?? offset + e.episode }));
  }
  const eps = await getNonStandardEpisodes(meta);
  const filtered = (eps ?? []).filter((e) => animeSeasonKey(e) === season);
  return filtered.length > 0 ? filtered : offlineSeason();
}

export async function fetchEpisodeList(meta: Meta, opts: { tmdbKey: string }): Promise<PlayEpisode[]> {
  if (!isEpisodicMeta(meta)) return [];
  const offlineList = () => offlineCatalogEpisodesFor(meta).episodes;
  if (isOffline()) return offlineList();
  if (meta.id.startsWith("tt")) {
    const eps = (await loadCinemetaEpisodes(meta.id)) ?? [];
    return eps.length > 0 ? eps : offlineList();
  }
  if (meta.id.startsWith("tmdb:tv:") && opts.tmdbKey) {
    const seasons = await fetchSeasonList(meta, opts);
    const all: PlayEpisode[] = [];
    for (const s of seasons) all.push(...(await fetchSeasonEpisodes(meta, s, opts)));
    if (all.length > 0) {
      const numbered = withAbsoluteEpisodes(all);
      saveCachedEpisodes(meta.id, numbered);
      return numbered;
    }
    return offlineList();
  }
  const eps = (await getNonStandardEpisodes(meta)) ?? [];
  return eps.length > 0 ? eps : offlineList();
}

export function nextUnwatchedAfter(
  eps: PlayEpisode[],
  from: { season: number; episode: number },
  isWatched: (season: number, episode: number) => boolean,
): PlayEpisode | null {
  const sorted = eps
    .filter((e) => e.season >= 1)
    .slice()
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
  let idx = sorted.findIndex((e) => e.season === from.season && e.episode === from.episode);
  if (idx < 0) idx = 0;
  for (let i = idx; i < sorted.length; i++) {
    if (!isWatched(sorted[i].season, sorted[i].episode)) return sorted[i];
  }
  return null;
}

function computeAdjacent(eps: PlayEpisode[], current: { season: number; episode: number }): Adjacent {
  const idx = eps.findIndex((v) => v.season === current.season && v.episode === current.episode);
  if (idx === -1) return { prev: null, next: null, current: null };
  return {
    prev: idx > 0 ? eps[idx - 1] : null,
    next: idx < eps.length - 1 ? eps[idx + 1] : null,
    current: eps[idx],
  };
}

function computeAdjacentWithFallback(eps: PlayEpisode[], current: { season: number; episode: number }): Adjacent {
  const exact = computeAdjacent(eps, current);
  if (exact.current) return exact;
  let prev: PlayEpisode | null = null;
  let next: PlayEpisode | null = null;
  for (const ep of eps) {
    if (ep.season < current.season || (ep.season === current.season && ep.episode < current.episode)) {
      prev = ep;
    } else if (ep.season > current.season || (ep.season === current.season && ep.episode > current.episode)) {
      next = ep;
      break;
    }
  }
  return { prev, next, current: null };
}

async function tmdbSeason(key: string, tvId: number, season: number): Promise<PlayEpisode[]> {
  const cacheKey = `${key}:${tvId}:${season}`;
  if (tmdbSeasonCache.has(cacheKey)) return tmdbSeasonCache.get(cacheKey)!;
  if (season < 1) return [];
  let raw: Awaited<ReturnType<typeof tmdbSeasonEpisodes>> | null = null;
  try {
    raw = await tmdbSeasonEpisodes(key, tvId, season);
  } catch {
    return [];
  }
  if (!raw || raw.length === 0) return [];
  const eps: PlayEpisode[] = raw
    .map((e) => ({
      season: e.seasonNumber,
      episode: e.episodeNumber,
      name: e.name || undefined,
      still: e.stillPath ? `https://image.tmdb.org/t/p/w300${e.stillPath}` : undefined,
      overview: e.overview || undefined,
      rating: e.voteAverage && e.voteAverage > 0 ? e.voteAverage : undefined,
      airDate: e.airDate || undefined,
      runtime: e.runtime && e.runtime > 0 ? e.runtime : undefined,
    }))
    .sort((a, b) => a.episode - b.episode);
  lruSet(tmdbSeasonCache, cacheKey, eps, SEASON_CACHE_MAX);
  mergeCachedSeasonEpisodes(`tmdb:tv:${tvId}`, season, eps);
  return eps;
}

async function tmdbAdjacent(
  key: string,
  tvId: number,
  current: { season: number; episode: number },
): Promise<Adjacent> {
  const cur = await tmdbSeason(key, tvId, current.season);
  const idx = cur.findIndex((e) => e.episode === current.episode);
  let prev: PlayEpisode | null = null;
  let next: PlayEpisode | null = null;
  if (idx > 0) prev = cur[idx - 1];
  if (idx >= 0 && idx < cur.length - 1) next = cur[idx + 1];
  if (!prev && current.season > 1) {
    const before = await tmdbSeason(key, tvId, current.season - 1);
    if (before.length > 0) prev = before[before.length - 1];
  }
  if (!next) {
    const after = await tmdbSeason(key, tvId, current.season + 1);
    if (after.length > 0) next = after[0];
  }
  return { prev, next, current: idx >= 0 ? cur[idx] : null };
}
