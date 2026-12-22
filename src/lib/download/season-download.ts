import { invoke } from "@tauri-apps/api/core";
import { downloadDir as systemDownloadDir } from "@tauri-apps/api/path";
import type { Meta } from "@/lib/cinemeta";
import { magnetFromHash, type DebridStore } from "@/lib/debrid/types";
import { matchEpisodeFileIndex } from "@/lib/streams/episode-file";
import { resolveStream } from "@/lib/streams/resolve";
import type { ScoredStream } from "@/lib/streams/types";
import { torrentEngineAdd, torrentEngineSelectMany } from "@/lib/torrent/local-engine";
import { isVideoFile, localTorrentAllowed, trackersFromSources } from "@/lib/torrent/stremio-stream";
import type { PlayEpisode } from "@/lib/view";
import { activeDownloadFor, enqueueDownload, type DownloadItem } from "./downloads-store";

export type SeasonDownloadProgress = {
  total: number;
  done: number;
  queued: number;
  skipped: number;
  failed: number;
  current: PlayEpisode | null;
  insufficientSpace?: {
    requiredBytes: number;
    availableBytes: number;
  };
};

async function queryAvailableDownloadSpace(): Promise<number | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return null;
  try {
    let dir = "";
    try {
      const raw = localStorage.getItem("harbor.settings");
      dir = raw ? ((JSON.parse(raw) as { downloadDir?: string }).downloadDir?.trim() ?? "") : "";
    } catch {
      /* fall back to system default */
    }
    if (!dir) dir = (await systemDownloadDir().catch(() => "")) || "";
    if (!dir) return null;
    const free = await invoke<number>("download_available_space", { path: dir });
    return Number.isFinite(free) && free >= 0 ? free : null;
  } catch {
    return null;
  }
}

// An episode still to come is not missing from the pack — asking for it would only
// report it as a failure. A date we cannot read is no reason to skip one.
function hasAired(ep: PlayEpisode): boolean {
  const t = ep.airDate ? Date.parse(ep.airDate) : NaN;
  return !Number.isFinite(t) || t <= Date.now();
}

function alreadySaving(status: DownloadItem["status"]): boolean {
  return status === "queued" || status === "downloading" || status === "paused" || status === "done";
}

export function seasonPackEligible(stream: ScoredStream): boolean {
  return !!stream.infoHash;
}

export function seasonStreamLabel(stream: ScoredStream): string | null {
  return (
    [stream.resolution, stream.source].filter(Boolean).join(" ") ||
    stream.parsedTitle ||
    stream.title ||
    stream.name ||
    stream.addonName ||
    null
  );
}

// A pack stream returned for one episode carries that episode's identity: a ready
// `url`, a `fileIdx`, a filename hint and the pack's total size. Strip all of it so
// the resolver re-picks a file per episode from the episode hint, and so the size
// check compares against a single file instead of the whole pack.
function neutralizePackStream(stream: ScoredStream): ScoredStream {
  const behaviorHints = stream.behaviorHints ? { ...stream.behaviorHints } : undefined;
  if (behaviorHints) {
    delete behaviorHints.filename;
    delete behaviorHints.fileName;
    delete behaviorHints.videoSize;
  }
  return {
    ...stream,
    url: undefined,
    fileIdx: undefined,
    behaviorHints,
    size: null,
    season: null,
    episode: null,
  };
}

/**
 * Queue every episode of a season from a single torrent. Resolution runs one
 * episode at a time: the debrid is asked for the same magnet repeatedly, only the
 * episode hint changes, so each call returns that episode's file inside the pack.
 */
