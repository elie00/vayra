import { activeProfileId, viewingKey } from "@/lib/active-profile-id";
import type { Meta } from "@/lib/cinemeta";
import { isCompletedPlayback } from "@/lib/continuity";
import { downloadSnapshot, type DownloadItem } from "@/lib/download/downloads-store";
import { listLocalCw } from "@/lib/local-cw";
import { lumaStore } from "@/lib/luma/store";
import { readResumeEntry } from "@/lib/resume";
import type { PersonalSearchScope } from "@/lib/search";
import { readLocalEntries } from "@/lib/watchlist";

export const STALE_SERIES_DAYS = 30;
const STALE_SERIES_MS = STALE_SERIES_DAYS * 86_400_000;
const LIFECYCLE_STORAGE_KEY = "harbor.series.lifecycle.v1";

export type PersonalSuggestionReason =
  | "offline"
  | "remaining"
  | "episode_fit"
  | "in_progress"
  | "abandoned"
  | "favorite"
  | "watchlist";

export type PersonalSuggestion = {
  id: string;
  meta: Meta;
  season?: number;
  episode?: number;
  positionMs?: number;
  durationMs?: number;
  remainingMin?: number;
  pct?: number;
  offline: boolean;
  download?: DownloadItem;
  reason: PersonalSuggestionReason;
  lastActivityAt: number;
};

type LifecycleRecord = {
  status: "active" | "paused" | "abandoned" | "snoozed";
  updatedAt: number;
  snoozeUntil?: number;
};

