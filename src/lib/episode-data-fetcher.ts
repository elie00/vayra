/**
 * Unified episode data fetcher
 * Orchestrates fetching episode details from cache → TMDB (with AniZip anime mapping) → AniZip → Cinemeta → seed fallback
 */

import type { Meta } from "@/lib/cinemeta";
import type { Settings } from "@/lib/settings";
import { tmdbEpisodeDetail } from "@/lib/providers/tmdb/tmdb-episode-details";
import { getCachedEpisode, cacheEpisode } from "@/lib/providers/tmdb/tmdb-episode-cache";
import { cinemetaEpisodeDetail } from "@/lib/cinemeta-episode";
import type {
  EpisodeDetail,
  EpisodeDetailSeed,
} from "@/lib/providers/tmdb/tmdb-episode-types";
import { effectiveTmdbLanguage } from "@/lib/providers/tmdb/tmdb-client";
import {
  aniZipByAnidb,
  aniZipByAnilist,
  aniZipByKitsu,
  aniZipByMal,
  pickEpisodeTitle,
  type AniZipEpisode,
  type AniZipMapping,
} from "@/lib/providers/anizip";

type AnimeMappingResolution = {
  tmdbId: number | null;
  imdbId: string | null;
  azEp: AniZipEpisode | null;
};

/**
 * Build a valid EpisodeDetail from already-loaded episode card metadata.
 */
export function seedToEpisodeDetail(
  season: number,
  episode: number,
  seed: EpisodeDetailSeed,
): EpisodeDetail {
  const stillPath = seed.stillPath || null;
  const rating =
    seed.voteAverage != null && seed.voteAverage > 0 ? seed.voteAverage : null;
  return {
    id: 0,
    episodeNumber: episode,
    seasonNumber: season,
    name: seed.name?.trim() || `Episode ${episode}`,
    overview: seed.overview?.trim() || "",
    stillPath,
    airDate: seed.airDate ?? null,
    runtime: seed.runtime ?? null,
    voteAverage: rating,
    voteCount: 0,
    imdbId: seed.imdbId ?? null,
    guestStars: [],
    crew: [],
    stills: stillPath
      ? [
          {
            aspectRatio: 16 / 9,
            filePath: stillPath,
            height: 720,
            width: 1280,
            voteAverage: 0,
          },
        ]
      : [],
  };
}

function mergeEpisodeDetail(
  base: EpisodeDetail,
  seed?: EpisodeDetailSeed,
  azEp?: AniZipEpisode | null,
  fallbackImdbId?: string | null,
): EpisodeDetail {
  const azRating = azEp?.rating ? Number(azEp.rating) : NaN;
  const azVote = Number.isFinite(azRating) && azRating > 0 ? azRating : null;
  const azTitle = pickEpisodeTitle(azEp ?? undefined);
  const stillPath = base.stillPath || azEp?.image || seed?.stillPath || null;
  const voteAverage =
    base.voteAverage != null && base.voteAverage > 0
      ? base.voteAverage
      : seed?.voteAverage != null && seed.voteAverage > 0
        ? seed.voteAverage
        : azVote;
  return {
    ...base,
    name: base.name?.trim() || azTitle || seed?.name?.trim() || `Episode ${base.episodeNumber}`,
    overview: base.overview?.trim() || azEp?.overview?.trim() || seed?.overview?.trim() || "",
    stillPath,
    airDate: base.airDate || azEp?.airDate || azEp?.airDateUtc || seed?.airDate || null,
    runtime: base.runtime ?? azEp?.runtime ?? seed?.runtime ?? null,
    voteAverage,
    imdbId: base.imdbId || seed?.imdbId || fallbackImdbId || null,
    stills:
      base.stills.length > 0
        ? base.stills
        : stillPath
          ? [
              {
                aspectRatio: 16 / 9,
                filePath: stillPath,
                height: 720,
                width: 1280,
                voteAverage: 0,
              },
            ]
          : [],
  };
}

function isAnimeSeriesId(seriesId: string): boolean {
  return /^(kitsu|anilist|mal|anidb):/.test(seriesId);
}