export async function runSeasonDownload(args: {
  meta: Meta;
  stream: ScoredStream;
  episodes: PlayEpisode[];
  debrids: DebridStore[];
  signal: AbortSignal;
  onProgress?: (p: SeasonDownloadProgress) => void;
  getAvailableSpace?: () => Promise<number | null>;
}): Promise<SeasonDownloadProgress> {
  const { meta, stream, debrids, signal, onProgress, getAvailableSpace } = args;
  const episodes = args.episodes.filter(hasAired);
  const label = seasonStreamLabel(stream);
  const base = neutralizePackStream(stream);
  const p: SeasonDownloadProgress = {
    total: episodes.length,
    done: 0,
    queued: 0,
    skipped: 0,
    failed: 0,
    current: null,
  };
  const emit = () => onProgress?.({ ...p });
  const checkSpace = getAvailableSpace ?? queryAvailableDownloadSpace;

  if (debrids.length === 0) {
    return runLocalEngineSeasonDownload({ ...args, episodes, label, p, emit, checkSpace });
  }

  // Pre-check available disk space when the pack stream advertises total size.
  if (stream.size && stream.size > 0) {
    const remainingCount = episodes.filter((ep) => {
      const existing = activeDownloadFor(meta.id, ep.season, ep.episode);
      return !(existing && alreadySaving(existing.status));
    }).length;
    if (remainingCount > 0) {
      const estimatedBytes =
        episodes.length > 0 ? Math.round((stream.size / episodes.length) * remainingCount) : stream.size;
      const freeBytes = await checkSpace();
      if (freeBytes != null && freeBytes < estimatedBytes) {
        p.insufficientSpace = { requiredBytes: estimatedBytes, availableBytes: freeBytes };
        p.failed = remainingCount;
        p.done = p.total;
        p.current = null;
        emit();
        return p;
      }
    }
  }

  for (const ep of episodes) {
    if (signal.aborted) break;
    p.current = ep;
    emit();

    const existing = activeDownloadFor(meta.id, ep.season, ep.episode);
    if (existing && alreadySaving(existing.status)) {
      p.skipped += 1;
      p.done += 1;
      continue;
    }

    const r = await resolveStream(base, debrids, signal, true, false, {
      season: ep.season ?? null,
      episode: ep.episode ?? null,
      absolute: ep.absoluteEpisode ?? null,
    });
    if (signal.aborted) break;
    p.done += 1;
    if (!r.ok) {
      p.failed += 1;
      emit();
      continue;
    }
    await enqueueDownload({
      meta,
      episode: ep,
      streamLabel: label,
      url: r.data.url,
      headers: r.data.headers,
      subtitles: r.data.subtitles,
    });
    p.queued += 1;
    emit();
  }

  p.current = null;
  emit();
  return p;
}

/**
 * P2P variant. Without a debrid there is no per-episode link to ask for: the torrent
 * is added once, every wanted file is selected in a single call, and each file is then
 * pulled over HTTP from the engine. Selecting them together is what makes this work —
 * one-file-at-a-time selection would have each download deselect the previous one.
 */
async function runLocalEngineSeasonDownload(args: {
  meta: Meta;
  stream: ScoredStream;
  episodes: PlayEpisode[];
  signal: AbortSignal;
  label: string | null;
  p: SeasonDownloadProgress;
  emit: () => void;
  checkSpace: () => Promise<number | null>;
}): Promise<SeasonDownloadProgress> {
  const { meta, stream, episodes, signal, label, p, emit, checkSpace } = args;
  if (!stream.infoHash || !localTorrentAllowed()) {
    p.failed = p.total;
    p.done = p.total;
    p.current = null;
    emit();
    return p;
  }

  const added = await torrentEngineAdd(
    magnetFromHash(stream.infoHash),
    trackersFromSources(stream.sources),
  );
  if (signal.aborted) return p;
  if (!added || added.files.length === 0) {
    p.failed = p.total;
    p.done = p.total;
    p.current = null;
    emit();
    return p;
  }

  const videos = added.files.filter(isVideoFile);
  const pool = videos.length > 0 ? videos : added.files;
  const names = pool.map((f) => f.name);

  // Resolve every episode to a file first: the engine selection has to name all of
  // them at once, so nothing can be queued before the whole mapping is known.
  const planned: Array<{ ep: PlayEpisode; idx: number; length: number }> = [];
  for (const ep of episodes) {
    const existing = activeDownloadFor(meta.id, ep.season, ep.episode);
    if (existing && alreadySaving(existing.status)) {
      p.skipped += 1;
      p.done += 1;
      continue;
    }
    const mi = matchEpisodeFileIndex(names, {
      season: ep.season ?? null,
      episode: ep.episode ?? null,
      absolute: ep.absoluteEpisode ?? null,
    });
    if (mi < 0) {
      p.failed += 1;
      p.done += 1;
      continue;
    }
    planned.push({ ep, idx: pool[mi].idx, length: pool[mi].length ?? 0 });
  }
  emit();

  if (planned.length === 0) {
    p.current = null;
    emit();
    return p;
  }

  const requiredBytes = planned.reduce((sum, item) => sum + Math.max(0, item.length), 0);
  if (requiredBytes > 0) {
    const freeBytes = await checkSpace();
    if (signal.aborted) return p;
    if (freeBytes != null && freeBytes < requiredBytes) {
      p.insufficientSpace = { requiredBytes, availableBytes: freeBytes };
      p.failed += planned.length;
      p.done += planned.length;
      p.current = null;
      emit();
      return p;
    }
  }

  const selected = await torrentEngineSelectMany(
    added.info_hash,
    planned.map((x) => x.idx),
  );
  if (signal.aborted) return p;
  if (!selected) {
    p.failed += planned.length;
    p.done += planned.length;
    p.current = null;
    emit();
    return p;
  }

  for (const { ep, idx } of planned) {
    if (signal.aborted) break;
    p.current = ep;
    emit();
    await enqueueDownload({
      meta,
      episode: ep,
      streamLabel: label,
      url: `${added.stream_base}/${added.info_hash.toLowerCase()}/${idx}`,
    });
    p.queued += 1;
    p.done += 1;
    emit();
  }

  p.current = null;
  emit();
  return p;
}

