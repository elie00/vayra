import { invoke } from "@tauri-apps/api/core";
import { downloadDir as systemDownloadDir } from "@tauri-apps/api/path";
import type { Meta } from "@/lib/cinemeta";
import { peekPickerCache } from "@/lib/picker-cache";
import { fetchAdjacentEpisodes } from "@/lib/series-episodes";
import { loadStoredSettings } from "@/lib/settings/load";
import { torrentEngineAdd, torrentEngineSelect } from "@/lib/torrent/local-engine";
import { magnetFromHash } from "@/lib/debrid/types";
import { trackersFromSources } from "@/lib/torrent/stremio-stream";
import type { PlayEpisode, PlayerStreamRef } from "@/lib/view";
import {
  activeDownloadFor,
  downloadSnapshot,
  enqueueDownload,
  removeDownload,
  type DownloadItem,
} from "./downloads-store";

const SMART_MIN_FREE_BYTES = 512 * 1024 * 1024;
const triggeredThisSession = new Set<string>();

export type SmartNextEpisodeOutcome =
  | { status: "skipped"; reason: string }
  | { status: "queued"; nextEpisode: PlayEpisode; removedWatchedId?: string };

export function resetSmartNextEpisodeSession(): void {
  triggeredThisSession.clear();
}

function seriesHasDownload(downloads: readonly DownloadItem[], metaId: string, aliases?: string[]): boolean {
  const ids = new Set([metaId, ...(aliases ?? [])].filter(Boolean));
  return downloads.some(
    (d) =>
      d.status === "done" &&
      (ids.has(d.metaId) || (Array.isArray(d.aliases) && d.aliases.some((a) => ids.has(a)))),
  );
}

async function defaultAvailableSpace(): Promise<number | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return null;
  try {
    const settings = loadStoredSettings();
    let dir = settings.downloadDir?.trim() ?? "";
    if (!dir) dir = (await systemDownloadDir().catch(() => "")) || "";
    if (!dir) return null;
    const free = await invoke<number>("download_available_space", { path: dir });
    return Number.isFinite(free) && free >= 0 ? free : null;
  } catch {
    return null;
  }
}

export type SmartNextEpisodeDeps = {
  online?: boolean;
  smartEnabled?: boolean;
  deleteWatched?: boolean;
  tmdbKey?: string;
  getDownloads?: () => readonly DownloadItem[];
  findActive?: typeof activeDownloadFor;
  fetchAdjacent?: typeof fetchAdjacentEpisodes;
  getAvailableSpace?: () => Promise<number | null>;
  enqueue?: typeof enqueueDownload;
  remove?: typeof removeDownload;
  resolveNextDirectUrl?: (
    meta: Meta,
    next: PlayEpisode,
    playing?: PlayerStreamRef,
  ) => Promise<{ url: string; headers?: Record<string, string> | null; streamLabel?: string | null } | null>;
};

async function resolveCachedNextStream(
  meta: Meta,
  next: PlayEpisode,
  playing?: PlayerStreamRef,
): Promise<{ url: string; headers?: Record<string, string> | null; streamLabel?: string | null } | null> {
  const cached = peekPickerCache(meta, next);
  const candidates = cached?.result?.picker?.all ?? [];
  const direct = candidates.find((s) => s.url && !s.infoHash);
  if (direct?.url) {
    return {
      url: direct.url,
      headers: direct.behaviorHints?.proxyHeaders?.request ?? null,
      streamLabel: [direct.resolution, direct.source].filter(Boolean).join(" ") || direct.title || null,
    };
  }
  const sameHash = playing?.infoHash
    ? candidates.find((s) => s.infoHash?.toLowerCase() === playing.infoHash?.toLowerCase())
    : undefined;
  const torrent = sameHash ?? candidates.find((s) => s.infoHash);
  if (torrent?.infoHash) {
    const magnet = magnetFromHash(torrent.infoHash);
    const added = await torrentEngineAdd(
      magnet,
      trackersFromSources(torrent.sources),
      torrent.fileIdx ?? undefined,
      false,
    );
    if (added && added.files.length > 0) {
      const idx = torrent.fileIdx ?? added.started_file_idx ?? added.files[0].idx;
      await torrentEngineSelect(added.info_hash, idx);
      return {
        url: `${added.stream_base}/${added.info_hash.toLowerCase()}/${idx}`,
        streamLabel: [torrent.resolution, torrent.source].filter(Boolean).join(" ") || null,
      };
    }
  }
  return null;
}

