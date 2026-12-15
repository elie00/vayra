import type { Addon } from "@/lib/addons";
import { dlog } from "@/lib/debug";
import { withRequestTimeout } from "@/lib/request-outcome";
import type { DebridStore } from "@/lib/debrid/types";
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
  /** False until all addon responses have been ranked and checked. */
  complete?: boolean;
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
  const ensureActive = () => {
    if (signal.aborted) throw new DOMException("Search cancelled", "AbortError");
  };
  ensureActive();
  let library: Stream[] = [];
  let libraryHashes: LibrarySnapshot["hashesBySlug"] = new Map();
  const hits = new Map<DebridStore, Set<string>>();
  const markAvailable = (parsed: ParsedStream[]) => {
    if (!input.debrids.length) return;
    for (const stream of parsed) {
      const hash = stream.infoHash?.toLowerCase();
      if (!hash) continue;
      for (const store of input.debrids) {
        if (libraryHashes.get(store.slug)?.has(hash)) {
          stream.inLibrary[store.slug] = true;
          stream.cached[store.slug] = true;
        } else if (hits.get(store)?.has(hash)) {
          stream.cached[store.slug] = true;
        }
      }
    }
  };
  let latestProgress: PipelineProgress | undefined;
  let latestStreams: Stream[] = [];
  let lastPartialAt = -Infinity;
  let lastPartialCount = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelPartial = () => {
    clearTimeout(timer);
    timer = undefined;
    signal.removeEventListener("abort", cancelPartial);
  };

  // Reuse filename parsing during this search only. Never share mutable ranking
  // flags with the displayed list or between library and addon entries.
  const parsedBySource = new WeakMap<Stream, ParsedStream>();
  const parse = (s: Stream): ParsedStream => {
    let parsed = parsedBySource.get(s);
    if (!parsed) {
      parsed = parseStream(s);
      parsedBySource.set(s, parsed);
    }
    return { ...parsed, cached: { ...parsed.cached }, inLibrary: {}, sources: s.sources };
  };

  warmStreamCore();
  const buildPartial = (addonStreams: Stream[]): PipelineResult => {
    const parsed = mergeAndParse(library, addonStreams, parse);
    if (input.isAnime) enhanceAnimeStreams(parsed);
    markAvailable(parsed);
    const { keep, rejected } = applyTrust(parsed, input.trust ?? {});
    const corpus = computeCorpusStats(keep, input.score);
    const scored = keep.map((s) => scoreStream(s, input.score, corpus));
    const picker = rankAndPick(scored, input.score.activeDebrids, PREFER_AAC, input.score.respectAddonOrder === true);
    const fin = finalizeWithRescue(picker, rejected, input.trust ?? {}, input.score);
    return { complete: false, picker: fin.picker, rejected: fin.rejected, raw: { addon: addonStreams, library } };
  };

  const flushPartial = () => {
    cancelPartial();
    if (!onProgress || signal.aborted) return;
    lastPartialAt = performance.now();
    lastPartialCount = latestStreams.length + library.length;
    try {
      onProgress(buildPartial(latestStreams), latestProgress);
    } catch {
      // A preview failure must not discard the final native ranking.
    }
  };

  const emitPartial = (streams: Stream[], progress?: PipelineProgress) => {
    latestStreams = streams;
    if (progress) latestProgress = progress;
    if (!onProgress || signal.aborted || timer !== undefined) return;
    if (streams.length + library.length <= lastPartialCount) return;
    const remaining = 250 - (performance.now() - lastPartialAt);
    if (remaining <= 0) flushPartial();
    else {
      timer = setTimeout(flushPartial, remaining);
      signal.addEventListener("abort", cancelPartial, { once: true });
    }
  };

  const libraryPromise = fetchLibrarySnapshot(
    input.debrids, input.query, signal,
  ).then((snapshot) => {
    library = snapshot.streams;
    libraryHashes = snapshot.hashesBySlug;
    if (library.length) emitPartial(latestStreams);
  }).catch(() => {
    // Unavailable libraries do not block independently playable streams.
  });

  // Availability depends only on hashes. Start it while the library is still
  // loading, then check only new hashes from the library or slower addons.
  const checked = new Set<string>();
  const checks: Promise<void>[] = [];
  const checkNewHashes = (streams: Stream[]) => {
    if (!input.debrids.length || signal.aborted) return;
    const hashes: string[] = [];
    for (const stream of streams) {
      const hash = stream.infoHash?.toLowerCase();
      if (!hash || checked.has(hash)) continue;
      checked.add(hash);
      hashes.push(hash);
    }
    if (!hashes.length) return;
    for (const store of input.debrids) {
      checks.push((async () => {
        try {
          const result = await withRequestTimeout(
            store.cacheCheck(hashes, signal), DEBRID_LOOKUP_TIMEOUT_MS, signal,
          );
          if (!result.ok || signal.aborted) return;
          const cached = hits.get(store) ?? new Set<string>();
          for (const hash of hashes) if (result.data[hash]) cached.add(hash);
          hits.set(store, cached);
        } catch {
          // A failed availability check leaves the existing cache markers intact.
        }
      })());
    }
  };

  const finalize = async (addonStreams: Stream[]): Promise<PipelineResult> => {
    ensureActive();
    checkNewHashes(library.length ? [...addonStreams, ...library] : addonStreams);
    await libraryPromise;
    ensureActive();
    checkNewHashes(library);
    const parsed = mergeAndParse(library, addonStreams, parse);
    if (input.isAnime) enhanceAnimeStreams(parsed);
    await Promise.all(checks);
    ensureActive();
    markAvailable(parsed);

    const core = await runCorePipeline(parsed, input.trust ?? {}, input.score);
    ensureActive();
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
    emitPartial(presets);
    return finalize(presets).finally(cancelPartial);
  }

  // A slow addon can finish before the shared library lookup does.
  // Return the complete snapshot in that case, otherwise update via progress.
  return new Promise<PipelineResult>((resolve, reject) => {
    let fastStarted = false;
    let earlyResult: PipelineResult | undefined;
    let collected: Stream[] | undefined;
    const publish = async (streams: Stream[], early: PipelineResult) => {
      const result = streams.length > early.raw.addon.length ? await finalize(streams) : early;
      ensureActive();
      cancelPartial();
      onProgress?.({ ...result, complete: true }, latestProgress);
      resolve(result);
    };
    fetchAddonStreams(input.addons, input.request, signal, emitPartial, (fastStreams) => {
      if (!fastStreams.length) return;
      fastStarted = true;
      finalize(fastStreams).then((early) => {
        ensureActive();
        earlyResult = early;
        if (collected) return publish(collected, early);
        // Keep waiting if all fast sources failed the trust filter.
        if (!early.picker.all.length) return;
        lastPartialCount = Math.max(lastPartialCount, early.raw.addon.length + library.length);
        cancelPartial();
        resolve({ ...early, complete: false });
      }).catch(reject);
    }).then(async (all) => {
      collected = all;
      if (!fastStarted) resolve(await finalize(all));
      else if (earlyResult) await publish(all, earlyResult);
      else checkNewHashes(all);
    }).catch(reject);
  }).finally(cancelPartial);
}

