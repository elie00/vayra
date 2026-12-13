import type { ScoredStream } from "@/lib/streams/types";
import { anyStreamCached } from "./picker-utils";
import {
  extractReleaseMeta,
  extractTrackSummary,
  normalizeLanguageToIso,
  type ReleaseMeta,
} from "./stream-presentation";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const SIZE_BUCKET_BYTES = 50 * MIB;

export type StreamCluster = {
  primary: ScoredStream;
  backups: ScoredStream[];
};

export type SmartIntentKind = "cinema" | "fast" | "french" | "compact";

export type SmartIntentPick = {
  intent: SmartIntentKind;
  cluster: StreamCluster;
};

export type SpeedTier = "instant" | "fast" | "steady" | "slow" | "direct";

/** Maps cache state and peer count to a human-readable speed tier. */
export function deriveSpeedTier(meta: ReleaseMeta): SpeedTier {
  if (meta.isCached) return "instant";
  if (meta.seeders != null) {
    if (meta.seeders >= 50) return "fast";
    if (meta.seeders >= 10) return "steady";
    return "slow";
  }
  return "direct";
}

function compareStreamPreference(a: ScoredStream, b: ScoredStream): number {
  const ac = anyStreamCached(a) ? 1 : 0;
  const bc = anyStreamCached(b) ? 1 : 0;
  if (ac !== bc) return bc - ac;
  if (a.score !== b.score) return b.score - a.score;
  return (b.seeders ?? -1) - (a.seeders ?? -1);
}

function normalizedReleaseStem(stream: ScoredStream): string {
  const meta = extractReleaseMeta(stream);
  if (!meta.releaseName) return "";
  return meta.releaseName
    .replace(/\.(mkv|mp4|avi|mov|wmv|ts|m2ts)$/i, "")
    .toLowerCase()
    .replace(/[._\-\s]+/g, " ")
    .trim();
}

function sizeBucket(stream: ScoredStream): number {
  if (stream.size == null || stream.size <= 0) return 0;
  return Math.round(stream.size / SIZE_BUCKET_BYTES);
}

function releaseClusterKey(stream: ScoredStream): string | null {
  const stem = normalizedReleaseStem(stream);
  if (stem.length < 12) return null;
  const langs = extractTrackSummary(stream).audioCodes.slice().sort().join(",");
  return `${stem}|${stream.resolution || ""}|${sizeBucket(stream)}|${langs}`;
}

function mergeGroup(streams: ScoredStream[]): StreamCluster {
  const sorted = streams.slice().sort(compareStreamPreference);
  return { primary: sorted[0], backups: sorted.slice(1) };
}

/**
 * Collapses exact infoHash mirrors and near-identical cross-addon release clones
 * into a single cluster with ordered backup mirrors.
 */
export function collapseCloneClusters(streams: ScoredStream[]): StreamCluster[] {
  if (streams.length === 0) return [];

  // Phase 1: collapse exact torrent infoHash + fileIdx duplicates.
  const hashBuckets: ScoredStream[][] = [];
  const hashIndex = new Map<string, number>();
  for (const stream of streams) {
    const hash = stream.infoHash?.trim().toLowerCase();
    if (!hash) {
      hashBuckets.push([stream]);
      continue;
    }
    const key = `${hash}:${stream.fileIdx ?? ""}`;
    const idx = hashIndex.get(key);
    if (idx === undefined) {
      hashIndex.set(key, hashBuckets.length);
      hashBuckets.push([stream]);
    } else {
      hashBuckets[idx].push(stream);
    }
  }

  // Phase 2: merge clusters sharing an identical normalized release signature.
  const mergedBuckets: ScoredStream[][] = [];
  const releaseIndex = new Map<string, number>();
  for (const group of hashBuckets) {
    const bestOfGroup = group.slice().sort(compareStreamPreference)[0];
    const relKey = releaseClusterKey(bestOfGroup);
    if (!relKey) {
      mergedBuckets.push(group);
      continue;
    }
    const existing = releaseIndex.get(relKey);
    if (existing === undefined) {
      releaseIndex.set(relKey, mergedBuckets.length);
      mergedBuckets.push([...group]);
    } else {
      mergedBuckets[existing].push(...group);
    }
  }

  return mergedBuckets.map(mergeGroup);
}

function hasFrenchAudio(stream: ScoredStream): boolean {
  const tracks = extractTrackSummary(stream, ["fr"]);
  if (tracks.audioCodes.includes("FR")) return true;
  if (tracks.subtitleCodes.includes("FR") && !tracks.audioTag) return false;
  const raw = `${stream.name ?? ""} ${stream.title ?? ""} ${stream.description ?? ""}`;
  if (/\bvostfr\b|\bsubfrench\b/i.test(raw)) return false;
  return /\b(VFF|VFQ|TRUEFRENCH|VF2|VFI|VF)\b/i.test(raw);
}

