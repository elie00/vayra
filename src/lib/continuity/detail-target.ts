import { isCompletedPlayback } from "./state";
import { getEpisodeProgress } from "@/lib/episode-progress";
import { localCwEntry } from "@/lib/local-cw";
import type { LumaDocumentV1 } from "@/lib/luma/types";
import { offlineCatalogEpisodesFor, synthesizeNextEpisode } from "@/lib/offline-episodes";
import { lastPlayedEpisode, readResumeEntry, resumeChangedAt } from "@/lib/resume";
import { nextUnwatchedAfter } from "@/lib/series-episodes";
import { episodeFromVideoId, type LibraryItem } from "@/lib/stremio";

export type DetailSeriesTargetInput = {
  metaId: string;
  metaName: string;
  title?: string;
  animeCanonicalId?: string | null;
  imdbId?: string | null;
  tmdbNumericId?: number | null;
  isAnime: boolean;
  episodeHint?: { season: number; episode: number } | null;
  libraryItem?: LibraryItem | null;
  lumaDocument?: Pick<LumaDocumentV1, "preferences" | "resumes" | "completed"> | null;
  animeEpisodes?: Array<{ seasonNumber?: number | null; number: number }>;
  cinemetaVideos?: Array<{ season?: number | null; episode?: number | null }>;
  stremioWatched?: Set<string>;
};

