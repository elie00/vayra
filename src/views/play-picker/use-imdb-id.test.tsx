// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Addon } from "@/lib/addons";
import type { Meta } from "@/lib/cinemeta";
import type { PipelineResult } from "@/lib/streams/pipeline";
import type { PlayEpisode } from "@/lib/view";

const mocks = vi.hoisted(() => ({
  animeKitsuMeta: vi.fn(),
  externalToKitsu: vi.fn(),
  kitsuToImdb: vi.fn(),
  aniZipByMal: vi.fn(),
  aniZipByAnilist: vi.fn(),
  aniZipByAnidb: vi.fn(),
  tmdbImdbCached: vi.fn(),
  tmdbImdbId: vi.fn(),
  cinemetaImdbFallback: vi.fn(),
  runPipeline: vi.fn(),
}));

vi.mock("@/lib/providers/anime-kitsu-addon", () => ({
  animeKitsuMeta: mocks.animeKitsuMeta,
}));

vi.mock("@/lib/providers/anime-mapping", () => ({
  externalToKitsu: mocks.externalToKitsu,
  kitsuToImdb: mocks.kitsuToImdb,
}));

vi.mock("@/lib/providers/anizip", () => ({
  aniZipByMal: mocks.aniZipByMal,
  aniZipByAnilist: mocks.aniZipByAnilist,
  aniZipByAnidb: mocks.aniZipByAnidb,
}));

vi.mock("@/lib/providers/tmdb", () => ({
  tmdbImdbCached: mocks.tmdbImdbCached,
  tmdbImdbId: mocks.tmdbImdbId,
}));

vi.mock("./picker-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./picker-utils")>();
  return {
    ...actual,
    cinemetaImdbFallback: mocks.cinemetaImdbFallback,
  };
});

vi.mock("@/lib/streams/pipeline", () => ({
  runPipeline: mocks.runPipeline,
}));

import { useImdbId, type ResolvedImdb } from "./use-imdb-id";
import { usePipelineResult } from "./use-pipeline-result";
import { useStreamIds } from "./use-stream-ids";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function emptyPipelineResult(): PipelineResult {
  return {
    picker: { primary: null, byTier: {}, all: [] },
    rejected: [],
    raw: { addon: [], library: [] },
  };
}

