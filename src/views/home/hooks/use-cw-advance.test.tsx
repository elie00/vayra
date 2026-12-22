// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearResurfaceCache, resurfaceCandidates } from "@/lib/cw-resurface";
import type { DownloadItem } from "@/lib/download/downloads-store";
import { recordManualWatchedMeta, setManualWatched } from "@/lib/manual-watched";
import { clearEpisodeCache, saveCachedEpisodes } from "@/lib/offline-episodes";
import type { LibraryItem } from "@/lib/stremio";
import type { PlayEpisode } from "@/lib/view";
import { clearCwAdvanceCache, useCwAdvance } from "./use-cw-advance";

const mocks = vi.hoisted(() => ({
  fetchEpisodeList: vi.fn<(meta: { id: string }) => Promise<PlayEpisode[]>>(),
  downloads: [] as DownloadItem[],
}));

vi.mock("@/lib/download/downloads-store", () => ({
  useDownloads: () => mocks.downloads,
  downloadSnapshot: () => mocks.downloads,
}));

vi.mock("@/lib/series-episodes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/series-episodes")>();
  return {
    ...actual,
    fetchEpisodeList: (meta: { id: string }) => mocks.fetchEpisodeList(meta),
  };
});

function Probe({
  items,
  library,
  onResult,
}: {
  items: LibraryItem[];
  library?: LibraryItem[];
  onResult: (out: LibraryItem[]) => void;
}) {
  const out = useCwAdvance(items, "", true, library);
  onResult(out);
  return null;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.downloads = [];
  localStorage.clear();
  clearEpisodeCache();
  clearCwAdvanceCache();
  clearResurfaceCache();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("useCwAdvance", () => {
  it("advances a finished series episode (95% progress, even before flaggedWatched) to the next episode", async () => {
    mocks.fetchEpisodeList.mockResolvedValue([
      { season: 1, episode: 1, airDate: "2024-01-01" },
      { season: 1, episode: 2, airDate: "2024-01-08" },
    ]);
    const show: LibraryItem = {
      _id: "tt1234567",
      type: "series",
      name: "Blue Box",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "2026-12-10T10:00:00Z",
      state: {
        season: 1,
        episode: 1,
        video_id: "tt1234567:1:1",
        timeOffset: 1_368_000,
        duration: 1_440_000,
        flaggedWatched: 0,
        lastWatched: "2026-12-10T10:00:00Z",
      },
    };
    let latest: LibraryItem[] = [];
    await act(async () => {
      root.render(<Probe items={[show]} onResult={(out) => { latest = out; }} />);
    });
    await flush();

    expect(latest).toHaveLength(1);
    expect(latest[0].upNext).toBe(true);
    expect(latest[0].state?.season).toBe(1);
    expect(latest[0].state?.episode).toBe(2);
    expect(latest[0].state?.timeOffset).toBe(0);
    expect(latest[0].state?.video_id).toBe("tt1234567:1:2");
  });

  it("removes a finished anime episode from Continue Watching when caught up with no next episode", async () => {
    mocks.fetchEpisodeList.mockResolvedValue([
      { season: 1, episode: 12, kitsuStreamId: "kitsu:99:12" },
    ]);
    const anime: LibraryItem = {
      _id: "kitsu:99",
      type: "anime",
      name: "Mini Anime",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "2026-12-10T10:00:00Z",
      isAnime: true,
      state: {
        season: 1,
        episode: 12,
        video_id: "kitsu:99:12",
        timeOffset: 1_400_000,
        duration: 1_440_000,
        flaggedWatched: 1,
        lastWatched: "2026-12-10T10:00:00Z",
      },
    };
    let latest: LibraryItem[] = [];
    await act(async () => {
      root.render(<Probe items={[anime]} onResult={(out) => { latest = out; }} />);
    });
    await flush();

    expect(latest).toHaveLength(0);
  });

  it("resurfaces a recently finished show from library and sorts it ahead of older active items", async () => {
    mocks.fetchEpisodeList.mockResolvedValue([
      { season: 1, episode: 1, airDate: "2025-01-01" },
      { season: 1, episode: 2, airDate: "2025-01-08" },
    ]);
    const olderCw: LibraryItem = {
      _id: "tt1111111",
      type: "series",
      name: "Older Show",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "2026-11-01T10:00:00Z",
      state: {
        season: 1,
        episode: 3,
        video_id: "tt1111111:1:3",
        timeOffset: 600_000,
        duration: 2_400_000,
        flaggedWatched: 0,
        lastWatched: "2026-11-01T10:00:00Z",
      },
    };
    const justFinished: LibraryItem = {
      _id: "tt2222222",
      type: "series",
      name: "Newer Finished Show",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: new Date().toISOString(),
      state: {
        season: 1,
        episode: 1,
        video_id: "tt2222222:1:1",
        timeOffset: 0,
        duration: 2_400_000,
        flaggedWatched: 1,
        lastWatched: new Date().toISOString(),
      },
    };
    let latest: LibraryItem[] = [];
    await act(async () => {
      root.render(
        <Probe
          items={[olderCw]}
          library={[olderCw, justFinished]}
          onResult={(out) => {
            latest = out;
          }}
        />,
      );
    });
    await flush();

    expect(latest.map((i) => i._id)).toEqual(["tt2222222", "tt1111111"]);
    expect(latest[0].upNext).toBe(true);
    expect(latest[0].state?.episode).toBe(2);
  });

  it("advances offline series from persisted episode cache across seasons (S1E10 -> S2E01)", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    saveCachedEpisodes("tt2560140", [
      { season: 1, episode: 10, airDate: "2024-01-08" },
      { season: 2, episode: 1, airDate: "2025-01-01" },
    ]);
    const show: LibraryItem = {
      _id: "tt2560140",
      type: "series",
      name: "Severance",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "2026-12-10T10:00:00Z",
      state: {
        season: 1,
        episode: 10,
        video_id: "tt2560140:1:10",
        timeOffset: 3_000_000,
        duration: 3_000_000,
        flaggedWatched: 1,
        lastWatched: "2026-12-10T10:00:00Z",
      },
    };
    let latest: LibraryItem[] = [];
    await act(async () => {
      root.render(<Probe items={[show]} onResult={(out) => { latest = out; }} />);
    });
    await flush();

    expect(mocks.fetchEpisodeList).not.toHaveBeenCalled();
    expect(latest[0].upNext).toBe(true);
    expect(latest[0].state?.season).toBe(2);
    expect(latest[0].state?.episode).toBe(1);
  });

  it("advances offline series to a downloaded next episode when catalog fetch fails", async () => {
    mocks.fetchEpisodeList.mockRejectedValue(new Error("offline"));
    mocks.downloads = [
      {
        id: "dl-2",
        metaId: "tt7777777",
        title: "Offline Show",
        subtitle: "S1 · E02 · Next",
        poster: null,
        season: 1,
        episode: 2,
        streamLabel: null,
        url: "",
        path: "/downloads/s1e2.mkv",
        status: "done",
        receivedBytes: 5000,
        totalBytes: 5000,
        ratio: 1,
        bytesPerSec: 0,
        error: null,
        startedAt: 1,
      },
    ];
    const show: LibraryItem = {
      _id: "tt7777777",
      type: "series",
      name: "Offline Show",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "2026-12-10T10:00:00Z",
      local: true,
      state: {
        season: 1,
        episode: 1,
        video_id: "tt7777777:1:1",
        timeOffset: 1_400_000,
        duration: 1_440_000,
        flaggedWatched: 1,
        lastWatched: "2026-12-10T10:00:00Z",
      },
    };
    let latest: LibraryItem[] = [];
    await act(async () => {
      root.render(<Probe items={[show]} onResult={(out) => { latest = out; }} />);
    });
    await flush();

    expect(latest).toHaveLength(1);
    expect(latest[0].upNext).toBe(true);
    expect(latest[0].state?.season).toBe(1);
    expect(latest[0].state?.episode).toBe(2);
  });

  it("synthesizes next episode offline for anime without cache, then reconciles on reconnect", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const anime: LibraryItem = {
      _id: "kitsu:42",
      type: "series",
      name: "Blue Box",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "2026-12-10T10:00:00Z",
      isAnime: true,
      local: true,
      state: {
        season: 1,
        episode: 12,
        video_id: "kitsu:42:12",
        timeOffset: 1_400_000,
        duration: 1_440_000,
        flaggedWatched: 1,
        lastWatched: "2026-12-10T10:00:00Z",
      },
    };
    let latest: LibraryItem[] = [];
    await act(async () => {
      root.render(<Probe items={[anime]} onResult={(out) => { latest = out; }} />);
    });
    await flush();

    expect(latest).toHaveLength(1);
    expect(latest[0].upNext).toBe(true);
    expect(latest[0].state?.episode).toBe(13);
    expect(latest[0].state?.video_id).toBe("kitsu:42:13");

    // When back online and the authoritative catalog says episode 12 was the finale, remove it.
    mocks.fetchEpisodeList.mockResolvedValue([{ season: 1, episode: 12, kitsuStreamId: "kitsu:42:12" }]);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await flush();

    expect(latest).toHaveLength(0);
  });

  it("drops finished anime at finale offline when cached catalog confirms no next episode", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    saveCachedEpisodes("kitsu:88", [{ season: 1, episode: 12, kitsuStreamId: "kitsu:88:12" }]);
    const anime: LibraryItem = {
      _id: "kitsu:88",
      type: "series",
      name: "Short Anime",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: "2026-12-10T10:00:00Z",
      isAnime: true,
      local: true,
      state: {
        season: 1,
        episode: 12,
        video_id: "kitsu:88:12",
        timeOffset: 1_400_000,
        duration: 1_440_000,
        flaggedWatched: 1,
        lastWatched: "2026-12-10T10:00:00Z",
      },
    };
    let latest: LibraryItem[] = [];
    await act(async () => {
      root.render(<Probe items={[anime]} onResult={(out) => { latest = out; }} />);
    });
    await flush();

    expect(latest).toHaveLength(0);
  });

  it("resurfaces manually watched offline shows without poisoning resurface cache", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    recordManualWatchedMeta("tt9090", { type: "series", name: "Manual Offline" });
    setManualWatched("tt9090", 1, 1, true);
    const manualItem: LibraryItem = {
      _id: "tt9090",
      type: "series",
      name: "Manual Offline",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: new Date().toISOString(),
      manualWatched: true,
      state: {
        season: 1,
        episode: 1,
        video_id: "tt9090:1:1",
        timeOffset: 0,
        duration: 0,
        flaggedWatched: 1,
        lastWatched: new Date().toISOString(),
      },
    };
    const resOffline = await resurfaceCandidates([manualItem], new Set(), { tmdbKey: "", animeMode: "all" });
    expect(resOffline.get("tt9090")).toMatchObject({ season: 1, episode: 2 });

    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    mocks.fetchEpisodeList.mockResolvedValue([{ season: 1, episode: 1, airDate: "2024-01-01" }]);
    const resOnline = await resurfaceCandidates([manualItem], new Set(), { tmdbKey: "", animeMode: "all" });
    expect(resOnline.size).toBe(0);
  });
});
