import { downloadDir as systemDownloadDir } from "@tauri-apps/api/path";
import { isAndroidTauri, pathSeparator } from "@/lib/platform";
import { setAndroidBackgroundWork } from "@/lib/player/exo/bridge";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useSyncExternalStore } from "react";
import { emitAppFeedback } from "@/lib/app-feedback";
import { t } from "@/lib/i18n";
import { readBackup, saveBackup } from "./registry-backup";
import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";
import {
  engineFileFromUrl,
  releaseTorrentForDownload,
  resolveCurrentEngineUrl,
  retainTorrentForDownload,
  torrentEngineStats,
} from "@/lib/torrent/local-engine";
import { isLocalEngineUrl } from "@/lib/stremio-server";
import { buildDefaultFilename, sanitizeName } from "./filename";
import { DEFAULT_DOWNLOAD_POLICY, remainingBudget, sanitizeDownloadPolicy, type DownloadPolicy } from "./policy";
import { bundleDownloadSubtitles, isExpiredLinkError } from "./subtitle-bundler";
import {
  downloadFileExists,
  removeDownloadFile,
  startDownload,
  type DownloadHandle,
  type DownloadReceipt,
} from "./video-download";

export type DownloadSubtitleRef = {
  url: string;
  localPath?: string;
  lang?: string;
  id?: string;
  title?: string;
};

export type DownloadItem = {
  downloadRoot?: string;
  receipt?: DownloadReceipt;
  priority?: number;
  aliases?: string[];
  subtitles?: DownloadSubtitleRef[];
  id: string;
  metaId: string;
  title: string;
  subtitle: string | null;
  poster: string | null;
  season: number | null;
  episode: number | null;
  streamLabel: string | null;
  url: string;
  path: string;
  status:
    | "queued"
    | "downloading"
    | "paused"
    | "done"
    | "error"
    | "canceled"
    | "removing"
    | "removal-error"
    | "interrupted";
  receivedBytes: number;
  totalBytes: number | null;
  ratio: number;
  bytesPerSec: number;
  error: string | null;
  startedAt: number;
};

export type DownloadFallbackResult = {
  url: string;
  headers?: Record<string, string> | null;
  streamLabel?: string | null;
};

export type DownloadFallbackCandidate = {
  label: string | null;
  resolve: () => Promise<DownloadFallbackResult | null>;
};

type EnqueueArgs = {
  meta: Meta;
  episode?: PlayEpisode;
  streamLabel?: string | null;
  url: string;
  headers?: Record<string, string> | null;
  /** Alternative sources to try automatically if a torrent stalls. */
  fallbacks?: DownloadFallbackCandidate[];
  /** A path chosen in the save dialog; existing files still receive a suffix. */
  destinationPath?: string;
  /** Alternative catalog IDs (e.g. IMDb tt* / TMDB tmdb:*) for offline lookup parity. */
  aliases?: string[];
  /** Sidecar subtitle references associated with the downloaded stream. */
  subtitles?: DownloadSubtitleRef[];
};

const items = new Map<string, DownloadItem>();
const handles = new Map<string, DownloadHandle>();
const speed = new Map<string, { bytes: number; at: number }>();
const listeners = new Set<() => void>();
const reserved = new Map<string, number>();
// Held before the first filesystem check so simultaneous enqueues cannot both
// accept the same name. Once registered, the item itself owns these paths.
const reservedPaths = new Set<string>();
const POLICY_KEY = "vayra.download.policy.v1";
let policy = DEFAULT_DOWNLOAD_POLICY;
try { policy = sanitizeDownloadPolicy(JSON.parse(localStorage.getItem(POLICY_KEY) || "{}")); } catch { /* defaults */ }

export function configureDownloads(next: Partial<DownloadPolicy>): void {
  const previous = policy;
  policy = sanitizeDownloadPolicy({ ...policy, ...next });
  if (policy.quotaGiB && (!previous.quotaGiB || policy.quotaGiB < previous.quotaGiB)) {
    for (const id of handles.keys()) pauseDownload(id);
  }
  for (const id of [...handles.keys()].slice(policy.concurrent)) pauseDownload(id);
  try { localStorage.setItem(POLICY_KEY, JSON.stringify(policy)); } catch { /* session-only policy */ }
  listeners.forEach((listener) => listener());
  pump();
}
export function useDownloadPolicy(): DownloadPolicy { return useSyncExternalStore(subscribe, () => policy, () => policy); }
export function prioritizeDownload(id: string): void {
  const item = items.get(id);
  if (item?.status !== "queued") return;
  patch(id, { priority: Math.max(0, ...snapshot.map((d) => d.priority ?? 0)) + 1 });
  pump();
}