export type SeasonDownloadAudit = {
  airedTotal: number;
  completedCount: number;
  inProgressCount: number;
  missingEpisodes: PlayEpisode[];
  failedEpisodes: PlayEpisode[];
  missingSubtitleEpisodes: PlayEpisode[];
};

function normLangPrefix(lang?: string): string {
  return (lang ?? "").trim().toLowerCase().slice(0, 2);
}

/**
 * Inspects a season's aired episodes against local downloads to detect missing
 * files, failed/interrupted transfers, and completed files lacking preferred
 * sidecar subtitles so the user can repair gaps before going offline.
 */
export function auditSeasonDownloads(args: {
  metaId: string;
  aliases?: string[];
  episodes: PlayEpisode[];
  downloads: readonly DownloadItem[];
  preferredSubLangs?: readonly string[];
}): SeasonDownloadAudit {
  const idSet = new Set([args.metaId, ...(args.aliases ?? [])].filter(Boolean));
  const aired = args.episodes.filter(hasAired);
  const wantedLangs = new Set(
    (args.preferredSubLangs ?? []).map(normLangPrefix).filter(Boolean),
  );

  let completedCount = 0;
  let inProgressCount = 0;
  const missingEpisodes: PlayEpisode[] = [];
  const failedEpisodes: PlayEpisode[] = [];
  const missingSubtitleEpisodes: PlayEpisode[] = [];

  for (const ep of aired) {
    const matches = args.downloads.filter((d) => {
      const idOk =
        idSet.has(d.metaId) ||
        (Array.isArray(d.aliases) && d.aliases.some((alias) => idSet.has(alias)));
      return idOk && d.season === ep.season && d.episode === ep.episode;
    });
    const done = matches.find((d) => d.status === "done");
    if (done) {
      completedCount += 1;
      if (wantedLangs.size > 0) {
        const hasWantedSub = (done.subtitles ?? []).some((s) =>
          wantedLangs.has(normLangPrefix(s.lang)),
        );
        if (!hasWantedSub) missingSubtitleEpisodes.push(ep);
      }
      continue;
    }
    if (matches.some((d) => d.status === "queued" || d.status === "downloading" || d.status === "paused")) {
      inProgressCount += 1;
      continue;
    }
    if (matches.some((d) => d.status === "error" || d.status === "interrupted")) {
      failedEpisodes.push(ep);
      continue;
    }
    missingEpisodes.push(ep);
  }

  return {
    airedTotal: aired.length,
    completedCount,
    inProgressCount,
    missingEpisodes,
    failedEpisodes,
    missingSubtitleEpisodes,
  };
}
