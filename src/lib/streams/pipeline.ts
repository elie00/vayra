import type { Addon } from "@/lib/addons";
import { dlog } from "@/lib/debug";
import type { DebridResult, DebridStore } from "@/lib/debrid/types";
import { fetchAddonStreams, type AddonFetchProgress, type StreamRequest } from "./addons";
import { enhanceAnimeStreams } from "./anitomy";
import { fetchLibrarySnapshot, type LibraryQuery, type LibrarySnapshot } from "./library";
import { parseStream } from "./parser";
import { applyTrust, type Rejection, type TrustOptions } from "./trust";
import { computeCorpusStats, rankAndPick, scoreStream, type ScoreOptions } from "./scoring";
import type { ParsedStream, RankedPicker, Stream } from "./types";

const PREFER_AAC = typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window);

type VayraCore = typeof import("../../../vayra-core/pkg/vayra_core.js");
let corePromise: Promise<VayraCore> | undefined;
function getCore(): Promise<VayraCore> {
  corePromise ??= import("../../../vayra-core/pkg/vayra_core.js").then(async (m) => {
    await m.default();
    return m;
  });
  return corePromise;
}

export function warmStreamCore(): void {
  const isTauri =
    typeof window !== "undefined" && ("__TAURI__" in window || "__TAURI_INTERNALS__" in window);
  if (!isTauri) void getCore().catch(() => { /* best-effort WASM prewarm */ });
}

const GIB = 1024 ** 3;
const RESCUABLE_REASON_RX = /^(fresh-cinema-fake|new-release-stub)/;

// Per-debrid cap for cache/library lookups so one slow/hung debrid can't stall
// the whole batch. Resolves to a rejected sentinel so marking is simply skipped.
const DEBRID_LOOKUP_TIMEOUT_MS = 8000;

function withDebridTimeout<T>(call: Promise<DebridResult<T>>): Promise<DebridResult<T>> {
  let timer: ReturnType<typeof setTimeout>;
  const guard = new Promise<DebridResult<T>>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, code: "timeout", status: 0 }),
      DEBRID_LOOKUP_TIMEOUT_MS,
    );
  });
  return Promise.race([call.catch(() => guard), guard]).finally(() => clearTimeout(timer));
}

function rescueCorroboratedLeaks(rejected: Rejection[], trust: TrustOptions): Set<ParsedStream> {
  const rd = trust.releaseDate ? new Date(trust.releaseDate) : null;
  if (!rd || Number.isNaN(rd.getTime())) return new Set();
  const days = (Date.now() - rd.getTime()) / 86_400_000;
  if (!(days > -90 && days < 60)) return new Set();
  const minSize = (res: string) => (res === "4K" ? 2.5 * GIB : GIB);
  const candidates = rejected.filter(
    (r) =>
      RESCUABLE_REASON_RX.test(r.reason) &&
      (r.stream.resolution === "1080p" || r.stream.resolution === "4K") &&
      r.stream.size != null &&
      r.stream.size >= minSize(r.stream.resolution),
  );
  const clusters = new Map<string, ParsedStream[]>();
  for (const r of candidates) {
    const bucket = Math.round((r.stream.size! / GIB) * 4) / 4;
    const key = `${r.stream.resolution}|${bucket}`;
    const arr = clusters.get(key);
    if (arr) arr.push(r.stream);
    else clusters.set(key, [r.stream]);
  }
  const rescued = new Set<ParsedStream>();
  for (const streams of clusters.values()) {
    const groups = new Set(streams.map((s) => s.releaseGroupNormalized).filter(Boolean));
    if (streams.length >= 3 || groups.size >= 2) {
      for (const s of streams) rescued.add(s);
    }
  }
  return rescued;
}

