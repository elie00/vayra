// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadItem } from "@/lib/download/downloads-store";
import { clearLocalCw, listLocalCw } from "@/lib/local-cw";
import { isManuallyWatched } from "@/lib/manual-watched";
import { clearEpisodeCache } from "@/lib/offline-episodes";
import { emptySnapshot } from "@/lib/player/bridge";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import { useEpisodeNavigation } from "./use-episode-navigation";
import { useResumeAutosave } from "./use-resume-autosave";

const mocks = vi.hoisted(() => ({
  downloads: [] as DownloadItem[],
  validatedDownloadSource: vi.fn(),
  lumaRecord: vi.fn(),
  lumaFlush: vi.fn(),
  fetchAdjacentEpisodes: vi.fn(),
}));

vi.mock("@/lib/download/downloads-store", () => ({
  useDownloads: () => mocks.downloads,
  downloadSnapshot: () => mocks.downloads,
}));

vi.mock("@/lib/download/offline-playback", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/download/offline-playback")>();
  return {
    ...actual,
    validatedDownloadSource: (...args: unknown[]) => mocks.validatedDownloadSource(...args),
  };
});

vi.mock("@/lib/series-episodes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/series-episodes")>();
  return {
    ...actual,
    fetchAdjacentEpisodes: (...args: unknown[]) => actual.fetchAdjacentEpisodes(...(args as Parameters<typeof actual.fetchAdjacentEpisodes>)),
  };
});

