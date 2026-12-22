import { setMovieWatchedLocal } from "@/lib/movie-watched";
import { saveLocalCw } from "@/lib/local-cw";
import { setManualWatched } from "@/lib/manual-watched";
import { importLanguages, portableLanguages, type LanguageChoice } from "@/lib/player-prefs";
import { activeProfileIsPrimary } from "@/lib/active-profile-id";
import { lumaStore } from "@/lib/luma/store";
import { LUMA_RESUME_RETENTION_MS, lumaTitleKey } from "@/lib/luma/types";
import { resumeChangedAt, saveResumeBatch } from "@/lib/resume";
import { viewingProgress } from "@/lib/viewing-progress";
import { invoke } from "@tauri-apps/api/core";
import type { LumaResumeEntry } from "@/lib/luma/types";
import { episodeFromVideoId, type LibraryItem } from "@/lib/stremio";
import type { UnifiedResume } from "@/lib/unified-resumes";

// VAYRA Connect carries Continue Watching both ways: the Mac's to paired
// phones, and each phone's own back to the Mac, sealed in transit by Rust.

/** One place the Mac left off, as VAYRA Connect carries it. */
export type ConnectResume = LanguageChoice & {
  metaId: string;
  mediaType: "movie" | "series";
  season?: number;
  episode?: number;
  videoId?: string;
  title: string;
  episodeTitle?: string;
  artwork?: string;
  positionMs: number;
  durationMs: number;
  updatedAt: number;
};