/**
 * How many downloads actually run at once. A season queues every episode at
 * once, and letting all of them pull together helps none of them finish: over
 * the local torrent engine they compete for the same pieces, and each waiting
 * request holds a connection open the whole time.
 */
export const MAX_ACTIVE_DOWNLOADS = 3;
export const MAX_ACTIVE_TORRENT_DOWNLOADS = 2;
export const STALL_CHECK_INTERVAL_MS = 5_000;
export const STALL_GRACE_MS = 40_000;
export const STALL_MIN_BPS = 150 * 1024;

// Downloads accepted but not started yet, oldest first, with the headers their
// request needs once a slot frees up.
const waiting: string[] = [];
const waitingHeaders = new Map<string, Record<string, string> | undefined>();
// Authorization headers are not persisted, but must survive a pause during the
// current session so resuming the same protected source still works.
const requestHeaders = new Map<string, Record<string, string> | undefined>();
const downloadFallbacks = new Map<string, DownloadFallbackCandidate[]>();
const stallWatchdogs = new Map<string, ReturnType<typeof setInterval>>();
const lastProgressAt = new Map<string, number>();
const replacements = new WeakMap<DownloadHandle, DownloadFallbackResult>();
const resumeWhenSettled = new Set<string>();
const removals = new Map<string, Promise<boolean>>();
let diskFullHalted = false;

const DISK_FULL_RE =
  /\benospc\b|no space left|disk(?:\s+is)?\s+full|not enough (?:free )?space|insufficient (?:disk |storage )?space|storage(?:\s+is)?\s+full|os error 28\b|error 112\b|espace.*insuffisant|disque plein/i;

export function isDiskFullError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return DISK_FULL_RE.test(msg);
}

function haltQueueOnDiskFull(): void {
  diskFullHalted = true;
  const pausedIds = waiting.splice(0, waiting.length);
  for (const queuedId of pausedIds) {
    waitingHeaders.delete(queuedId);
    const queued = items.get(queuedId);
    if (queued && queued.status === "queued") {
      patch(queuedId, {
        status: "paused",
        error: t("Paused: not enough free storage."),
        bytesPerSec: 0,
      });
    }
  }
  emitAppFeedback({ kind: "error", text: t("Download paused: not enough free storage.") });
}

let snapshot: DownloadItem[] = [];

const PERSIST_KEY = "harbor.downloads.v1";

// A download reports progress about four times a second, so persisting on every
// change would serialize the whole list and block on localStorage that often —
// times the number of active downloads, which a season queue makes large.
const PERSIST_DEBOUNCE_MS = 1000;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

let recoveryWarning = false;
let failedWrite = false;
let revision = 0;
function persist() {
  revision++;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const durable = [...items.values()].map((d) => ({
    ...d, bytesPerSec: 0, url: d.status === "done" || d.status === "canceled" ? "" : d.url,
  }));
  const next = JSON.stringify(durable);
  let base: string | null = null;
  try {
    base = localStorage.getItem(PERSIST_KEY);
    localStorage.setItem(PERSIST_KEY, next);
    if (localStorage.getItem(PERSIST_KEY) !== next) throw new Error("Write failed");
    if (failedWrite && typeof indexedDB !== "undefined") void saveBackup(null).catch(() => undefined);
    failedWrite = false;
    recoveryWarning = false;
  } catch {
    if (typeof indexedDB !== "undefined") {
      void saveBackup({ base, next }).catch(() => {
        if (failedWrite && !recoveryWarning) {
          recoveryWarning = true;
          emitAppFeedback({ kind: "error", text: t("Keep VAYRA open until the download list is saved.") });
        }
      });
    }
    if (!failedWrite) {
      failedWrite = true;
      emitAppFeedback({
        kind: "error", text: t("Download list not saved. Free some space and try again."),
        action: { label: t("Retry"), onAction: persist },
      });
    }
    persistTimer = setTimeout(persist, 15000);
  }
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(persist, PERSIST_DEBOUNCE_MS);
}