async function resolveAnimeMapping(
  seriesId: string,
  season: number,
  episode: number,
): Promise<AnimeMappingResolution | null> {
  const match = seriesId.match(/^(kitsu|anilist|mal|anidb):(\d+)$/);
  if (!match) return null;
  const [, prefix, rawId] = match;
  const numId = Number(rawId);
  if (!Number.isFinite(numId) || numId <= 0) return null;

  let az: AniZipMapping | null = null;
  try {
    if (prefix === "kitsu") az = await aniZipByKitsu(numId);
    else if (prefix === "anilist") az = await aniZipByAnilist(numId);
    else if (prefix === "mal") az = await aniZipByMal(numId);
    else if (prefix === "anidb") az = await aniZipByAnidb(numId);
  } catch {
    return null;
  }
  if (!az) return null;

  const episodesMap = az.episodes ?? {};
  const list = Object.values(episodesMap);
  const azEp =
    list.find((e) => e.seasonNumber === season && e.episodeNumber === episode) ??
    episodesMap[String(episode)] ??
    list.find((e) => e.episodeNumber === episode) ??
    null;

  const rawTmdb = az.mappings?.themoviedb_id;
  const tmdbId =
    typeof rawTmdb === "number" && Number.isFinite(rawTmdb) && rawTmdb > 0
      ? rawTmdb
      : null;
  const rawImdb = az.mappings?.imdb_id;
  const imdbId =
    typeof rawImdb === "string" && rawImdb.startsWith("tt") ? rawImdb : null;

  return { tmdbId, imdbId, azEp };
}

/**
 * Extract TMDB ID from various meta ID formats.
 */
async function extractTmdbId(
  seriesId: string,
  _seriesMeta: Meta,
  tmdbKey: string,
  fallbackImdbId?: string | null,
  knownTmdbId?: number | null,
): Promise<number | null> {
  if (
    typeof knownTmdbId === "number" &&
    Number.isFinite(knownTmdbId) &&
    knownTmdbId > 0
  ) {
    return knownTmdbId;
  }

  // Direct TMDB ID format: tmdb:tv:12345 or tmdb:12345
  if (seriesId.startsWith("tmdb:tv:")) {
    const id = Number(seriesId.slice(8));
    return Number.isFinite(id) && id > 0 ? id : null;
  }
  if (seriesId.startsWith("tmdb:")) {
    const id = Number(seriesId.slice(5));
    return Number.isFinite(id) && id > 0 ? id : null;
  }

  const imdbCandidate = seriesId.startsWith("tt")
    ? seriesId
    : fallbackImdbId && fallbackImdbId.startsWith("tt")
      ? fallbackImdbId
      : null;

  // IMDB ID format - resolve to TMDB ID using find API
  if (imdbCandidate) {
    try {
      const { get } = await import("@/lib/providers/tmdb/tmdb-client");
      const response = await get<{ tv_results?: Array<{ id: number }> }>(
        tmdbKey,
        `find/${imdbCandidate}`,
        { external_source: "imdb_id" },
      );

      if (response?.tv_results && response.tv_results.length > 0) {
        return response.tv_results[0].id;
      }
    } catch (error) {
      console.error(`[TMDB-RESOLVE] Failed to resolve IMDB ID ${imdbCandidate}:`, error);
    }
  }

  return null;
}

/**
 * Fetch episode data with multi-tier fallback strategy
 *
 * Priority order:
 * 1. Cache (24-hour TTL)
 * 2. AniZip anime mapping resolution (when anime ID)
 * 3. TMDB API (trying mapped season/episode then requested season/episode)
 * 4. AniZip episode metadata (when available for anime)
 * 5. Cinemeta (fallback for standard series)
 * 6. Seed fallback (guaranteed render when caller provided displayed episode info)
 */