// Do not send raw stream addresses, filesystem locations or embedded credentials.
function portableId(id: string): boolean {
  return !!id && !/^(?:local|file|iptv|url|https?|magnet|blob):/i.test(id)
    && !/[\\/?#@]/.test(id) && id !== "__proto__";
}

/** The Mac's resume points, LUMA and Stremio together; files only this Mac has stay behind. */
export function connectResumes(resumes: UnifiedResume[], completed: LumaResumeEntry[] = []): ConnectResume[] {
  if (!activeProfileIsPrimary()) return [];
  const history: UnifiedResume[] = [...resumes, ...completed.map((entry) => ({
    kind: "local" as const, entry, at: entry.updatedAt,
  }))];
  return history.sort((a, b) => b.at - a.at).flatMap((resume) => {
    const carried = resume.kind === "local" ? fromLuma(resume.entry) : fromLibrary(resume.item);
    if (!carried || !portableId(carried.metaId) || (carried.videoId && !portableId(carried.videoId))) return [];
    return [{ ...carried, ...portableLanguages(carried.metaId) }];
  });
}

function fromLuma(entry: LumaResumeEntry): ConnectResume | null {
  if (entry.ref.kind !== "catalog") return null;
  const episode = entry.ref.episode;
  const { title, episodeTitle, artwork } = entry.presentation;
  return {
    metaId: entry.ref.metaId,
    mediaType: entry.ref.mediaType,
    ...(episode
      ? { season: episode.season, episode: episode.episode, ...(episode.canonicalVideoId ? { videoId: episode.canonicalVideoId } : {}) }
      : {}),
    title,
    ...(episodeTitle ? { episodeTitle } : {}),
    ...(artwork ? { artwork } : {}),
    positionMs: entry.positionMs,
    durationMs: entry.durationMs,
    updatedAt: entry.updatedAt,
  };
}

function fromLibrary(item: LibraryItem): ConnectResume | null {
  const state = item.state;
  if (!state || item.local || item._id.startsWith("local:") || !(state.duration > 0)) return null;
  const series = item.type !== "movie";
  const videoId = series ? state.video_id : undefined;
  // kitsu:ID:EPISODE has no season: it would read as season ID.
  const threePartAnime = /^(kitsu|mal|anilist|anidb):/.test(item._id) && (videoId ?? "").split(":").length === 3;
  const episode = !series
    ? null
    : state.season != null && state.episode
      ? { season: state.season, episode: state.episode }
      : threePartAnime
        ? null
        : episodeFromVideoId(videoId);
  return {
    metaId: item._id,
    mediaType: series ? "series" : "movie",
    ...(episode ? { season: episode.season, episode: episode.episode } : {}),
    ...(videoId ? { videoId } : {}),
    title: item.name,
    ...(item.poster ? { artwork: item.poster } : {}),
    positionMs: state.timeOffset,
    durationMs: state.duration,
    updatedAt: Date.parse(state.lastWatched ?? item._mtime) || 0,
  };
}

/** Resume points from the other device, as entries this device's LUMA keeps. */
export function lumaResumesFromConnect(resumes: ConnectResume[]): Omit<LumaResumeEntry, "id">[] {
  return resumes.map((resume) => ({
    ref: {
      kind: "catalog",
      metaId: resume.metaId,
      mediaType: resume.mediaType,
      ...(resume.season != null && resume.episode != null
        ? { episode: { season: resume.season, episode: resume.episode, ...(resume.videoId ? { canonicalVideoId: resume.videoId } : {}) } }
        : {}),
    },
    presentation: {
      title: resume.title,
      ...(resume.episodeTitle ? { episodeTitle: resume.episodeTitle } : {}),
      ...(resume.artwork ? { artwork: resume.artwork } : {}),
    },
    positionMs: resume.positionMs,
    durationMs: resume.durationMs,
    updatedAt: resume.updatedAt,
  }));
}

/** Hands the Mac's resume points to paired phones. */
export const publishHistory = (history: ConnectResume[]) => invoke("connect_publish_history", { history });

/** The phone's resume points minus those it just took from the Mac, so a spot
 *  never travels back to where it came from. */
export function ownResumes(mine: ConnectResume[], fromMac: ConnectResume[] | null | undefined): ConnectResume[] {
  const spot = (r: ConnectResume) => `${r.metaId}:${r.season ?? ""}:${r.episode ?? ""}:${r.updatedAt}:${r.languageUpdatedAt ?? 0}`;
  const received = new Set((fromMac ?? []).map(spot));
  return mine.filter((resume) => !received.has(spot(resume)));
}

/** Hands this phone's own resume points to the paired Mac; rejects while it is away. */
export const sendHistoryToMac = (history: ConnectResume[]) => invoke("connect_link_send_history", { history });

/** Connect currently pairs devices, without a remote profile selector. Only
 *  exchange the primary history and always project it into the player's store. */
export function importConnectHistory(incoming: ConnectResume[]): number {
  if (!activeProfileIsPrimary()) return 0;
  const store = lumaStore();
  const { document, persistence } = store.getSnapshot();
  if (!document.preferences.rememberActivity || persistence === "future-schema") return 0;
  const now = Date.now();
  const latest = new Map([...document.resumes, ...(document.completed ?? [])].map((r) => [lumaTitleKey(r.ref), r.updatedAt]));
  const accepted: ConnectResume[] = [];
  const seen = new Set<string>();
  for (const r of [...incoming].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (!portableId(r.metaId) || (r.videoId && !portableId(r.videoId)) ||
        !r.title?.trim() || !Number.isFinite(r.updatedAt) || r.updatedAt > now + 300_000 ||
        now - r.updatedAt > LUMA_RESUME_RETENTION_MS ||
        !Number.isFinite(r.durationMs) || r.durationMs < 150_000 ||
        !Number.isFinite(r.positionMs) || r.positionMs < 5_000 || r.positionMs > r.durationMs) continue;
    if (r.mediaType === "series" ? (r.season == null || !r.episode) : (r.season != null || r.episode != null)) continue;
    importLanguages(r.metaId, r);
    const key = "catalog:" + r.metaId;
    if (
      seen.has(key) ||
      store.isTombstoned(key, r.updatedAt) ||
      (latest.get(key) ?? 0) > r.updatedAt ||
      resumeChangedAt(r.metaId, r.season, r.episode) >= r.updatedAt
    ) continue;
    seen.add(key);
    accepted.push(r);
  }
  if (!accepted.length) return 0;
  const result = store.importResumes(lumaResumesFromConnect(accepted));
  if (!result.ok) return 0;
  saveResumeBatch(accepted.map((r) => ({
    id: r.metaId, season: r.season, episode: r.episode,
    ms: r.positionMs, durationMs: r.durationMs, t: r.updatedAt,
    cleared: viewingProgress(r.positionMs, r.durationMs).finished,
  })));
  for (const r of accepted) {
    const finished = viewingProgress(r.positionMs, r.durationMs).finished;
    if (r.mediaType === "movie") setMovieWatchedLocal(r.metaId, finished);
    else if (finished && r.season != null && r.episode != null) {
      setManualWatched(r.metaId, r.season, r.episode, true, r.updatedAt);
    }
    saveLocalCw({ id: r.metaId, type: r.mediaType, name: r.title, poster: r.artwork,
      season: r.season, episode: r.episode, videoId: r.videoId, positionMs: r.positionMs,
      durationMs: r.durationMs, finished, t: r.updatedAt });
  }
  return accepted.length;
}