function readLifecycleMap(): Record<string, LifecycleRecord> {
  try {
    const raw = localStorage.getItem(viewingKey(LIFECYCLE_STORAGE_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, LifecycleRecord>)
      : {};
  } catch {
    return {};
  }
}

function readProfileFavorites(): Array<{ id: string; type: "movie" | "series"; name: string; poster?: string; addedAt: number }> {
  try {
    const pid = activeProfileId() || "default";
    const raw = localStorage.getItem(`harbor.favorites.v1.${pid}`);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    const out: Array<{ id: string; type: "movie" | "series"; name: string; poster?: string; addedAt: number }> = [];
    for (const el of arr) {
      if (el && typeof el === "object" && typeof (el as { id?: unknown }).id === "string") {
        const e = el as { id: string; type?: string; name?: string; poster?: string; addedAt?: number };
        out.push({
          id: e.id,
          type: e.type === "series" ? "series" : "movie",
          name: typeof e.name === "string" ? e.name : e.id,
          poster: typeof e.poster === "string" ? e.poster : undefined,
          addedAt: typeof e.addedAt === "number" ? e.addedAt : 0,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function computePct(positionMs: number, durationMs: number): number | undefined {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return undefined;
  return Math.max(1, Math.min(99, Math.round((positionMs / durationMs) * 100)));
}

function completedDownloads(): DownloadItem[] {
  try {
    return downloadSnapshot().filter((d) => d.status === "done");
  } catch {
    return [];
  }
}

function matchDownload(
  downloads: DownloadItem[],
  metaId: string,
  season?: number,
  episode?: number,
): DownloadItem | undefined {
  return downloads.find((d) => {
    const idMatch = d.metaId === metaId || (Array.isArray(d.aliases) && d.aliases.includes(metaId));
    if (!idMatch) return false;
    if (typeof season === "number" && typeof episode === "number") {
      return d.season === season && d.episode === episode;
    }
    return true;
  });
}

type UnifiedProgress = {
  metaId: string;
  type: "movie" | "series";
  name: string;
  poster?: string;
  season?: number;
  episode?: number;
  positionMs: number;
  durationMs: number;
  updatedAt: number;
};

function gatherActiveProgress(): UnifiedProgress[] {
  const byId = new Map<string, UnifiedProgress>();
  const upsert = (entry: UnifiedProgress) => {
    if (!entry.metaId || entry.positionMs <= 0) return;
    if (isCompletedPlayback(entry.positionMs, entry.durationMs)) return;
    const prev = byId.get(entry.metaId);
    if (!prev || entry.updatedAt > prev.updatedAt) {
      byId.set(entry.metaId, entry);
    }
  };

  try {
    for (const cw of listLocalCw()) {
      if (cw.finished) continue;
      upsert({
        metaId: cw.id,
        type: cw.type,
        name: cw.name || cw.id,
        poster: cw.poster,
        season: cw.season,
        episode: cw.episode,
        positionMs: cw.positionMs,
        durationMs: cw.durationMs,
        updatedAt: cw.t ?? 0,
      });
    }
  } catch {
    /* ignore */
  }

  try {
    const doc = lumaStore().getSnapshot?.()?.document;
    for (const entry of doc?.resumes ?? []) {
      if (entry.ref.kind !== "catalog") continue;
      upsert({
        metaId: entry.ref.metaId,
        type: entry.ref.mediaType,
        name: entry.presentation.title || entry.ref.metaId,
        poster: entry.presentation.artwork,
        season: entry.ref.episode?.season,
        episode: entry.ref.episode?.episode,
        positionMs: entry.positionMs,
        durationMs: entry.durationMs,
        updatedAt: entry.updatedAt ?? 0,
      });
    }
  } catch {
    /* ignore */
  }

  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Mode "J'ai X minutes": ranks in-progress items whose remaining time fits the
 * budget, downloaded episodes/movies (prioritized when offline or explicitly
 * requested), and short episodes compatible with the available window.
 */
export function resolveTimeBudgetSuggestions(opts: {
  maxMinutes: number;
  preferOffline?: boolean;
  offline?: boolean;
  limit?: number;
}): PersonalSuggestion[] {
  const maxMin = Math.max(5, Math.min(300, Math.round(opts.maxMinutes)));
  const isOffline = opts.offline ?? (typeof navigator !== "undefined" && navigator.onLine === false);
  const boostOffline = Boolean(opts.preferOffline || isOffline);
  const downloads = completedDownloads();
  const active = gatherActiveProgress();
  const out: PersonalSuggestion[] = [];
  const seen = new Set<string>();

  const push = (item: PersonalSuggestion) => {
    const key = `${item.meta.id}|${item.season ?? ""}|${item.episode ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  // 1. In-progress movies & episodes whose remaining runtime fits inside maxMinutes.
  for (const p of active) {
    if (p.durationMs <= 0) continue;
    const remMin = Math.max(1, Math.ceil((p.durationMs - p.positionMs) / 60_000));
    if (remMin > maxMin) continue;
    const dl = matchDownload(downloads, p.metaId, p.season, p.episode);
    if (isOffline && !dl) continue;
    push({
      id: `rem:${p.metaId}:${p.season ?? 0}:${p.episode ?? 0}`,
      meta: { id: p.metaId, type: p.type, name: p.name, poster: p.poster },
      season: p.season,
      episode: p.episode,
      positionMs: p.positionMs,
      durationMs: p.durationMs,
      remainingMin: remMin,
      pct: computePct(p.positionMs, p.durationMs),
      offline: Boolean(dl),
      download: dl,
      reason: dl && boostOffline ? "offline" : "remaining",
      lastActivityAt: p.updatedAt,
    });
  }

  // 2. Completed offline downloads that fit within the window (either remaining time or typical episode/movie length).
  for (const dl of downloads) {
    const isEp = typeof dl.season === "number" && typeof dl.episode === "number";
    const resume = isEp
      ? readResumeEntry(dl.metaId, dl.season!, dl.episode!)
      : readResumeEntry(dl.metaId);
    const estDurationMin = resume?.durationMs && resume.durationMs > 0
      ? Math.ceil(resume.durationMs / 60_000)
      : isEp
        ? 45
        : 105;
    const remMin = resume?.ms && resume.durationMs && resume.durationMs > resume.ms
      ? Math.max(1, Math.ceil((resume.durationMs - resume.ms) / 60_000))
      : estDurationMin;
    if (remMin > maxMin) continue;
    push({
      id: `dl:${dl.id}`,
      meta: {
        id: dl.metaId,
        type: isEp ? "series" : "movie",
        name: dl.title || dl.metaId,
        poster: dl.poster ?? undefined,
      },
      season: dl.season ?? undefined,
      episode: dl.episode ?? undefined,
      positionMs: resume?.ms,
      durationMs: resume?.durationMs,
      remainingMin: remMin,
      pct: resume?.ms && resume.durationMs ? computePct(resume.ms, resume.durationMs) : undefined,
      offline: true,
      download: dl,
      reason: "offline",
      lastActivityAt: dl.startedAt,
    });
  }

  // 3. In-progress series whose typical episode duration fits maxMinutes (when online and no exact duration stored).
  if (!isOffline && maxMin >= 22) {
    for (const p of active) {
      if (p.type !== "series" || p.durationMs > 0) continue;
      // Only suggest as an episode-fit when budget accommodates a standard 30-45m episode.
      if (maxMin < 30) continue;
      const dl = matchDownload(downloads, p.metaId, p.season, p.episode);
      push({
        id: `ep:${p.metaId}:${p.season ?? 0}:${p.episode ?? 0}`,
        meta: { id: p.metaId, type: "series", name: p.name, poster: p.poster },
        season: p.season,
        episode: p.episode,
        positionMs: p.positionMs,
        offline: Boolean(dl),
        download: dl,
        reason: "episode_fit",
        lastActivityAt: p.updatedAt,
      });
    }
  }

  out.sort((a, b) => {
    if (boostOffline && a.offline !== b.offline) return a.offline ? -1 : 1;
    // Closest fit under the time budget, preferring active resumes.
    const aRem = a.remainingMin ?? maxMin;
    const bRem = b.remainingMin ?? maxMin;
    if (a.reason !== b.reason) {
      if (a.reason === "remaining" && b.reason !== "offline") return -1;
      if (b.reason === "remaining" && a.reason !== "offline") return 1;
    }
    if (aRem !== bRem) return bRem - aRem;
    return b.lastActivityAt - a.lastActivityAt;
  });

  return out.slice(0, opts.limit ?? 8);
}

/**
 * Resolves personal universe queries ("téléchargés", "en cours", "abandonnés",
 * "favoris", "à voir") straight from local profile-scoped stores.
 */
export function resolvePersonalCollection(
  scope: PersonalSearchScope,
  opts: { now?: number; limit?: number } = {},
): PersonalSuggestion[] {
  const now = opts.now ?? Date.now();
  const limit = opts.limit ?? 12;
  const downloads = completedDownloads();

  if (scope === "downloads") {
    return downloads
      .slice()
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, limit)
      .map((dl) => {
        const isEp = typeof dl.season === "number" && typeof dl.episode === "number";
        const resume = isEp
          ? readResumeEntry(dl.metaId, dl.season!, dl.episode!)
          : readResumeEntry(dl.metaId);
        return {
          id: `dl:${dl.id}`,
          meta: {
            id: dl.metaId,
            type: isEp ? "series" : "movie",
            name: dl.title || dl.metaId,
            poster: dl.poster ?? undefined,
          },
          season: dl.season ?? undefined,
          episode: dl.episode ?? undefined,
          positionMs: resume?.ms,
          durationMs: resume?.durationMs,
          pct: resume?.ms && resume.durationMs ? computePct(resume.ms, resume.durationMs) : undefined,
          offline: true,
          download: dl,
          reason: "offline" as const,
          lastActivityAt: dl.startedAt,
        };
      });
  }

  if (scope === "in_progress") {
    const lifecycle = readLifecycleMap();
    return gatherActiveProgress()
      .filter((p) => {
        const state = lifecycle[p.metaId];
        return !state || state.status === "active";
      })
      .slice(0, limit)
      .map((p) => {
        const dl = matchDownload(downloads, p.metaId, p.season, p.episode);
        const remMin =
          p.durationMs > p.positionMs
            ? Math.max(1, Math.ceil((p.durationMs - p.positionMs) / 60_000))
            : undefined;
        return {
          id: `ip:${p.metaId}`,
          meta: { id: p.metaId, type: p.type, name: p.name, poster: p.poster },
          season: p.season,
          episode: p.episode,
          positionMs: p.positionMs,
          durationMs: p.durationMs,
          remainingMin: remMin,
          pct: computePct(p.positionMs, p.durationMs),
          offline: Boolean(dl),
          download: dl,
          reason: "in_progress" as const,
          lastActivityAt: p.updatedAt,
        };
      });
  }

  if (scope === "abandoned") {
    const lifecycle = readLifecycleMap();
    return gatherActiveProgress()
      .filter((p) => {
        const state = lifecycle[p.metaId];
        if (state && (state.status === "abandoned" || state.status === "paused")) return true;
        return p.updatedAt > 0 && now - p.updatedAt >= STALE_SERIES_MS;
      })
      .slice(0, limit)
      .map((p) => {
        const dl = matchDownload(downloads, p.metaId, p.season, p.episode);
        return {
          id: `ab:${p.metaId}`,
          meta: { id: p.metaId, type: p.type, name: p.name, poster: p.poster },
          season: p.season,
          episode: p.episode,
          positionMs: p.positionMs,
          durationMs: p.durationMs,
          pct: computePct(p.positionMs, p.durationMs),
          offline: Boolean(dl),
          download: dl,
          reason: "abandoned" as const,
          lastActivityAt: p.updatedAt,
        };
      });
  }

  if (scope === "favorites") {
    return readProfileFavorites()
      .sort((a, b) => b.addedAt - a.addedAt)
      .slice(0, limit)
      .map((fav) => {
        const dl = matchDownload(downloads, fav.id);
        return {
          id: `fav:${fav.id}`,
          meta: { id: fav.id, type: fav.type, name: fav.name, poster: fav.poster },
          offline: Boolean(dl),
          download: dl,
          reason: "favorite" as const,
          lastActivityAt: fav.addedAt,
        };
      });
  }

  return readLocalEntries()
    .sort((a, b) => b.addedAt - a.addedAt)
    .slice(0, limit)
    .map((entry) => {
      const dl = matchDownload(downloads, entry.id);
      return {
        id: `wl:${entry.id}`,
        meta: { id: entry.id, type: entry.type, name: entry.name || entry.id, poster: entry.poster },
        offline: Boolean(dl),
        download: dl,
        reason: "watchlist" as const,
        lastActivityAt: entry.addedAt,
      };
    });
}
