// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTINUITY_THRESHOLDS,
  evaluateContinuity,
  isCompletedPlayback,
  isStartedPlayback,
  resolveDetailMovieResumeMs,
  resolveDetailSeriesTarget,
} from "./index";
import { getEpisodeProgress, resumeDefaultSeason } from "@/lib/episode-progress";
import { markMetaWatched, unmarkMetaWatched } from "@/lib/mark-watched";
import {
  manualWatchedState,
  manualWatchedVersion,
  setManualWatched,
  subscribeManualWatched,
} from "@/lib/manual-watched";
import { localCwEntry, saveLocalCw } from "@/lib/local-cw";
import { lumaStore } from "@/lib/luma";
import { readResumeEntry, saveResumeMs } from "@/lib/resume";
import { isCwMember, type LibraryItem } from "@/lib/stremio";
import { resolveResume, publishResumeStates } from "@/lib/hover-preview/resume-index";
import { emptySnapshot, type PlayerBridge } from "@/lib/player/bridge";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import { useEpisodeProgressMap } from "@/views/detail/series-episodes/use-episode-progress-map";
import { useAnimeProgressMap } from "@/views/detail/anime-episodes/use-anime-progress-map";
import { clearResurfaceCache } from "@/lib/cw-resurface";
import { clearCwAdvanceCache, useCwAdvance } from "@/views/home/hooks/use-cw-advance";
import { useBridgeLoad } from "@/views/player/hooks/use-bridge-load";
import { usePlayerExit } from "@/views/player/hooks/use-player-exit";
import { useResumeAutosave } from "@/views/player/hooks/use-resume-autosave";
import { useStremioSync } from "@/views/player/hooks/use-stremio-sync";
import type { PlayerSrc } from "@/lib/view";

const mocks = vi.hoisted(() => ({
  libraryPut: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  libraryGetOne: vi.fn<(...args: unknown[]) => Promise<LibraryItem | null>>(async () => null),
  fetchEpisodeList: vi.fn(async () => [
    { season: 1, episode: 1, airDate: "2024-01-01" },
    { season: 1, episode: 2, airDate: "2024-01-08" },
  ]),
}));

vi.mock("@/lib/stremio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stremio")>();
  return {
    ...actual,
    libraryPut: (...args: unknown[]) => mocks.libraryPut(...args),
    libraryGetOne: (...args: unknown[]) => mocks.libraryGetOne(...args),
  };
});

vi.mock("@/lib/series-episodes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/series-episodes")>();
  return {
    ...actual,
    fetchEpisodeList: () => mocks.fetchEpisodeList(),
  };
});

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      resumePrompt: false,
      resumePlayback: true,
      anilistAutoSync: false,
      malAutoSync: false,
      showEpisodeNumbers: true,
      hideEpisodeThumbnails: false,
      hideEpisodeTitles: false,
      hideEpisodeDescriptions: false,
      spoilerShield: false,
    },
  }),
}));

vi.mock("@/lib/profiles", () => ({
  useProfiles: () => ({ activeProfile: { id: "primary" } }),
}));