function finalizeWithRescue(
  picker: RankedPicker,
  rejected: Rejection[],
  trust: TrustOptions,
  score: ScoreOptions,
): { picker: RankedPicker; rejected: Rejection[] } {
  const rescued = rescueCorroboratedLeaks(rejected, trust);
  if (rescued.size === 0) return { picker, rejected };
  const keep: ParsedStream[] = [...picker.all, ...rescued];
  const corpus = computeCorpusStats(keep, score);
  const scored = keep.map((s) => scoreStream(s, score, corpus));
  const newPicker = rankAndPick(scored, score.activeDebrids, PREFER_AAC, score.respectAddonOrder === true);
  dlog(`[pipeline] early-leak rescue: restored ${rescued.size} corroborated high-res stream(s)`);
  return { picker: newPicker, rejected: rejected.filter((r) => !rescued.has(r.stream)) };
}

export type PipelineInput = {
  request: StreamRequest;
  query: LibraryQuery;
  addons: Addon[];
  debrids: DebridStore[];
  trust?: TrustOptions;
  score: ScoreOptions;
  isAnime?: boolean;
  presetStreams?: Stream[];
};

export type PipelineResult = {
  picker: RankedPicker;
  rejected: Rejection[];
  raw: { addon: Stream[]; library: Stream[] };
};

export type PipelineProgress = AddonFetchProgress;