/**
 * Netflix-style Smart Downloads: when a viewer finishes an episode of a series
 * that already has offline downloads and `smartDownloadNextEpisode` is on,
 * automatically queue the next aired episode (subject to connectivity and free
 * space) and optionally remove the finished downloaded episode when
 * `deleteWatchedDownloads` is enabled.
 */
export async function maybeSmartDownloadNextEpisode(args: {
  meta: Meta;
  episode: PlayEpisode;
  imdbId?: string | null;
  playing?: PlayerStreamRef;
  deps?: SmartNextEpisodeDeps;
}): Promise<SmartNextEpisodeOutcome> {
  const { meta, episode, imdbId, playing, deps = {} } = args;
  const settings = loadStoredSettings();
  const enabled = deps.smartEnabled ?? settings.smartDownloadNextEpisode;
  if (!enabled) return { status: "skipped", reason: "disabled" };

  const online = deps.online ?? (typeof navigator === "undefined" || navigator.onLine !== false);
  if (!online) return { status: "skipped", reason: "offline" };

  const aliases = imdbId && imdbId !== meta.id ? [imdbId] : undefined;
  const downloads = (deps.getDownloads ?? downloadSnapshot)();
  if (!seriesHasDownload(downloads, meta.id, aliases)) {
    return { status: "skipped", reason: "series-not-downloaded" };
  }

  const adj = await (deps.fetchAdjacent ?? fetchAdjacentEpisodes)(
    meta,
    { season: episode.season, episode: episode.episode },
    { tmdbKey: deps.tmdbKey ?? settings.tmdbKey, kitsuStreamId: episode.kitsuStreamId },
  ).catch(() => ({ prev: null, next: null }));

  const next = adj.next;
  if (!next) return { status: "skipped", reason: "no-next-episode" };

  const airMs = next.airDate ? Date.parse(next.airDate) : NaN;
  if (Number.isFinite(airMs) && airMs > Date.now()) {
    return { status: "skipped", reason: "not-yet-aired" };
  }

  const dedupKey = `${meta.id}|s${next.season}e${next.episode}`;
  if (triggeredThisSession.has(dedupKey)) {
    return { status: "skipped", reason: "already-triggered" };
  }

  const findActive = deps.findActive ?? activeDownloadFor;
  const existingNext = findActive(meta.id, next.season, next.episode);
  if (
    existingNext &&
    (existingNext.status === "done" ||
      existingNext.status === "downloading" ||
      existingNext.status === "queued" ||
      existingNext.status === "paused")
  ) {
    return { status: "skipped", reason: "already-downloaded" };
  }

  const freeBytes = await (deps.getAvailableSpace ?? defaultAvailableSpace)();
  if (freeBytes != null && freeBytes < SMART_MIN_FREE_BYTES) {
    return { status: "skipped", reason: "low-disk-space" };
  }

  const resolved = await (deps.resolveNextDirectUrl ?? resolveCachedNextStream)(meta, next, playing);
  if (!resolved) return { status: "skipped", reason: "no-cached-source" };

  triggeredThisSession.add(dedupKey);
  await (deps.enqueue ?? enqueueDownload)({
    meta,
    episode: next,
    url: resolved.url,
    headers: resolved.headers ?? null,
    streamLabel: resolved.streamLabel ?? null,
    aliases,
  });

  let removedWatchedId: string | undefined;
  const deleteWatched = deps.deleteWatched ?? settings.deleteWatchedDownloads;
  if (deleteWatched) {
    const watchedDl = downloads.find(
      (d) =>
        d.status === "done" &&
        (d.metaId === meta.id || (Array.isArray(d.aliases) && d.aliases.includes(meta.id))) &&
        d.season === episode.season &&
        d.episode === episode.episode,
    );
    if (watchedDl) {
      removedWatchedId = watchedDl.id;
      void (deps.remove ?? removeDownload)(watchedDl.id).catch(() => {});
    }
  }

  return { status: "queued", nextEpisode: next, removedWatchedId };
}