let lastReportedActiveDownloads = -1;
function syncAndroidBackgroundWork() {
  if (!isAndroidTauri()) return;
  const activeCount = snapshot.filter((d) => d.status === "downloading" || d.status === "queued").length;
  if (activeCount === lastReportedActiveDownloads) return;
  lastReportedActiveDownloads = activeCount;
  const label =
    activeCount > 0
      ? activeCount === 1
        ? t("1 download in progress")
        : t("{n} downloads in progress", { n: activeCount })
      : "";
  setAndroidBackgroundWork(activeCount > 0, label);
}

// `durable` writes right away: what the list looks like after a restart hinges on
// it. Byte counts only refine an entry that is already on disk, so they can wait.
function rebuild(durable = true) {
  snapshot = [...items.values()].sort((a, b) => b.startedAt - a.startedAt);
  syncAndroidBackgroundWork();
  if (durable) persist();
  else schedulePersist();
  listeners.forEach((l) => l());
}

function hydrate(recovered?: string) {
  try {
    const raw = recovered ?? localStorage.getItem(PERSIST_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw) as DownloadItem[];
    if (!Array.isArray(arr)) return;
    if (recovered) items.clear();
    for (const d of arr) {
      if (!d || typeof d.id !== "string" || typeof d.path !== "string") continue;
      const status = d.status === "removing" ? "removal-error" : d.status === "downloading" || d.status === "queued" ? "interrupted" : d.status;
      items.set(d.id, { ...d, status, bytesPerSec: 0 });
    }
    snapshot = [...items.values()].sort((a, b) => b.startedAt - a.startedAt);
  } catch {
    /* ignore */
  }
}

hydrate();
if (typeof indexedDB !== "undefined") {
  void readBackup().then(backup => {
    if (!backup || revision !== 0 || localStorage.getItem(PERSIST_KEY) !== backup.base) return;
    hydrate(backup.next);
    failedWrite = true;
    rebuild();
  }).catch(() => { /* The regular registry is still available. */ });
}

function patch(id: string, next: Partial<DownloadItem>) {
  const cur = items.get(id);
  if (!cur) return;
  items.set(id, { ...cur, ...next });
  rebuild(Boolean(next.receipt) || (next.status !== undefined && next.status !== cur.status));
}

const sep = pathSeparator;

async function resolveDir(): Promise<string> {
  try {
    const raw = localStorage.getItem("harbor.settings");
    const fromSettings = raw ? (JSON.parse(raw) as { downloadDir?: string }).downloadDir?.trim() : "";
    if (fromSettings) return fromSettings;
  } catch {
    /* fall through to system default */
  }
  return (await systemDownloadDir().catch(() => "")) || "";
}

function downloadPaths(path: string): string[] {
  return [path, `${path}.part`, `${path}.part.vayra-resume.json`];
}

function releasePath(path: string): void {
  for (const ownedPath of downloadPaths(path)) reservedPaths.delete(ownedPath);
}

async function reservePath(path: string): Promise<boolean> {
  const paths = downloadPaths(path);
  if (paths.some((candidate) => reservedPaths.has(candidate))) return false;
  for (const item of items.values()) {
    if (downloadPaths(item.path).some((ownedPath) => paths.includes(ownedPath))) return false;
  }
  for (const candidate of paths) reservedPaths.add(candidate);
  try {
    const exists = await Promise.all(paths.map(downloadFileExists));
    if (!exists.some(Boolean)) return true;
    releasePath(path);
    return false;
  } catch (error) {
    releasePath(path);
    throw new Error("Impossible de vérifier la destination du téléchargement. Vérifiez l’accès au dossier.", { cause: error });
  }
}