export async function runPipeline(
  input: PipelineInput,
  signal: AbortSignal,
  onProgress?: (partial: PipelineResult, progress?: PipelineProgress) => void,
): Promise<PipelineResult> {
  let library: Stream[] = [];
  let librarySnapshot: LibrarySnapshot = { streams: [], hashesBySlug: new Map() };
  let lastPartialAt = 0;
  let lastPartialCount = 0;
  let latestProgress: PipelineProgress | undefined;

  // Overlap WASM compilation with network I/O on non-Tauri targets.
  warmStreamCore();

  // Start debrid library lookups in parallel with addon stream queries instead
  // of blocking every addon behind debrid API latency.
  const libraryPromise: Promise<LibrarySnapshot> = fetchLibrarySnapshot(
    input.debrids,
    input.query,
    signal,
  )
    .then((snap) => {
      librarySnapshot = snap;
      library = snap.streams;
      if (snap.streams.length > 0 && lastPartialCount === 0 && onProgress && !signal.aborted) {
        lastPartialAt = performance.now();
        try {
          onProgress(buildPartial([]), latestProgress);
        } catch {
          /* swallow */
        }
      }
      return snap;
    })
    .catch(() => librarySnapshot);

  const buildPartial = (addonStreams: Stream[]): PipelineResult => {
    const merged = mergeAndDedupe(library, addonStreams);
    const parsed = merged.map(parseStream);
    const { keep, rejected } = applyTrust(parsed, input.trust ?? {});
    const corpus = computeCorpusStats(keep, input.score);
    const scored = keep.map((s) => scoreStream(s, input.score, corpus));
    const picker = rankAndPick(scored, input.score.activeDebrids, PREFER_AAC, input.score.respectAddonOrder === true);
    const fin = finalizeWithRescue(picker, rejected, input.trust ?? {}, input.score);
    return { picker: fin.picker, rejected: fin.rejected, raw: { addon: addonStreams, library } };
  };

  const emitPartial = (addonStreams: Stream[], progress?: PipelineProgress) => {
    if (progress) latestProgress = progress;
    if (!onProgress || signal.aborted) return;
    const now = performance.now();
    const delta = addonStreams.length - lastPartialCount;
    const throttled = now - lastPartialAt < 250 || (lastPartialCount > 0 && delta < 5);
    if (throttled && !progress) return;
    if (throttled) return;
    lastPartialAt = now;
    lastPartialCount = addonStreams.length;
    try {
      onProgress(buildPartial(addonStreams), latestProgress);
    } catch {
      /* swallow */
    }
  };

  // Full finalize (parse → trust → debrid cache-check → core rank). Run once when
  // the fast phase settles (resolves the returned promise, flipping pipelineDone),
  // then again in the background if slow addons contribute more streams.
  const finalize = async (addonStreams: Stream[]): Promise<PipelineResult> => {
    const snap = await libraryPromise;
    librarySnapshot = snap;
    library = snap.streams;
    const merged = mergeAndDedupe(library, addonStreams);
    const parsed = merged.map(parseStream);

    if (input.isAnime) {
      await enhanceAnimeStreams(parsed);
    }

    const hashes = [
      ...new Set(
        parsed
          .map((p) => p.infoHash)
          .filter((h): h is string => Boolean(h))
          .map((h) => h.toLowerCase()),
      ),
    ];
    if (hashes.length > 0 && input.debrids.length > 0 && !signal.aborted) {
      dlog(`[pipeline] ${parsed.length} parsed streams · ${hashes.length} unique hashes · debrids: ${input.debrids.map((d) => d.name).join(", ")}`);
      // Cross-check library hashes already fetched in parallel (zero extra HTTP calls),
      // and run per-debrid cacheCheck concurrently.
      for (const d of input.debrids) {
        const libHashes = librarySnapshot.hashesBySlug.get(d.slug);
        if (!libHashes || libHashes.size === 0) continue;
        let hits = 0;
        for (const p of parsed) {
          if (!p.infoHash) continue;
          if (libHashes.has(p.infoHash.toLowerCase())) {
            if (!p.cached[d.slug]) hits++;
            p.cached[d.slug] = true;
            p.inLibrary[d.slug] = true;
          }
        }
        if (hits > 0) {
          dlog(`[pipeline] listLibrary cross-check on ${d.name}: ${hits} streams flagged cached`);
        }
      }
      await Promise.all(
        input.debrids.map((d) => {
          const slug = d.slug;
          return withDebridTimeout(d.cacheCheck(hashes, signal)).then((r) => {
            if (!r.ok) return;
            let hits = 0;
            for (const p of parsed) {
              if (!p.infoHash) continue;
              if (r.data[p.infoHash.toLowerCase()]) {
                p.cached[slug] = true;
                hits++;
              }
            }
            dlog(`[pipeline] cacheCheck on ${d.name}: ${hits} streams flagged cached`);
          });
        }),
      );

      const totalCached = parsed.filter((p) => Object.values(p.cached).some(Boolean)).length;
      dlog(`[pipeline] final: ${totalCached}/${parsed.length} streams marked cached`);
    }

    const core = await runCorePipeline(parsed, input.trust ?? {}, input.score);
    if (core) {
      if (core.rejected.length > 0) {
        const byReason = new Map<string, number>();
        for (const r of core.rejected) {
          const k = r.reason.split(":")[0];
          byReason.set(k, (byReason.get(k) ?? 0) + 1);
        }
        const summary = [...byReason.entries()].map(([k, n]) => `${k}=${n}`).join(", ");
        dlog(`[pipeline] (core) trust kept ${core.picker.all.length}/${parsed.length} · rejected: ${summary}`);
      }
      const fin = finalizeWithRescue(core.picker, core.rejected, input.trust ?? {}, input.score);
      return { picker: fin.picker, rejected: fin.rejected, raw: { addon: addonStreams, library } };
    }
    const { keep, rejected } = applyTrust(parsed, input.trust ?? {});
    if (rejected.length > 0) {
      const byReason = new Map<string, number>();
      for (const r of rejected) {
        const k = r.reason.split(":")[0];
        byReason.set(k, (byReason.get(k) ?? 0) + 1);
      }
      const summary = [...byReason.entries()].map(([k, n]) => `${k}=${n}`).join(", ");
      dlog(`[pipeline] trust kept ${keep.length}/${parsed.length} · rejected: ${summary}`);
      for (const r of rejected.slice(0, 6)) {
        dlog(`[pipeline]   reject ${r.reason} :: ${r.stream.parsedTitle ?? r.stream.title ?? r.stream.name ?? "?"}`);
      }
    }
    const corpus = computeCorpusStats(keep, input.score);
    const scored = keep.map((s) => scoreStream(s, input.score, corpus));
    const picker = rankAndPick(scored, input.score.activeDebrids, PREFER_AAC, input.score.respectAddonOrder === true);
    const fin = finalizeWithRescue(picker, rejected, input.trust ?? {}, input.score);
    return { picker: fin.picker, rejected: fin.rejected, raw: { addon: addonStreams, library } };
  };

  const presets = input.presetStreams ?? [];

  // Presets bypass the fast/slow split entirely.
  if (presets.length > 0) {
    return finalize(presets);
  }

  // Fire slow-addon re-finalizes onto a background queue so the returned promise
  // (and pipelineDone) resolves on the fast phase, not the slowest addon.
  let backgroundChain: Promise<void> = Promise.resolve();
  const runBackgroundFinalize = (addonStreams: Stream[]) => {
    if (!onProgress || signal.aborted) return;
    backgroundChain = backgroundChain.then(async () => {
      if (signal.aborted) return;
      try {
        const full = await finalize(addonStreams);
        if (!signal.aborted) onProgress(full, latestProgress);
      } catch {
        /* swallow */
      }
    });
  };

  // Resolve the returned result on the fast phase; keep collecting slow addons.
  let fastResolved = false;
  let fastResult: PipelineResult | null = null;
  const fastResultPromise = new Promise<PipelineResult>((resolve, reject) => {
    fetchAddonStreams(
      input.addons,
      input.request,
      signal,
      (streams, progress) => emitPartial(streams, progress),
      (fastStreams) => {
        finalize(fastStreams)
          .then((r) => {
            fastResolved = true;
            fastResult = r;
            resolve(r);
          })
          .catch(reject);
      },
    )
      .then((allStreams) => {
        // No slow addons ran (onFastDone never fired): finalize the full set now.
        if (!fastResolved) {
          finalize(allStreams).then(resolve, reject);
          return;
        }
        // Slow addons contributed: re-finalize in the background with the full set,
        // but only if it actually added streams beyond the fast phase.
        if (fastResult && allStreams.length > fastResult.raw.addon.length) {
          runBackgroundFinalize(allStreams);
        }
      })
      .catch((e) => {
        if (!fastResolved) reject(e);
      });
  });

  return fastResultPromise;
}

