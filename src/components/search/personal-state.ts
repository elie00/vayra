import type { Meta } from "@/lib/cinemeta";
import { isCompletedPlayback } from "@/lib/continuity";
import { downloadSnapshot } from "@/lib/download/downloads-store";
import { localCwEntry } from "@/lib/local-cw";
import { lumaStore } from "@/lib/luma/store";
import { isMovieWatchedLocal } from "@/lib/movie-watched";
import { lastPlayedEpisode, readResumeEntry } from "@/lib/resume";
import { isWatchedFlagged } from "@/lib/watched-flag";

export type PersonalInProgress = {
  season?: number;
  episode?: number;
  positionMs: number;
  durationMs: number;
  pct: number | null;
};

export type PersonalTitleStatus = {
  inProgress: PersonalInProgress | null;
  watched: boolean;
  offline: boolean;
};

type ProgressCandidate = PersonalInProgress & { at: number };

function computePct(positionMs: number, durationMs: number): number | null {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const raw = Math.round((positionMs / durationMs) * 100);
  return Math.max(1, Math.min(99, raw));
}

function validEpisode(season?: number, episode?: number): { season: number; episode: number } | null {
  if (typeof season === "number" && typeof episode === "number" && season >= 1 && episode >= 1) {
    return { season, episode };
  }
  return null;
}

/**
 * Synchronous snapshot of the viewer's personal state for a search result:
 * active resume position (local CW, LUMA, or legacy resume), watched state,
 * and offline download availability. Never throws when called under partial
 * test mocks.
 */
export function readPersonalTitleStatus(meta: Pick<Meta, "id" | "type">): PersonalTitleStatus {
  const id = meta.id;
  if (!id) return { inProgress: null, watched: false, offline: false };

  const candidates: ProgressCandidate[] = [];
  let watched = false;
  let offline = false;

  try {
    const cw = localCwEntry(id);
    if (cw && !cw.finished && cw.positionMs > 0 && !isCompletedPlayback(cw.positionMs, cw.durationMs)) {
      const ep = validEpisode(cw.season, cw.episode);
      candidates.push({
        ...(ep ?? {}),
        positionMs: cw.positionMs,
        durationMs: cw.durationMs,
        pct: computePct(cw.positionMs, cw.durationMs),
        at: cw.t ?? 0,
      });
    }
  } catch {
    /* local CW unavailable */
  }

  try {
    const doc = lumaStore().getSnapshot?.()?.document;
    if (doc) {
      for (const entry of doc.resumes ?? []) {
        if (entry.ref.kind !== "catalog" || entry.ref.metaId !== id) continue;
        if (entry.positionMs <= 0 || isCompletedPlayback(entry.positionMs, entry.durationMs)) continue;
        const ep = validEpisode(entry.ref.episode?.season, entry.ref.episode?.episode);
        candidates.push({
          ...(ep ?? {}),
          positionMs: entry.positionMs,
          durationMs: entry.durationMs,
          pct: computePct(entry.positionMs, entry.durationMs),
          at: entry.updatedAt ?? 0,
        });
      }
      if (meta.type === "movie") {
        for (const entry of doc.completed ?? []) {
          if (entry.ref.kind === "catalog" && entry.ref.metaId === id) {
            watched = true;
            break;
          }
        }
      }
    }
  } catch {
    /* LUMA store unavailable */
  }

  try {
    if (meta.type === "series" || meta.type === "anime") {
      const last = lastPlayedEpisode(id);
      if (last && last.ms > 0) {
        const entry = readResumeEntry(id, last.season, last.episode);
        const durationMs = entry?.durationMs ?? 0;
        if (!isCompletedPlayback(last.ms, durationMs)) {
          candidates.push({
            season: last.season,
            episode: last.episode,
            positionMs: last.ms,
            durationMs,
            pct: computePct(last.ms, durationMs),
            at: last.t,
          });
        }
      }
    } else {
      const entry = readResumeEntry(id);
      if (entry && entry.ms > 0 && !isCompletedPlayback(entry.ms, entry.durationMs ?? 0)) {
        candidates.push({
          positionMs: entry.ms,
          durationMs: entry.durationMs ?? 0,
          pct: computePct(entry.ms, entry.durationMs ?? 0),
          at: entry.t,
        });
      }
    }
  } catch {
    /* resume store unavailable */
  }

  try {
    if (!watched) {
      watched = isWatchedFlagged(id) || (meta.type === "movie" && isMovieWatchedLocal(id));
    }
  } catch {
    /* watched store unavailable */
  }

  try {
    const downloads = downloadSnapshot();
    offline = downloads.some(
      (d) => d.status === "done" && (d.metaId === id || (Array.isArray(d.aliases) && d.aliases.includes(id))),
    );
  } catch {
    /* downloads store unavailable */
  }

  candidates.sort((a, b) => b.at - a.at);
  const best = candidates[0] ?? null;
  const inProgress: PersonalInProgress | null = best
    ? {
        season: best.season,
        episode: best.episode,
        positionMs: best.positionMs,
        durationMs: best.durationMs,
        pct: best.pct,
      }
    : null;

  return {
    inProgress,
    watched: !inProgress && watched,
    offline,
  };
}