async function runCorePipeline(
  parsed: ReturnType<typeof parseStream>[],
  trustOpts: TrustOptions,
  scoreOpts: ScoreOptions,
): Promise<{ picker: RankedPicker; rejected: Rejection[] } | null> {
  // Compact audio tags (e.g. DDP5.1) can produce a fractional channel layout.
  // Rust and WASM require u16 counts. Use the existing TS path directly for
  // these batches: rounding or converting the layout would change auto-play.
  if (parsed.some(({ audio }) => !Number.isInteger(audio.channels))) return null;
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

function mergeAndParse(library: Stream[], addons: Stream[], parse: (s: Stream) => ParsedStream): ParsedStream[] {
  const seen = new Map<string, ParsedStream>();
  const addContributor = (target: Stream, id: string, name: string) => {
    const list = target.contributors ?? [{ id: target.addonId, name: target.addonName }];
    if (!list.some((c) => c.id === id)) list.push({ id, name });
    target.contributors = list;
  };
  for (const s of library) {
    seen.set(streamKey(s), { ...parse(s), contributors: [{ id: s.addonId, name: s.addonName }] });
  }
  for (const s of addons) {
    const key = streamKey(s);
    const prior = seen.get(key);
    if (!prior) {
      seen.set(key, { ...parse(s), contributors: [{ id: s.addonId, name: s.addonName }] });
      continue;
    }
    addContributor(prior, s.addonId, s.addonName);
    if (s.sources && s.sources.length > 0) {
      const merged = new Set([...(prior.sources ?? []), ...s.sources]);
      prior.sources = [...merged];
    }
    if (!prior.url && s.url) {
      // URLs can carry cache hints. Reparse when a duplicate supplies one.
      seen.set(key, parseStream({ ...prior, url: s.url }));
    }
  }
  return [...seen.values()];
}

function streamKey(s: Stream): string {
  if (s.infoHash) return `hash:${s.infoHash.toLowerCase()}:${s.fileIdx ?? ""}`;
  if (s.url) return `url:${s.url}`;
  return `n:${s.name ?? ""}:${s.title ?? ""}`;
}