async function runCorePipeline(
  parsed: ReturnType<typeof parseStream>[],
  trustOpts: TrustOptions,
  scoreOpts: ScoreOptions,
): Promise<{ picker: RankedPicker; rejected: Rejection[] } | null> {
  const isTauri = typeof window !== "undefined" && ("__TAURI__" in window || "__TAURI_INTERNALS__" in window);
  try {
    if (isTauri) {
      const { invoke } = await import("@tauri-apps/api/core");
      return (await invoke("streams_run_pipeline", {
        streams: parsed,
        trustOpts,
        scoreOpts,
      })) as { picker: RankedPicker; rejected: Rejection[] };
    }

    const core = await getCore();
    return core.runPipelineParsed(parsed, trustOpts, scoreOpts);
  } catch (e) {
    dlog(`[pipeline] ${isTauri ? "native" : "WASM"} core failed, falling back to TypeScript: ${e}`);
    return null;
  }
}

function mergeAndDedupe(library: Stream[], addons: Stream[]): Stream[] {
  const seen = new Map<string, Stream>();
  const addContributor = (target: Stream, id: string, name: string) => {
    const list = target.contributors ?? [{ id: target.addonId, name: target.addonName }];
    if (!list.some((c) => c.id === id)) list.push({ id, name });
    target.contributors = list;
  };
  for (const s of library) {
    seen.set(streamKey(s), { ...s, contributors: [{ id: s.addonId, name: s.addonName }] });
  }
  for (const s of addons) {
    const key = streamKey(s);
    const prior = seen.get(key);
    if (!prior) {
      seen.set(key, { ...s, contributors: [{ id: s.addonId, name: s.addonName }] });
      continue;
    }
    addContributor(prior, s.addonId, s.addonName);
    if (s.sources && s.sources.length > 0) {
      const merged = new Set([...(prior.sources ?? []), ...s.sources]);
      prior.sources = [...merged];
    }
    if (!prior.url && s.url) prior.url = s.url;
  }
  return [...seen.values()];
}

function streamKey(s: Stream): string {
  if (s.infoHash) return `hash:${s.infoHash.toLowerCase()}:${s.fileIdx ?? ""}`;
  if (s.url) return `url:${s.url}`;
  return `n:${s.name ?? ""}:${s.title ?? ""}`;
}