describe("useImdbId, useStreamIds, and usePipelineResult lifecycle", () => {
  let cleanup: (() => Promise<void>) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mocks.animeKitsuMeta.mockResolvedValue(null);
    mocks.externalToKitsu.mockResolvedValue(null);
    mocks.kitsuToImdb.mockResolvedValue(null);
    mocks.aniZipByMal.mockResolvedValue(null);
    mocks.aniZipByAnilist.mockResolvedValue(null);
    mocks.aniZipByAnidb.mockResolvedValue(null);
    mocks.tmdbImdbCached.mockReturnValue(null);
    mocks.tmdbImdbId.mockResolvedValue(null);
    mocks.cinemetaImdbFallback.mockResolvedValue(null);
    mocks.runPipeline.mockResolvedValue(emptyPipelineResult());
  });

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
    vi.unstubAllGlobals();
  });

  it("keeps mal: meta unsettled until ARM/AniZip completes, uses 'myanimelist', and updates streamIds synchronously", async () => {
    const extDef = deferred<number | null>();
    mocks.externalToKitsu.mockReturnValueOnce(extDef.promise);

    const meta: Meta = { id: "mal:5114", type: "series", name: "Fullmetal Alchemist: Brotherhood" };
    const episode: PlayEpisode = { season: 1, episode: 1 };
    const snapshots: Array<{ resolved: ResolvedImdb; streamIds: string[] | null }> = [];

    function Harness() {
      const resolved = useImdbId(meta, undefined);
      const streamIds = useStreamIds(meta, episode, resolved.id, resolved.kitsuId);
      snapshots.push({ resolved, streamIds });
      return null;
    }

    const root = createRoot(document.createElement("div"));
    cleanup = async () => {
      await act(async () => root.unmount());
    };

    await act(async () => {
      root.render(<Harness />);
    });

    expect(snapshots[0]?.resolved.settled).toBe(false);
    expect(mocks.externalToKitsu).toHaveBeenCalledWith("myanimelist", 5114);

    await act(async () => {
      extDef.resolve(3936);
    });

    const latest = snapshots[snapshots.length - 1];
    expect(latest?.resolved).toEqual({
      id: null,
      verified: false,
      kitsuId: "kitsu:3936",
      settled: true,
    });
    expect(latest?.streamIds).toEqual(["kitsu:3936:1"]);
  });

  it("keeps uncached tmdb: meta unsettled until async lookup resolves", async () => {
    const tmdbDef = deferred<string | null>();
    mocks.tmdbImdbId.mockReturnValueOnce(tmdbDef.promise);

    const meta: Meta = { id: "tmdb:movie:550", type: "movie", name: "Fight Club" };
    const snapshots: ResolvedImdb[] = [];

    function Harness() {
      const resolved = useImdbId(meta, "tmdb-key");
      snapshots.push(resolved);
      return null;
    }

    const root = createRoot(document.createElement("div"));
    cleanup = async () => {
      await act(async () => root.unmount());
    };

    await act(async () => {
      root.render(<Harness />);
    });

    expect(snapshots[0]?.settled).toBe(false);
    expect(snapshots[0]?.id).toBeNull();

    await act(async () => {
      tmdbDef.resolve("tt0137523");
    });

    const latest = snapshots[snapshots.length - 1];
    expect(latest).toEqual({ id: "tt0137523", verified: true, settled: true });
  });

  it("resets pipelineDone to false on the render where streamIds updates", async () => {
    const meta: Meta = { id: "mal:5114", type: "series", name: "FMA" };
    const episode: PlayEpisode = { season: 1, episode: 1 };
    const addons: Addon[] = [];
    const debrids: never[] = [];
    const settings = {
      preferredLanguages: [],
      preferredAudioLangs: [],
      requirePreferredLanguage: false,
      bandwidthMbps: 0,
      streamSort: "quality",
      playerEngine: "mpv",
    } as never;

    const firstRun = deferred<PipelineResult>();
    const secondRun = deferred<PipelineResult>();
    mocks.runPipeline
      .mockReturnValueOnce(firstRun.promise)
      .mockReturnValueOnce(secondRun.promise);

    const observations: Array<{ streamIds: string[] | null; pipelineDone: boolean; loading: boolean }> = [];

    function Harness({ streamIds }: { streamIds: string[] | null }) {
      const { pipelineDone, loading } = usePipelineResult({
        meta,
        episode,
        imdbId: null,
        streamIds,
        addons,
        debrids,
        settings,
        strictMode: false,
        filterDisabled: false,
      });
      observations.push({ streamIds, pipelineDone, loading });
      return null;
    }

    const root = createRoot(document.createElement("div"));
    cleanup = async () => {
      await act(async () => root.unmount());
    };

    await act(async () => {
      root.render(<Harness streamIds={["mal:5114"]} />);
    });

    await act(async () => {
      firstRun.resolve(emptyPipelineResult());
    });
    expect(observations[observations.length - 1]?.pipelineDone).toBe(true);

    const countBeforeUpdate = observations.length;
    await act(async () => {
      root.render(<Harness streamIds={["kitsu:3936:1", "mal:5114"]} />);
    });

    // The very first render with the new streamIds must already see pipelineDone: false and loading: true.
    const firstRenderWithNewIds = observations[countBeforeUpdate];
    expect(firstRenderWithNewIds?.streamIds).toEqual(["kitsu:3936:1", "mal:5114"]);
    expect(firstRenderWithNewIds?.pipelineDone).toBe(false);
    expect(firstRenderWithNewIds?.loading).toBe(true);

    await act(async () => {
      secondRun.resolve(emptyPipelineResult());
    });
    expect(observations[observations.length - 1]?.pipelineDone).toBe(true);
    expect(observations[observations.length - 1]?.loading).toBe(false);
  });
});