async function reserveUniquePath(path: string): Promise<string> {
  const s = sep();
  const slash = path.lastIndexOf(s);
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const file = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = file.lastIndexOf(".");
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : "";
  for (let i = 1; i <= 1000; i++) {
    const candidate = i === 1 ? path : `${dir}${stem} (${i})${ext}`;
    if (await reservePath(candidate)) return candidate;
  }
  throw new Error("Aucun nom de fichier disponible pour ce téléchargement. Choisissez un autre nom ou dossier.");
}

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}${Math.floor(performance.now()).toString(36)}`;
}

export function activeDownloadFor(
  metaId: string,
  season?: number | null,
  episode?: number | null,
): DownloadItem | null {
  const matches = snapshot.filter(d => d.metaId === metaId && d.status !== "canceled"
    && d.season === (season ?? null) && d.episode === (episode ?? null));
  return matches.find(d => d.status === "downloading" || d.status === "queued")
    ?? matches.find(d => d.status === "done") ?? matches[0] ?? null;
}

export async function enqueueDownload(args: EnqueueArgs): Promise<string> {
  const { meta, episode, streamLabel, url, destinationPath } = args;
  // Snapshot protected request credentials before any asynchronous directory or
  // path lookup. This copy stays in memory, never in the persisted item.
  const headers = args.headers ? { ...args.headers } : undefined;
  let requestedPath = destinationPath;
  if (requestedPath !== undefined && !requestedPath.trim()) {
    throw new Error("Choisissez un nom de fichier pour le téléchargement.");
  }
  let downloadRoot = await resolveDir();
  if (requestedPath === undefined) {
    let dir = downloadRoot;
    try {
      const raw = localStorage.getItem("harbor.settings");
      const settings = raw ? (JSON.parse(raw) as { downloadCreateFolders?: boolean }) : null;
      if (settings?.downloadCreateFolders && dir) {
        const folderName = sanitizeName(meta.name || "download");
        // The backend creates the folder along with the file it writes there.
        dir = `${dir}${dir.endsWith(sep()) ? "" : sep()}${folderName}`;
      }
    } catch {}
    const filename = buildDefaultFilename(meta, episode, url, streamLabel);
    requestedPath = dir ? `${dir}${dir.endsWith(sep()) ? "" : sep()}${filename}` : filename;
  }
  if (destinationPath && (!downloadRoot || !destinationPath.startsWith(downloadRoot.replace(/[\\/]+$/, "") + sep()))) {
    const boundary = Math.max(destinationPath.lastIndexOf("/"), destinationPath.lastIndexOf("\\"));
    downloadRoot = destinationPath.slice(0, Math.max(0, boundary + 1));
  }
  const path = await reserveUniquePath(requestedPath);
  try {
    const id = randomId();
    const item: DownloadItem = {
      id,
      metaId: meta.id,
      title: meta.name ?? "Download",
      subtitle: episode
        ? `S${episode.imdbSeason ?? episode.season} · E${String(episode.imdbEpisode ?? episode.episode).padStart(2, "0")}${episode.name ? ` · ${episode.name}` : ""}`
        : (meta.releaseInfo ?? null),
      poster: meta.poster ?? null,
      season: episode?.season ?? null,
      episode: episode?.episode ?? null,
      streamLabel: streamLabel ?? null,
      ...(args.aliases && args.aliases.length > 0 ? { aliases: [...new Set(args.aliases.filter(Boolean))] } : {}),
      ...(args.subtitles && args.subtitles.length > 0 ? { subtitles: args.subtitles.map((s) => ({ ...s })) } : {}),
      url,
      path,
      downloadRoot,
      status: "downloading",
      receivedBytes: 0,
      totalBytes: null,
      ratio: 0,
      bytesPerSec: 0,
      error: null,
      startedAt: Date.now(),
    };
    items.set(id, { ...item, status: "queued" });
    requestHeaders.set(id, headers);
    if (args.fallbacks && args.fallbacks.length > 0) {
      downloadFallbacks.set(id, [...args.fallbacks]);
    }
    rebuild();
    // The player may close even while this transfer waits for a queue slot.
    // Register ownership now, not only when its HTTP copy begins.
    if (isLocalEngineUrl(url)) {
      try { await retainTorrentForDownload(id, url); }
      catch (error) {
        if (items.get(id)?.status === "queued") patch(id, { status: "error", error: failureMessage(error) });
        return id;
      }
    }
    if (items.get(id)?.status === "queued") {
      diskFullHalted = false;
      startOrQueue(id);
    }
    return id;
  } finally {
    releasePath(path);
  }
}

function activeTorrentCount(): number {
  let count = 0;
  for (const id of handles.keys()) {
    const item = items.get(id);
    if (item && isLocalEngineUrl(item.url)) count += 1;
  }
  return count;
}

function canStartItem(item: DownloadItem): boolean {
  if (handles.size >= policy.concurrent) return false;
  if (isLocalEngineUrl(item.url)) {
    return activeTorrentCount() < Math.min(policy.concurrent, MAX_ACTIVE_TORRENT_DOWNLOADS);
  }
  return true;
}

function stopStallWatchdog(id: string): void {
  const timer = stallWatchdogs.get(id);
  if (timer) {
    clearInterval(timer);
    stallWatchdogs.delete(id);
  }
  lastProgressAt.delete(id);
}

async function tryFallbackSource(id: string): Promise<void> {
  const handle = handles.get(id);
  const candidates = downloadFallbacks.get(id);
  if (!handle || !candidates?.length) return;
  stopStallWatchdog(id);
  while (candidates.length) {
    const candidate = candidates.shift()!;
    const resolved = await candidate.resolve().catch(() => null);
    const item = items.get(id);
    // The original transfer is still live during lookup. Never override a
    // completion, pause, removal, or a new transfer with the same download ID.
    if (handles.get(id) !== handle || item?.status !== "downloading") return;
    if (item.ratio >= 1) return;
    if (lastProgressAt.has(id)) {
      if (resolved) candidates.unshift(candidate);
      startStallWatchdog(id, item.url);
      return;
    }
    if (!resolved?.url || resolved.url === item.url) continue;
    replacements.set(handle, { ...resolved, streamLabel: resolved.streamLabel ?? candidate.label });
    handle.abort();
    return;
  }
}

function startStallWatchdog(id: string, url: string): void {
  stopStallWatchdog(id);
  if (!isLocalEngineUrl(url)) return;
  const candidates = downloadFallbacks.get(id);
  if (!candidates || candidates.length === 0) return;
  lastProgressAt.set(id, Date.now());
  const timer = setInterval(() => {
    void (async () => {
      const item = items.get(id);
      if (!item || item.status !== "downloading") {
        stopStallWatchdog(id);
        return;
      }
      const remaining = downloadFallbacks.get(id);
      if (!remaining || remaining.length === 0) {
        stopStallWatchdog(id);
        return;
      }
      const stalledFor = Date.now() - (lastProgressAt.get(id) ?? item.startedAt);
      if (stalledFor < STALL_GRACE_MS) return;
      const file = engineFileFromUrl(item.url);
      if (file) {
        const stats = await torrentEngineStats(file.infoHash, file.fileIdx).catch(() => null);
        if (stallWatchdogs.get(id) !== timer || Date.now() - (lastProgressAt.get(id) ?? item.startedAt) < STALL_GRACE_MS) return;
        if (stats && stats.peers >= 3 && stats.downloadSpeed >= STALL_MIN_BPS) {
          lastProgressAt.set(id, Date.now());
          return;
        }
      }
      await tryFallbackSource(id);
    })();
  }, STALL_CHECK_INTERVAL_MS);
  stallWatchdogs.set(id, timer);
}

// Tauri rejects commands with a plain string; keep it rather than a generic label.
function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" && error.trim() ? error : "Download failed";
}

function beginDownload(id: string, headers: Record<string, string> | undefined): void {
  const item = items.get(id);
  if (!item) return;
  const { url, path } = item;
  const available = remainingBudget(policy, [...items.values()].map((d) => d.receivedBytes), [...reserved.values()]);
  if (available !== undefined && available <= 0) {
    patch(id, { status: "error", error: "Download storage limit reached", bytesPerSec: 0 });
    return;
  }
  const maxBytes = available === undefined ? undefined : item.receivedBytes + available;
  if (available !== undefined) reserved.set(id, available);
  speed.set(id, { bytes: item.receivedBytes, at: Date.now() });
  let transport: DownloadHandle | undefined;
  let canceled = false;
  startStallWatchdog(id, url);
  const handle: DownloadHandle = {
    abort: () => { canceled = true; transport?.abort(); },
    promise: (async () => {
      let effectiveUrl = url;
      if (isLocalEngineUrl(url)) {
        await retainTorrentForDownload(id, url);
        if (typeof resolveCurrentEngineUrl === "function") {
          effectiveUrl = await resolveCurrentEngineUrl(url);
          if (effectiveUrl !== url) patch(id, { url: effectiveUrl });
        }
      }
      if (canceled) {
        const error = new Error("Download canceled"); error.name = "AbortError"; throw error;
      }
      let prevReceived = item.receivedBytes;
      transport = startDownload(id, effectiveUrl, path, (p) => {
        if (maxBytes !== undefined) reserved.set(id, Math.max(0, Math.min(p.totalBytes ?? maxBytes, maxBytes) - p.receivedBytes));
        const now = Date.now();
        const s = speed.get(id);
        let bps = 0;
        const sampled = s && now - s.at >= 500;
        if (sampled) {
          bps = ((p.receivedBytes - s.bytes) / (now - s.at)) * 1000;
          speed.set(id, { bytes: p.receivedBytes, at: now });
        }
        if (bps >= STALL_MIN_BPS || p.receivedBytes - prevReceived >= STALL_MIN_BPS) {
          lastProgressAt.set(id, now);
          prevReceived = p.receivedBytes;
        }
        patch(id, {
          ...(p.receipt ? { receipt: p.receipt } : {}),
          receivedBytes: p.receivedBytes,
          totalBytes: p.totalBytes,
          ratio: p.ratio,
          ...(sampled ? { bytesPerSec: Math.max(0, bps) } : {}),
        });
        pump();
      }, headers, maxBytes, item.receipt);
      await transport.promise;
    })().catch((error: unknown) => {
      // A user pause/cancel wins even if native selection rejects while stopping.
      if (canceled) {
        const aborted = new Error("Download canceled"); aborted.name = "AbortError"; throw aborted;
      }
      throw error;
    }),
  };
  handles.set(id, handle);
  let restart = false;
  handle.promise
    .then(() => {
      const doneItem = items.get(id);
      if (!doneItem || doneItem.status === "removing") return;
      patch(id, { status: "done", ratio: 1, bytesPerSec: 0 });
      requestHeaders.delete(id);
      downloadFallbacks.delete(id);
      if (doneItem.subtitles?.some((s) => !s.localPath && /^https?:\/\//i.test(s.url))) {
        void bundleDownloadSubtitles(doneItem.path, doneItem.subtitles)
          .then((bundled) => {
            if (items.get(id)?.status === "done") {
              patch(id, { subtitles: bundled });
            }
          })
          .catch(() => {
            /* keep original subtitle refs on bundler failure */
          });
      }
    })
    .catch(async (e: unknown) => {
      if (items.get(id)?.status === "removing") return;
      if (e instanceof Error && e.name === "AbortError") {
        const next = replacements.get(handle);
        if (next && items.get(id)?.status === "downloading") {
          try {
            await releaseTorrentForDownload(id);
          } catch (error) {
            if (items.get(id)?.status === "downloading") {
              patch(id, { status: "error", error: failureMessage(error), bytesPerSec: 0 });
            }
            return;
          }
          const latest = items.get(id);
          if (latest?.status !== "downloading") return;
          emitAppFeedback({
            kind: "info",
            text: `Source lente détectée — bascule vers ${next.streamLabel || "une autre source"}…`,
          });
          requestHeaders.set(id, next.headers ? { ...next.headers } : undefined);
          patch(id, {
            url: next.url, streamLabel: next.streamLabel ?? latest.streamLabel,
            receivedBytes: 0, totalBytes: null, ratio: 0, bytesPerSec: 0, error: null,
          });
          restart = true;
          return;
        }
        if (items.get(id)?.status !== "paused") {
          patch(id, { status: "canceled", bytesPerSec: 0 });
          requestHeaders.delete(id);
          downloadFallbacks.delete(id);
        }
        return;
      }
      const msg = failureMessage(e);
      if (isExpiredLinkError(e) || isExpiredLinkError(msg)) {
        const candidates = downloadFallbacks.get(id);
        if (candidates && candidates.length > 0) {
          while (candidates.length > 0) {
            const candidate = candidates.shift()!;
            const resolved = await candidate.resolve().catch(() => null);
            if (resolved?.url) {
              requestHeaders.set(id, resolved.headers ? { ...resolved.headers } : undefined);
              patch(id, {
                url: resolved.url,
                streamLabel: resolved.streamLabel ?? items.get(id)?.streamLabel ?? null,
                error: null,
                bytesPerSec: 0,
              });
              restart = true;
              return;
            }
          }
        }
      }
      patch(id, { status: "error", error: msg, bytesPerSec: 0 });
      if (isDiskFullError(e) || isDiskFullError(msg)) {
        haltQueueOnDiskFull();
      }
    })
    .finally(async () => {
      reserved.delete(id);
      handles.delete(id);
      speed.delete(id);
      stopStallWatchdog(id);
      if (restart && items.get(id)?.status === "downloading") startOrQueue(id);
      const status = items.get(id)?.status;
      if (!status || status === "done" || status === "canceled") await releaseTorrentForDownload(id);
      if (resumeWhenSettled.delete(id) && items.get(id)?.status === "paused") {
        startOrQueue(id);
      }
      pump();
    });
}

function startOrQueue(id: string): void {
  const item = items.get(id);
  if (!item || handles.has(id)) return;
  const budget = remainingBudget(policy, [...items.values()].map((d) => d.receivedBytes), [...reserved.values()]);
  if (canStartItem(item) && (budget === undefined || budget > 0 || handles.size === 0)) {
    patch(id, { status: "downloading", error: null, bytesPerSec: 0 });
    beginDownload(id, requestHeaders.get(id));
    return;
  }
  if (!waiting.includes(id)) waiting.push(id);
  waitingHeaders.set(id, requestHeaders.get(id));
  patch(id, { status: "queued", error: null, bytesPerSec: 0 });
}

// Hand the freed slot to the entry that has waited longest and is still wanted.
function pump(): void {
  if (diskFullHalted) return;
  waiting.sort((a, b) => (items.get(b)?.priority ?? 0) - (items.get(a)?.priority ?? 0));
  while (handles.size < policy.concurrent) {
    const available = remainingBudget(policy, [...items.values()].map((d) => d.receivedBytes), [...reserved.values()]);
    if (available !== undefined && available <= 0) return;
    let pickedIndex = -1;
    for (let i = 0; i < waiting.length; ) {
      const candidateId = waiting[i];
      const candidateItem = items.get(candidateId);
      if (!candidateItem || candidateItem.status !== "queued") {
        waiting.splice(i, 1);
        waitingHeaders.delete(candidateId);
        continue;
      }
      if (canStartItem(candidateItem)) {
        pickedIndex = i;
        break;
      }
      i += 1;
    }
    if (pickedIndex < 0) return;
    const [id] = waiting.splice(pickedIndex, 1);
    const headers = waitingHeaders.get(id);
    waitingHeaders.delete(id);
    patch(id, { status: "downloading" });
    beginDownload(id, headers);
  }
}

function dropFromQueue(id: string): void {
  const at = waiting.indexOf(id);
  if (at >= 0) waiting.splice(at, 1);
  waitingHeaders.delete(id);
}

export function cancelDownload(id: string): void {
  if (["removing", "removal-error"].includes(items.get(id)?.status ?? "")) return;
  stopStallWatchdog(id);
  downloadFallbacks.delete(id);
  const handle = handles.get(id);
  if (handle) {
    resumeWhenSettled.delete(id);
    requestHeaders.delete(id);
    patch(id, { status: "canceled", bytesPerSec: 0 });
    handle.abort();
    return;
  }
  // A queued or paused transfer still owns its torrent until explicitly canceled.
  const status = items.get(id)?.status;
  if (!status || status === "done" || status === "canceled") return;
  dropFromQueue(id);
  requestHeaders.delete(id);
  patch(id, { status: "canceled", bytesPerSec: 0 });
  void releaseTorrentForDownload(id);
}

export function pauseDownload(id: string): void {
  const item = items.get(id);
  if (!item || (item.status !== "downloading" && item.status !== "queued")) return;
  stopStallWatchdog(id);
  if (item.status === "queued") dropFromQueue(id);
  patch(id, { status: "paused", bytesPerSec: 0 });
  handles.get(id)?.abort();
  if (item.status === "queued") pump();
}

export function resumeDownload(id: string): void {
  const status = items.get(id)?.status;
  if (status !== "paused" && status !== "interrupted" && status !== "error") return;
  diskFullHalted = false;
  if (handles.has(id)) {
    resumeWhenSettled.add(id);
    return;
  }
  startOrQueue(id);
}

/**
 * Updates an expired/protected download URL while keeping its partial `.part`
 * bytes and receipt intact, then resumes transfer immediately.
 */
export function resumeDownloadWithFreshUrl(
  id: string,
  freshUrl: string,
  headers?: Record<string, string> | null,
): boolean {
  const item = items.get(id);
  if (!item || !freshUrl.trim()) return false;
  if (item.status !== "paused" && item.status !== "interrupted" && item.status !== "error") {
    return false;
  }
  requestHeaders.set(id, headers ? { ...headers } : undefined);
  patch(id, { url: freshUrl.trim(), error: null });
  resumeDownload(id);
  return true;
}

export function removeDownload(id: string): Promise<boolean> {
  const pending = removals.get(id);
  if (pending) return pending;
  const item = items.get(id);
  if (!item) return Promise.resolve(true);
  const handle = handles.get(id);
  // Retain ownership while the native task stops and deletion is in flight.
  // Otherwise a new enqueue could take the name and be deleted by this one.
  for (const path of downloadPaths(item.path)) reservedPaths.add(path);
  stopStallWatchdog(id);
  downloadFallbacks.delete(id);
  resumeWhenSettled.delete(id);
  requestHeaders.delete(id);
  patch(id, { status: "removing", error: null, bytesPerSec: 0 });
  handle?.abort();
  speed.delete(id);
  dropFromQueue(id);
  const removal = (async () => {
    // Cancellation only sets a native flag; its event arrives after the writer
    // has stopped. Never unlink a partial while that old writer can recreate it.
    if (handle) await handle.promise.catch(() => { /* Writer stopped after cancellation or failure. */ });
    try {
      const root = item.downloadRoot || await resolveDir();
      const current = items.get(id) ?? item;
      const receipt = current.receipt;
      const hasReceipt = Boolean(receipt?.file || receipt?.part || receipt?.resume);
      const expectedBytes = !hasReceipt
        ? (current.receivedBytes > 0
            ? current.receivedBytes
            : current.totalBytes && current.totalBytes > 0
              ? current.totalBytes
              : undefined)
        : undefined;
      const folderCleanupSucceeded = expectedBytes !== undefined
        ? await removeDownloadFile(item.path, root, receipt, expectedBytes)
        : await removeDownloadFile(item.path, root, receipt);
      items.delete(id);
      rebuild();
      if (folderCleanupSucceeded === false) {
        emitAppFeedback({ kind: "info", text: t("The video was deleted, but its folder could not be removed.") });
      }
      return true;
    } catch (error) {
      // Keep the bytes in the quota and the item visible until native removal
      // succeeds. A partially deleted file must not become playable/resumable.
      patch(id, { status: "removal-error", error: error instanceof Error ? error.message : "File deletion failed" });
      return false;
    } finally {
      removals.delete(id);
      releasePath(item.path);
      void releaseTorrentForDownload(id);
      pump();
    }
  })();
  removals.set(id, removal);
  return removal;
}

/** User-confirmed list cleanup. Never touches the filesystem. */
export function forgetDownload(id: string): boolean {
  const item = items.get(id);
  if (!item) return true;
  if (item.status !== "removal-error" || handles.has(id) || removals.has(id)) return false;
  items.delete(id);
  rebuild();
  pump();
  return true;
}

export async function revealDownload(id: string): Promise<void> {
  const d = items.get(id);
  if (!d) return;
  try {
    await revealItemInDir(d.path);
  } catch {
    emitAppFeedback({ kind: "error", text: t("The folder could not be opened. Your download has not been changed. Try again from Downloads.") });
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDownloads(): DownloadItem[] {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

export function downloadSnapshot(): readonly DownloadItem[] { return snapshot; }

export function useActiveDownloadCount(): number {
  const all = useDownloads();
  return all.filter((d) => d.status === "downloading" || d.status === "queued").length;
}