export async function fetchEpisodeData(
  seriesId: string,
  seriesMeta: Meta,
  season: number,
  episode: number,
  settings: Settings,
  seed?: EpisodeDetailSeed,
): Promise<EpisodeDetail | null> {
  const language = effectiveTmdbLanguage() || "en";
  // 1. Check cache first (fastest path)
  const cached = getCachedEpisode(seriesId, season, episode, language);
  if (cached) {
    return seed ? mergeEpisodeDetail(cached, seed) : cached;
  }

  // 2. Resolve anime ID mappings when applicable
  const animeMap = isAnimeSeriesId(seriesId)
    ? await resolveAnimeMapping(seriesId, season, episode)
    : null;
  const fallbackImdb = seed?.imdbId ?? animeMap?.imdbId ?? null;

  // 3. Try TMDB if API key is available
  if (settings.tmdbKey) {
    try {
      const tmdbId = await extractTmdbId(
        seriesId,
        seriesMeta,
        settings.tmdbKey,
        fallbackImdb,
        animeMap?.tmdbId ?? null,
      );

      if (tmdbId) {
        const candidates: Array<[number, number]> = [];
        const mappedSeason = seed?.imdbSeason ?? animeMap?.azEp?.seasonNumber ?? season;
        const mappedEpisode = seed?.imdbEpisode ?? animeMap?.azEp?.episodeNumber ?? episode;
        candidates.push([mappedSeason, mappedEpisode]);
        if (mappedSeason !== season || mappedEpisode !== episode) {
          candidates.push([season, episode]);
        }

        for (const [s, e] of candidates) {
          const tmdbData = await tmdbEpisodeDetail(
            settings.tmdbKey,
            tmdbId,
            s,
            e,
            language,
          );
          if (tmdbData) {
            const merged = mergeEpisodeDetail(tmdbData, seed, animeMap?.azEp, fallbackImdb);
            cacheEpisode(seriesId, season, episode, merged, language);
            return merged;
          }
        }
      }
    } catch (tmdbError) {
      console.warn(`[episode-fetcher] TMDB fetch failed, falling back:`, tmdbError);
    }
  }

  // 4. Fallback to AniZip episode data for anime
  if (animeMap?.azEp) {
    const az = animeMap.azEp;
    const ratingNum = az.rating ? Number(az.rating) : NaN;
    const azDetail: EpisodeDetail = {
      id: 0,
      episodeNumber: episode,
      seasonNumber: season,
      name: seed?.name?.trim() || pickEpisodeTitle(az) || `Episode ${episode}`,
      overview: seed?.overview?.trim() || az.overview?.trim() || "",
      stillPath: az.image || seed?.stillPath || null,
      airDate: az.airDate || az.airDateUtc || seed?.airDate || null,
      runtime: az.runtime ?? seed?.runtime ?? null,
      voteAverage:
        Number.isFinite(ratingNum) && ratingNum > 0
          ? ratingNum
          : seed?.voteAverage && seed.voteAverage > 0
            ? seed.voteAverage
            : null,
      voteCount: 0,
      imdbId: fallbackImdb,
      guestStars: [],
      crew: [],
      stills:
        az.image || seed?.stillPath
          ? [
              {
                aspectRatio: 16 / 9,
                filePath: (az.image || seed?.stillPath)!,
                height: 720,
                width: 1280,
                voteAverage: 0,
              },
            ]
          : [],
    };
    return azDetail;
  }

  // 5. Fallback to Cinemeta
  try {
    const cinemetaData = await cinemetaEpisodeDetail(
      seriesMeta,
      season,
      episode,
    );

    if (cinemetaData) {
      const completeData: EpisodeDetail = mergeEpisodeDetail(
        {
          id: 0,
          episodeNumber: cinemetaData.episodeNumber!,
          seasonNumber: cinemetaData.seasonNumber!,
          name: cinemetaData.name!,
          overview: cinemetaData.overview!,
          stillPath: cinemetaData.stillPath!,
          airDate: cinemetaData.airDate!,
          runtime: cinemetaData.runtime!,
          voteAverage: cinemetaData.voteAverage!,
          voteCount: cinemetaData.voteCount!,
          imdbId: fallbackImdb,
          guestStars: cinemetaData.guestStars || [],
          crew: cinemetaData.crew || [],
          stills: cinemetaData.stills || [],
        },
        seed,
        null,
        fallbackImdb,
      );

      if (language.startsWith("en")) {
        cacheEpisode(seriesId, season, episode, completeData, language);
      }
      return completeData;
    }
  } catch (cinemetaError) {
    console.error(`[episode-fetcher] Cinemeta fetch failed:`, cinemetaError);
  }

  // 6. Fallback to caller-provided seed so UI metadata never turns into a dead screen
  if (seed) {
    return seedToEpisodeDetail(season, episode, seed);
  }

  console.error(`[episode-fetcher] All fetch attempts failed for ${seriesId} S${season}E${episode}`);
  return null;
}