vi.mock("@/lib/luma", () => ({
  lumaStore: () => ({ recordProgress: mocks.lumaRecord, flushProgress: mocks.lumaFlush }),
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { anilistAutoSync: false, malAutoSync: false } }),
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.downloads = [];
  localStorage.clear();
  clearLocalCw("kitsu:42");
  clearLocalCw("tt0133093");
  clearEpisodeCache();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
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
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("offline & signed-out resume autosave", () => {
  it("persists localCw and manualWatched when signed out (authKey: null) for series and anime", async () => {
    function Harness({ src }: { src: PlayerSrc }) {
      useResumeAutosave({
        src,
        snap: { ...emptySnapshot, status: "ended", durationSec: 1200 },
        season: src.episode?.season,
        episode: src.episode?.episode,
        authKey: null,
      });
      return null;
    }

    const animeSrc: PlayerSrc = {
      meta: { id: "kitsu:42", name: "Blue Box", type: "anime" },
      episode: { season: 1, episode: 3, kitsuStreamId: "kitsu:42:3" },
      title: "Blue Box",
      url: "https://stream.example/ep3.mkv",
    };

    await act(async () => root.render(<Harness src={animeSrc} />));
    setPlaybackClock(1150, 1200);
    await act(async () => root.render(<Harness src={{ ...animeSrc, url: "https://stream.example/ep4.mkv" }} />));

    const cw = listLocalCw();
    expect(cw).toHaveLength(1);
    expect(cw[0]).toMatchObject({
      id: "kitsu:42",
      type: "series",
      season: 1,
      episode: 3,
      videoId: "kitsu:42:3",
      isAnime: true,
      finished: true,
    });
    expect(isManuallyWatched("kitsu:42", 1, 3)).toBe(true);
  });

  it("drops finished movies from localCw even when signed out", async () => {
    function Harness({ src }: { src: PlayerSrc }) {
      useResumeAutosave({
        src,
        snap: { ...emptySnapshot, status: "playing", durationSec: 6000 },
        season: undefined,
        episode: undefined,
        authKey: null,
      });
      return null;
    }

    const movieSrc: PlayerSrc = {
      meta: { id: "tt0133093", name: "The Matrix", type: "movie" },
      title: "The Matrix",
      url: "/downloads/matrix.mkv",
    };

    await act(async () => root.render(<Harness src={movieSrc} />));
    setPlaybackClock(1200, 6000);
    await act(async () => root.render(<Harness src={{ ...movieSrc, url: "/downloads/matrix2.mkv" }} />));
    expect(listLocalCw()).toHaveLength(1);

    setPlaybackClock(5700, 6000);
    await act(async () => root.render(null));
    expect(listLocalCw()).toHaveLength(0);
  });
});

describe("offline useEpisodeNavigation", () => {
  it("resolves next downloaded episode offline for anime & series and switches via replacePlayerSrc", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    mocks.downloads = [
      {
        id: "d1",
        metaId: "kitsu:42",
        title: "Blue Box",
        subtitle: "S1 · E01 · Ep 1",
        poster: null,
        season: 1,
        episode: 1,
        streamLabel: null,
        url: "",
        path: "/downloads/bb-1.mkv",
        status: "done",
        receivedBytes: 1000,
        totalBytes: 1000,
        ratio: 1,
        bytesPerSec: 0,
        error: null,
        startedAt: 1,
      },
      {
        id: "d2",
        metaId: "kitsu:42",
        title: "Blue Box",
        subtitle: "S1 · E02 · Ep 2",
        poster: null,
        season: 1,
        episode: 2,
        streamLabel: null,
        url: "",
        path: "/downloads/bb-2.mkv",
        status: "done",
        receivedBytes: 1000,
        totalBytes: 1000,
        ratio: 1,
        bytesPerSec: 0,
        error: null,
        startedAt: 2,
      },
    ];
    const nextPlayerSrc: PlayerSrc = {
      meta: { id: "kitsu:42", name: "Blue Box", type: "anime" },
      episode: { season: 1, episode: 2, name: "Ep 2" },
      title: "S1 · E02 · Ep 2",
      url: "/downloads/bb-2.mkv",
    };
    mocks.validatedDownloadSource.mockResolvedValue(nextPlayerSrc);

    const replacePlayerSrc = vi.fn();
    const openPicker = vi.fn();
    let nav: { adjacent: { prev: PlayEpisode | null; next: PlayEpisode | null }; goToEpisode: (ep: PlayEpisode | null) => void } | null = null;

    function Probe() {
      const episode = { season: 1, episode: 1, kitsuStreamId: "kitsu:42:1" };
      const meta = { id: "kitsu:42", name: "Blue Box", type: "anime" as const };
      nav = useEpisodeNavigation({
        src: {
          meta,
          episode,
          title: "Blue Box",
          url: "/downloads/bb-1.mkv",
        },
        settings: { tmdbKey: "" } as never,
        debrids: [],
        authKey: null,
        inRoom: false,
        isHost: false,
        sendInvite: vi.fn(),
        claimHost: vi.fn(),
        replacePlayerSrc,
        openPicker,
      });
      return null;
    }

    await act(async () => root.render(<Probe />));
    await flush();

    expect(nav!.adjacent.next).toMatchObject({ season: 1, episode: 2, name: "Ep 2" });
    await act(async () => {
      nav!.goToEpisode(nav!.adjacent.next);
    });
    await flush();

    expect(replacePlayerSrc).toHaveBeenCalledWith(nextPlayerSrc);
    expect(openPicker).not.toHaveBeenCalled();
  });

  it("returns next: null offline when no later downloaded/local episode exists", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    mocks.downloads = [
      {
        id: "d1",
        metaId: "tt123",
        title: "Show",
        subtitle: "S1 · E01",
        poster: null,
        season: 1,
        episode: 1,
        streamLabel: null,
        url: "",
        path: "/downloads/s1e1.mkv",
        status: "done",
        receivedBytes: 1000,
        totalBytes: 1000,
        ratio: 1,
        bytesPerSec: 0,
        error: null,
        startedAt: 1,
      },
    ];
    let nav: { adjacent: { prev: PlayEpisode | null; next: PlayEpisode | null } } | null = null;
    function Probe() {
      nav = useEpisodeNavigation({
        src: {
          meta: { id: "tt123", name: "Show", type: "series" },
          episode: { season: 1, episode: 1 },
          title: "Show",
          url: "/downloads/s1e1.mkv",
        },
        settings: { tmdbKey: "" } as never,
        debrids: [],
        authKey: null,
        inRoom: false,
        isHost: false,
        sendInvite: vi.fn(),
        claimHost: vi.fn(),
        replacePlayerSrc: vi.fn(),
        openPicker: vi.fn(),
      });
      return null;
    }

    await act(async () => root.render(<Probe />));
    await flush();
    expect(nav!.adjacent.next).toBeNull();
  });
});