function isFrenchPreferred(preferredLanguages: string[] = [], uiLanguage?: string): boolean {
  if (uiLanguage && normalizeLanguageToIso(uiLanguage) === "FR") return true;
  return preferredLanguages.some((lang) => normalizeLanguageToIso(lang) === "FR");
}

function fastCandidateScore(cluster: StreamCluster, cinemaPrimary: ScoredStream): number {
  const s = cluster.primary;
  const meta = extractReleaseMeta(s);
  let score = 0;

  if (meta.isCached) score += 2000;
  const seeders = meta.seeders ?? 0;
  if (seeders >= 100) score += 600;
  else if (seeders >= 50) score += 450;
  else if (seeders >= 20) score += 260;
  else if (seeders >= 10) score += 120;

  // Favor smooth everyday sizes rather than massive multi-dozen-GB remuxes.
  if (s.size != null && s.size > 0) {
    if (s.size <= 8 * GIB) score += 260;
    else if (s.size <= 15 * GIB) score += 160;
    else if (s.size > 25 * GIB) score -= 200;
  }

  // Distinct 1080p stream is the classic smooth fallback when Cinema is 4K.
  if (cinemaPrimary.resolution === "4K" && s.resolution === "1080p") {
    score += 180;
  } else if (s.resolution === "4K" && meta.isCached && (s.size ?? 0) <= 15 * GIB) {
    score += 120;
  }

  return score + s.score * 0.25;
}

/**
 * Selects up to 3 complementary viewing intents from collapsed clusters:
 * 1. Cinema (best overall quality/match)
 * 2. Smooth & fast (best cached / high-speed reliable playback)
 * 3. French audio (when French is preferred and missing from Cinema) OR Compact
 */
export function pickSmartIntents(
  clusters: StreamCluster[],
  options: {
    preferredLanguages?: string[];
    uiLanguage?: string;
    failedStreams?: ReadonlyMap<ScoredStream, string | null>;
  } = {},
): SmartIntentPick[] {
  if (clusters.length === 0) return [];
  const failed = options.failedStreams;
  const healthy = failed ? clusters.filter((c) => !failed.has(c.primary)) : clusters;
  const pool = healthy.length > 0 ? healthy : clusters;

  const picked = new Set<StreamCluster>();
  const picks: SmartIntentPick[] = [];

  // 1. Cinema (top overall recommendation)
  const cinema = pool[0];
  picked.add(cinema);
  picks.push({ intent: "cinema", cluster: cinema });

  if (pool.length === 1) return picks;

  // 2. Smooth & fast
  const fastCandidates = pool
    .filter((c) => !picked.has(c))
    .slice()
    .sort((a, b) => fastCandidateScore(b, cinema.primary) - fastCandidateScore(a, cinema.primary));
  if (fastCandidates.length > 0) {
    const fast = fastCandidates[0];
    picked.add(fast);
    picks.push({ intent: "fast", cluster: fast });
  }

  // 3. French audio (if French wanted and Cinema lacks it) or Compact
  const wantFrench = isFrenchPreferred(options.preferredLanguages, options.uiLanguage);
  if (wantFrench && !hasFrenchAudio(cinema.primary)) {
    const frenchPick = pool.find((c) => !picked.has(c) && hasFrenchAudio(c.primary));
    if (frenchPick) {
      picked.add(frenchPick);
      picks.push({ intent: "french", cluster: frenchPick });
      return picks;
    }
  }

  const cinemaSize = cinema.primary.size;
  const compactCandidates = pool
    .filter((c) => {
      if (picked.has(c)) return false;
      const sz = c.primary.size;
      if (sz == null || sz < 200 * MIB) return false;
      if (cinemaSize != null && cinemaSize > 0) {
        return sz <= cinemaSize * 0.65;
      }
      return c.primary.resolution !== "4K";
    })
    .slice()
    .sort((a, b) => {
      const aCached = anyStreamCached(a.primary) ? 1 : 0;
      const bCached = anyStreamCached(b.primary) ? 1 : 0;
      if (aCached !== bCached) return bCached - aCached;
      const aHealthy = (a.primary.seeders ?? 0) >= 10 ? 1 : 0;
      const bHealthy = (b.primary.seeders ?? 0) >= 10 ? 1 : 0;
      if (aHealthy !== bHealthy) return bHealthy - aHealthy;
      return (a.primary.size ?? Infinity) - (b.primary.size ?? Infinity);
    });

  if (compactCandidates.length > 0) {
    const compact = compactCandidates[0];
    picked.add(compact);
    picks.push({ intent: "compact", cluster: compact });
  }

  return picks;
}