vi.mock("@/lib/download/downloads-store", () => ({
  useDownloads: () => [],
  downloadSnapshot: () => [],
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCwAdvanceCache();
  clearResurfaceCache();
  setPlaybackClock(0, 0);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setPlaybackClock(0, 0);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("Continuity 4-state model & thresholds", () => {
  it("evaluates started, inProgress, watched (85%) preserving resumeMs, and completed (90% / 30s / ended)", () => {
    const dur = 1_000_000;
    // Below started (< 10s or < 150s duration)
    expect(isStartedPlayback(9_999, dur)).toBe(false);
    expect(isStartedPlayback(20_000, 149_999)).toBe(false);
    expect(evaluateContinuity({ positionMs: 9_000, durationMs: dur })).toMatchObject({
      started: false,
      inProgress: false,
      watched: false,
      completed: false,
      resumeMs: 9_000,
    });

    // 71% & 84%: started + inProgress, not watched, not completed
    expect(evaluateContinuity({ positionMs: 710_000, durationMs: dur })).toMatchObject({
      started: true,
      inProgress: true,
      watched: false,
      completed: false,
      resumeMs: 710_000,
    });
    expect(evaluateContinuity({ positionMs: 840_000, durationMs: dur })).toMatchObject({
      started: true,
      inProgress: true,
      watched: false,
      completed: false,
      resumeMs: 840_000,
    });

    // 85% / 86%: watched is true AND resumeMs is preserved AND inProgress is true
    expect(evaluateContinuity({ positionMs: 860_000, durationMs: dur })).toMatchObject({
      started: true,
      inProgress: true,
      watched: true,
      completed: false,
      resumeMs: 860_000,
    });

    // 90%: completed is true and resumeMs is 0
    expect(evaluateContinuity({ positionMs: 900_000, durationMs: dur })).toMatchObject({
      started: true,
      inProgress: false,
      watched: true,
      completed: true,
      resumeMs: 0,
    });

    // Remaining <= 30s on >= 150s duration: completed is true even if ratio < 0.90
    expect(isCompletedPlayback(150_000, 180_000)).toBe(true);
    expect(evaluateContinuity({ positionMs: 150_000, durationMs: 180_000 })).toMatchObject({
      completed: true,
      watched: true,
      inProgress: false,
      resumeMs: 0,
    });

    // Natural ended
    expect(evaluateContinuity({ positionMs: 50_000, durationMs: dur, ended: true })).toMatchObject({
      completed: true,
      watched: true,
      inProgress: false,
      resumeMs: 0,
    });

    // Manual override
    expect(
      evaluateContinuity({ positionMs: 0, durationMs: dur, manualOverride: "watched" }).watched,
    ).toBe(true);
    expect(
      evaluateContinuity({
        positionMs: 860_000,
        durationMs: dur,
        manualOverride: "unwatched",
        trackerConfirmed: true,
      }).watched,
    ).toBe(false);
  });

  it.each([
    { pct: 71, expectCompleted: false, expectSoftWatched: false },
    { pct: 84, expectCompleted: false, expectSoftWatched: false },
    { pct: 86, expectCompleted: false, expectSoftWatched: true },
    { pct: 90, expectCompleted: true, expectSoftWatched: true },
    { pct: 95, expectCompleted: true, expectSoftWatched: true },
  ])(
    "maintains cross-screen parity across Home CW, Episode Grid, Hover Preview, Stremio Sync, and Click Play at $pct%",
    async ({ pct, expectCompleted, expectSoftWatched }) => {
      const durMs = 2_400_000; // 40 min
      const posMs = Math.round((pct / 100) * durMs);
      const startSecExpected = expectCompleted ? 0 : posMs / 1000;
      const metaId = `tt900${pct}`;
      saveResumeMs(metaId, posMs, 1, 1, durMs);

      // 1. Episode Grid (getEpisodeProgress)
      const epProg = getEpisodeProgress(metaId, 1, 1, 40, null, new Set());
      expect(epProg.softWatched).toBe(expectSoftWatched);
      expect(epProg.completed).toBe(expectCompleted);
      expect(epProg.watched).toBe(expectCompleted);

      // 2. Detail (Fiche) series & movie resume decisions
      const detailTarget = resolveDetailSeriesTarget({
        metaId,
        metaName: "Parity Show",
        isAnime: false,
        cinemetaVideos: [
          { season: 1, episode: 1 },
          { season: 1, episode: 2 },
        ],
      });
      expect(detailTarget).toEqual({ season: 1, episode: expectCompleted ? 2 : 1 });

      saveResumeMs(`${metaId}-m`, posMs, undefined, undefined, durMs);
      const detailMovieResume = resolveDetailMovieResumeMs({ metaId: `${metaId}-m` });
      expect(detailMovieResume).toBe(expectCompleted ? 0 : posMs);

      // 3. Movie CW membership (isCwMember)
      const movieItem: LibraryItem = {
        _id: `${metaId}-m`,
        type: "movie",
        name: "Movie",
        removed: false,
        temp: false,
        _ctime: "",
        _mtime: "",
        state: { timeOffset: posMs, duration: durMs },
      };
      expect(isCwMember(movieItem)).toBe(!expectCompleted);

      // 3. Home CW (useCwAdvance)
      const seriesItem: LibraryItem = {
        _id: metaId,
        type: "series",
        name: "Parity Show",
        removed: false,
        temp: false,
        _ctime: "",
        _mtime: new Date().toISOString(),
        state: {
          season: 1,
          episode: 1,
          video_id: `${metaId}:1:1`,
          timeOffset: posMs,
          duration: durMs,
          flaggedWatched: 0,
          lastWatched: new Date().toISOString(),
        },
      };
      const cwItemsInput = [seriesItem];
      let cwOut: LibraryItem[] = [];
      function CwProbe({ items }: { items: LibraryItem[] }) {
        cwOut = useCwAdvance(items, "", true);
        return null;
      }
      await act(async () => root.render(createElement(CwProbe, { items: cwItemsInput })));
      await flush();
      expect(cwOut).toHaveLength(1);
      expect(cwOut[0].state?.episode).toBe(expectCompleted ? 2 : 1);
      expect(Boolean(cwOut[0].upNext)).toBe(expectCompleted);

      // 4. Hover Preview (resolveResume)
      publishResumeStates(cwOut);
      const preview = resolveResume({ id: metaId, type: "series", name: "Parity Show" });
      if (expectCompleted) {
        expect(preview?.episode).toBe(2);
        expect(preview?.upNext).toBe(true);
      } else {
        expect(preview?.episode).toBe(1);
        expect(preview?.fraction).toBeCloseTo(pct / 100, 2);
      }

      // 5. Click Play (useBridgeLoad)
      const bridgeLoad = vi.fn(async () => {});
      const bridge = {
        load: bridgeLoad,
        play: vi.fn(async () => {}),
        pause: vi.fn(),
        seek: vi.fn(),
        subscribe: vi.fn(() => () => {}),
      } as unknown as PlayerBridge;
      const src: PlayerSrc = {
        meta: { id: metaId, type: "series", name: "Parity Show" },
        episode: { season: 1, episode: 1, runtime: 40 },
        title: "Parity Show",
        url: "https://example.invalid/s1e1.mp4",
      };
      function LoadProbe() {
        useBridgeLoad({
          bridgeRef: { current: bridge },
          inRoomRef: { current: false },
          isHostRef: { current: false },
          bridgeReady: true,
          bridgeKey: "mpv",
          src,
          transcodedUrl: null,
          season: 1,
          episode: 1,
          authKey: null,
        });
        return null;
      }
      await act(async () => root.render(createElement(LoadProbe)));
      expect(bridgeLoad).toHaveBeenCalledWith(
        expect.objectContaining({
          startAtSec: expectCompleted ? undefined : startSecExpected,
        }),
      );

      // 6. Stremio sync flaggedWatched: never 1 at 71% or 86%, only at >= 90%
      mocks.libraryPut.mockClear();
      setPlaybackClock(posMs / 1000, durMs / 1000);
      function SyncProbe({ status }: { status: "loading" | "paused" }) {
        useStremioSync({
          src,
          snap: { ...emptySnapshot, status, durationSec: durMs / 1000, positionSec: posMs / 1000 },
          authKey: "auth-1",
          resolvedImdbId: metaId,
          resolvedImdbVerified: true,
          resolutionSettled: true,
        });
        return null;
      }
      await act(async () => root.render(createElement(SyncProbe, { status: "loading" })));
      await act(async () => root.render(createElement(SyncProbe, { status: "paused" })));
      await flush();
      expect(mocks.libraryPut).toHaveBeenCalled();
      const lastPut = mocks.libraryPut.mock.calls.at(-1)?.[1] as LibraryItem | undefined;
      expect(lastPut?.state?.flaggedWatched).toBe(expectCompleted ? 1 : 0);
    },
  );

  it("sets SEASON_DONE_RATIO = 1 so 9/10 watched episodes does not skip episode 10", () => {
    const seasons = [
      { seasonNumber: 1, episodeCount: 10 },
      { seasonNumber: 2, episodeCount: 10 },
    ];
    const nineOfTen = new Set(Array.from({ length: 9 }, (_, i) => `1:${i + 1}`));
    expect(resumeDefaultSeason("tt100", seasons, nineOfTen)).toBe(1);
    const tenOfTen = new Set(Array.from({ length: 10 }, (_, i) => `1:${i + 1}`));
    expect(resumeDefaultSeason("tt100", seasons, tenOfTen)).toBe(2);
  });

  it("handles manualunwatched rewatch 0-89% and movie unmark cleanup", async () => {
    // Movie unmark clears harbor.resume, local-cw, and LUMA
    const movieMeta = { id: "tt777", type: "movie" as const, name: "Movie" };
    saveResumeMs("tt777", 500_000, undefined, undefined, 3_600_000);
    saveLocalCw({
      id: "tt777",
      type: "movie",
      name: "Movie",
      positionMs: 500_000,
      durationMs: 3_600_000,
      t: Date.now(),
    });
    lumaStore().recordProgress({ meta: movieMeta, positionMs: 500_000, durationMs: 3_600_000 });
    await unmarkMetaWatched(movieMeta);
    expect(readResumeEntry("tt777")).toBeNull();
    expect(localCwEntry("tt777")).toBeNull();
    expect(
      lumaStore()
        .getSnapshot()
        .document.resumes.some((r) => r.ref.kind === "catalog" && r.ref.metaId === "tt777"),
    ).toBe(false);

    // Series episode: mark watched then mark unwatched -> clears resume, then rewatch 0-89% updates live
    const showMeta = { id: "tt888", type: "series" as const, name: "Show" };
    await markMetaWatched({ ...showMeta, videos: [{ id: "tt888:1:1", season: 1, episode: 1 }] });
    setManualWatched("tt888", 1, 1, false);
    expect(manualWatchedState("tt888", 1, 1)).toBe(false);
    expect(readResumeEntry("tt888", 1, 1)).toBeNull();

    // Start rewatch in player past STARTED_POSITION_SEC (10s) -> clears manualunwatched & tracks live 0-89%
    function AutosaveProbe() {
      useResumeAutosave({
        src: {
          meta: showMeta,
          episode: { season: 1, episode: 1 },
          title: "Show",
          url: "https://example.invalid/s1e1.mp4",
        },
        snap: { ...emptySnapshot, status: "playing", durationSec: 1_000 },
        season: 1,
        episode: 1,
      });
      return null;
    }
    await act(async () => root.render(createElement(AutosaveProbe)));
    setPlaybackClock(120, 1_000);
    await act(async () => {
      window.dispatchEvent(new Event("vayra:flush-persist"));
    });

    expect(manualWatchedState("tt888", 1, 1)).toBeUndefined();
    const prog = getEpisodeProgress("tt888", 1, 1, 16, null, new Set());
    expect(prog.watched).toBe(false);
    expect(prog.inProgress).toBe(true);
    expect(prog.ratio).toBeCloseTo(0.12, 2);
    expect(readResumeEntry("tt888", 1, 1)?.ms).toBe(120_000);
  });

  it("re-evaluates useEpisodeProgressMap & useAnimeProgressMap when mwVersion changes", async () => {
    let seriesMap: Map<number, ReturnType<typeof getEpisodeProgress>> = new Map();
    let animeMap: (id: number) => ReturnType<typeof getEpisodeProgress> = () =>
      getEpisodeProgress("kitsu:1", 1, 1, 24, null, new Set());

    function MapsProbe({ ver }: { ver: number }) {
      const s = useEpisodeProgressMap({
        episodes: [
          {
            id: 1,
            episodeNumber: 1,
            seasonNumber: 1,
            name: "Ep 1",
            overview: "",
            runtime: 40,
            stillPath: null,
            airDate: null,
            voteAverage: null,
          },
        ],
        metaId: "tt303",
        traktKey: "tt303",
        traktWatched: new Set(),
        mwVersion: ver,
        settings: {
          hideSpoilers: false,
          spoilerHideThumbnails: false,
          spoilerHideTitles: false,
          spoilerHideDescriptions: false,
          spoilerSkipNext: false,
          blurEpisodes: false,
        },
      });
      seriesMap = s.progressByEp;

      const a = useAnimeProgressMap({
        episodes: [
          {
            id: 101,
            number: 1,
            seasonNumber: 1,
            title: "Ep 1",
            synopsis: "",
            length: 24,
            airdate: null,
            thumbnail: null,
            thumbnailFallback: null,
            rating: undefined,
          },
        ],
        displayEpisodes: [],
        metaId: "kitsu:303",
        traktWatched: new Set(),
        mwVersion: ver,
        settings: {
          hideSpoilers: false,
          spoilerHideThumbnails: false,
          spoilerHideTitles: false,
          spoilerHideDescriptions: false,
          spoilerSkipNext: false,
          blurEpisodes: false,
        },
      });
      animeMap = (id: number) => a.progressFor({ id } as Parameters<typeof a.progressFor>[0]);
      return null;
    }

    const v0 = manualWatchedVersion();
    await act(async () => root.render(createElement(MapsProbe, { ver: v0 })));
    expect(seriesMap.get(1)?.watched).toBe(false);
    expect(animeMap(101).watched).toBe(false);

    let bumped = v0;
    const unsub = subscribeManualWatched(() => {
      bumped = manualWatchedVersion();
    });
    setManualWatched("tt303", 1, 1, true);
    setManualWatched("kitsu:303", 1, 1, true);
    unsub();
    expect(bumped).toBeGreaterThan(v0);

    await act(async () => root.render(createElement(MapsProbe, { ver: bumped })));
    expect(seriesMap.get(1)?.watched).toBe(true);
    expect(animeMap(101).watched).toBe(true);
  });

  it("gates usePlayerExit writes with isStartedPlayback (no 0.1s resume write)", async () => {
    let close!: () => Promise<void>;
    const snapRef = { current: { ...emptySnapshot, status: "playing" as const, durationSec: 1_200 } };
    function ExitProbe() {
      const { closePlayer } = usePlayerExit({
        src: {
          meta: { id: "tt505", type: "movie", name: "Exit Movie" },
          title: "Exit Movie",
          url: "https://example.invalid/exit.mp4",
        },
        season: undefined,
        episode: undefined,
        snapRef,
        bridgeRef: { current: null },
        liveUrl: "https://example.invalid/exit.mp4",
        liveStreamRef: undefined,
        inRoom: false,
        isHost: false,
        instantPlay: false,
        captureExitSnapshot: async () => {},
        exitPip: async () => {},
        castActiveRef: { current: false },
        stopCast: async () => {},
        publishState: () => {},
        notifyHostLeaving: () => {},
        clearInvite: () => {},
        exitPlayback: () => {},
        openPicker: () => {},
      });
      close = closePlayer;
      return null;
    }

    await act(async () => root.render(createElement(ExitProbe)));
    // Exit at 0.1s: must NOT write harbor.resume
    setPlaybackClock(0.1, 1_200);
    await act(async () => close());
    expect(readResumeEntry("tt505")).toBeNull();

    // Exit at 9.9s: still < 10s, must NOT write
    setPlaybackClock(9.9, 1_200);
    await act(async () => close());
    expect(readResumeEntry("tt505")).toBeNull();

    // Exit at >= 10s on >= 150s video: writes harbor.resume
    setPlaybackClock(CONTINUITY_THRESHOLDS.STARTED_POSITION_SEC + 5, 1_200);
    await act(async () => close());
    expect(readResumeEntry("tt505")?.ms).toBe(15_000);
  });

  it("flushes useResumeAutosave immediately on vayra:flush-persist", async () => {
    const flushSpy = vi.spyOn(lumaStore(), "flushProgress");
    function AutosaveProbe() {
      useResumeAutosave({
        src: {
          meta: { id: "tt606", type: "movie", name: "Flush Movie" },
          title: "Flush Movie",
          url: "https://example.invalid/flush.mp4",
        },
        snap: { ...emptySnapshot, status: "playing", durationSec: 1_800 },
        season: undefined,
        episode: undefined,
      });
      return null;
    }

    await act(async () => root.render(createElement(AutosaveProbe)));
    setPlaybackClock(42, 1_800);
    expect(readResumeEntry("tt606")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("vayra:flush-persist"));
    });
    expect(readResumeEntry("tt606")?.ms).toBe(42_000);
    expect(flushSpy).toHaveBeenCalled();

    // Second immediate flush at +0.5s bypasses the 1.5s non-force debounce
    setPlaybackClock(42.5, 1_800);
    await act(async () => {
      window.dispatchEvent(new Event("vayra:flush-persist"));
    });
    expect(readResumeEntry("tt606")?.ms).toBe(42_500);
  });
});
