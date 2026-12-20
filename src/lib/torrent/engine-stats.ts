import { engineBaseFor, getStremioServerUrl, isLocalEngineUrl } from "@/lib/stremio-server";
import { engineFileFromUrl, torrentEngineStats } from "@/lib/torrent/local-engine";
import { noteSwarmPeers } from "@/lib/torrent/swarm-health";
import { noteP2pThroughput } from "@/lib/torrent/p2p-throughput";

export type EngineStats = {
  peers: number;
  unchoked: number;
  downloaded: number;
  downloadSpeed: number;
  streamProgress: number;
  streamLen: number | null;
  peerSearchRunning: boolean;
  /** Peers found so far (trackers, DHT, exchange); null from engines that do not say. */
  peersSeen: number | null;
  /** Peers whose connection failed right now (a gauge); null from engines that do not say. */
  peersDead: number | null;
  /** Peers queued or connecting right now; null from engines that do not say. */
  peersTrying: number | null;
  /** The whole torrent is downloaded. */
  finished: boolean;
  sawData: boolean;
};

export type StatsFetch =
  | { kind: "ok"; stats: EngineStats }
  | { kind: "empty" }
  | { kind: "down" };

const GENUINE_FAILURE_WINDOW_MS = 22_000;
const COLD_CONNECT_DEADLINE_MS = 45_000;
const ENGINE_DOWN_STRIKES = 4;

function num(o: Record<string, unknown>, ...keys: string[]): number {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return 0;
}

function bool(o: Record<string, unknown>, ...keys: string[]): boolean {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "boolean") return v;
  }
  return false;
}

/** A count the engine may not report at all: null when absent, 0 kept as 0. */
function countOrNull(o: Record<string, unknown>, key: string): number | null {
  const v = o[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function numOrNull(o: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  }
  return null;
}

export function parseEngineStats(raw: unknown, prev: EngineStats | null): EngineStats {
  const base: EngineStats = prev ?? {
    peers: 0,
    unchoked: 0,
    downloaded: 0,
    downloadSpeed: 0,
    streamProgress: 0,
    streamLen: null,
    peerSearchRunning: false,
    peersSeen: null,
    peersDead: null,
    peersTrying: null,
    finished: false,
    sawData: false,
  };
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const peers = num(o, "peers", "numPeers");
  const unchoked = num(o, "unchoked", "unchokedPeers");
  const downloaded = num(o, "downloaded");
  const downloadSpeed = num(o, "downloadSpeed", "speed");
  const streamProgress = num(o, "streamProgress", "progress");
  const anyNonZero =
    peers > 0 || unchoked > 0 || downloaded > 0 || downloadSpeed > 0 || streamProgress > 0;
  return {
    peers,
    unchoked,
    downloaded,
    downloadSpeed,
    streamProgress,
    streamLen: numOrNull(o, "streamLen", "length") ?? base.streamLen,
    peerSearchRunning: bool(o, "peerSearchRunning", "peer_search_running"),
    peersSeen: countOrNull(o, "peersSeen"),
    peersDead: countOrNull(o, "peersDead"),
    peersTrying: countOrNull(o, "peersTrying"),
    finished: bool(o, "finished"),
    sawData: base.sawData || anyNonZero,
  };
}

export async function fetchEngineStats(
  infoHash: string,
  fileIdx: number,
  prev: EngineStats | null,
  signal?: AbortSignal,
  url?: string,
): Promise<StatsFetch> {
  if (url && isLocalEngineUrl(url)) {
    try {
      // Restored sessions may only know the pack. The URL names the file mpv reads.
      const file = engineFileFromUrl(url);
      const idx = file?.infoHash === infoHash.toLowerCase() ? file.fileIdx : fileIdx;
      const raw = await torrentEngineStats(infoHash, idx < 0 ? null : idx);
      if (!raw) return { kind: "down" };
      const stats = parseEngineStats(
        idx >= 0 && raw.streamLen > 0
          ? { ...raw, downloaded: raw.streamProgress, finished: raw.streamProgress >= raw.streamLen }
          : raw,
        prev,
      );
      // No peers yet early in a stream proves nothing; a failure records the zero.
      if (stats.peers > 0) noteSwarmPeers(infoHash, stats.peers);
      noteP2pThroughput(stats.downloadSpeed);
      return { kind: "ok", stats };
    } catch {
      return { kind: "down" };
    }
  }
  try {
    const res = await fetch(
      `${url ? engineBaseFor(url) : getStremioServerUrl()}/${infoHash.toLowerCase()}/${fileIdx}/stats.json`,
      { signal },
    );
    if (!res.ok) return { kind: "down" };
    const body = (await res.json()) as unknown;
    if (!body || typeof body !== "object" || Object.keys(body as object).length === 0) {
      return { kind: "empty" };
    }
    return { kind: "ok", stats: parseEngineStats(body, prev) };
  } catch {
    return { kind: "down" };
  }
}

export { GENUINE_FAILURE_WINDOW_MS, COLD_CONNECT_DEADLINE_MS, ENGINE_DOWN_STRIKES };