export function resolveDetailSeriesTarget(
  input: DetailSeriesTargetInput,
): { season: number; episode: number } | null {
  if (input.episodeHint) return input.episodeHint;
  const candidates: Array<{ season: number; episode: number; t: number; finished?: boolean }> = [];
  const ids = Array.from(
    new Set(
      [
        input.metaId,
        input.animeCanonicalId ?? null,
        input.imdbId ?? null,
        input.tmdbNumericId != null ? `tmdb:tv:${input.tmdbNumericId}` : null,
      ].filter((x): x is string => !!x),
    ),
  );
  for (const id of ids) {
    const lc = localCwEntry(id);
    if (
      lc?.type === "series" &&
      typeof lc.season === "number" &&
      typeof lc.episode === "number" &&
      lc.season >= 0 &&
      lc.episode >= 1
    ) {
      const finished =
        lc.finished === true || isCompletedPlayback(lc.positionMs, lc.durationMs);
      candidates.push({ season: lc.season, episode: lc.episode, t: lc.t, finished });
    }
    const lp = lastPlayedEpisode(id);
    if (lp && lp.season >= 0 && lp.episode >= 1) {
      const lpEntry = readResumeEntry(id, lp.season, lp.episode);
      const finished = isCompletedPlayback(lp.ms, lpEntry?.durationMs ?? 0);
      candidates.push({ season: lp.season, episode: lp.episode, t: lp.t, finished });
    }
  }
  if (input.lumaDocument?.preferences.rememberActivity) {
    for (const entry of input.lumaDocument.resumes) {
      if (entry.ref.kind !== "catalog" || !ids.includes(entry.ref.metaId) || !entry.ref.episode) continue;
      const { season, episode } = entry.ref.episode;
      if (season < 0 || episode < 1) continue;
      const atLocal = resumeChangedAt(input.metaId, season, episode);
      if (entry.updatedAt <= atLocal) continue;
      candidates.push({
        season,
        episode,
        t: entry.updatedAt,
        finished: isCompletedPlayback(entry.positionMs, entry.durationMs),
      });
    }
    for (const entry of input.lumaDocument.completed ?? []) {
      if (entry.ref.kind !== "catalog" || !ids.includes(entry.ref.metaId) || !entry.ref.episode) continue;
      const { season, episode } = entry.ref.episode;
      if (season < 0 || episode < 1) continue;
      const atLocal = resumeChangedAt(input.metaId, season, episode);
      if (entry.updatedAt <= atLocal) continue;
      candidates.push({ season, episode, t: entry.updatedAt, finished: true });
    }
  }
  if (!input.isAnime) {
    const st = input.libraryItem?.state;
    if (input.libraryItem?.type === "series" && st && (st.timeOffset ?? 0) > 0) {
      const se = episodeFromVideoId(st.video_id);
      const season = st.season ?? se?.season;
      const episode = st.episode ?? se?.episode;
      if (typeof season === "number" && typeof episode === "number" && season >= 0 && episode >= 1) {
        const mt = Date.parse(st.lastWatched ?? input.libraryItem._mtime ?? "");
        candidates.push({
          season,
          episode,
          t: Number.isFinite(mt) ? mt : 0,
          finished: isCompletedPlayback(st.timeOffset ?? 0, st.duration ?? 0),
        });
      }
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.t - a.t);
  const best = candidates[0];
  if (best.finished) {
    const cur = { season: best.season, episode: best.episode };
    const emptySet = new Set<string>();
    const imdbKey = input.imdbId ?? (input.metaId.startsWith("tt") ? input.metaId : null);
    const isWatched = (s: number, e: number) => {
      if (s === cur.season && e === cur.episode) return true;
      return getEpisodeProgress(input.metaId, s, e, null, imdbKey, emptySet, input.stremioWatched).watched;
    };
    const loadedAnime =
      input.isAnime && (input.animeEpisodes?.length ?? 0) > 0
        ? input.animeEpisodes!.map((e) => ({ season: e.seasonNumber || 1, episode: e.number }))
        : [];
    const loadedCinemeta =
      !input.isAnime && (input.cinemetaVideos?.length ?? 0) > 0
        ? input.cinemetaVideos!
            .filter(
              (v): v is { season: number; episode: number } =>
                typeof v.season === "number" &&
                v.season >= 0 &&
                typeof v.episode === "number" &&
                v.episode >= 1,
            )
            .map((v) => ({ season: v.season, episode: v.episode }))
        : [];
    const { episodes: offlineEps, hasCachedCatalog } = offlineCatalogEpisodesFor({
      id: input.animeCanonicalId ?? input.metaId,
      name: input.title || input.metaName,
    });
    const list =
      loadedAnime.length > 0
        ? loadedAnime
        : loadedCinemeta.length > 0
          ? loadedCinemeta
          : offlineEps;
    if (list.length > 0) {
      const nextEp = nextUnwatchedAfter(list, cur, isWatched);
      if (nextEp) return { season: nextEp.season, episode: nextEp.episode };
      if (loadedAnime.length > 0 || loadedCinemeta.length > 0 || hasCachedCatalog) {
        return cur;
      }
    }
    const synth = synthesizeNextEpisode(input.animeCanonicalId ?? input.metaId, cur, isWatched);
    if (synth) return { season: synth.season, episode: synth.episode };
  }
  return { season: best.season, episode: best.episode };
}

export function resolveDetailMovieResumeMs(input: {
  metaId: string;
  imdbId?: string | null;
  lumaDocument?: Pick<LumaDocumentV1, "preferences" | "resumes" | "completed"> | null;
}): number {
  const saved = readResumeEntry(input.metaId);
  const atLocal = resumeChangedAt(input.metaId);
  let ms = saved?.ms ?? 0;
  let durationMs = saved?.durationMs ?? 0;
  let bestAt = saved?.t ?? 0;
  const ids = [input.metaId, input.imdbId ?? null].filter((x): x is string => !!x);
  if (input.lumaDocument?.preferences.rememberActivity) {
    for (const entry of input.lumaDocument.resumes) {
      if (entry.ref.kind !== "catalog" || entry.ref.episode || !ids.includes(entry.ref.metaId)) continue;
      if (entry.updatedAt <= atLocal || entry.updatedAt <= bestAt) continue;
      bestAt = entry.updatedAt;
      ms = entry.positionMs;
      durationMs = entry.durationMs;
    }
    for (const entry of input.lumaDocument.completed ?? []) {
      if (entry.ref.kind !== "catalog" || entry.ref.episode || !ids.includes(entry.ref.metaId)) continue;
      if (entry.updatedAt <= atLocal || entry.updatedAt < bestAt) continue;
      return 0;
    }
  }
  if (ms <= 0 || isCompletedPlayback(ms, durationMs)) return 0;
  return ms;
}
