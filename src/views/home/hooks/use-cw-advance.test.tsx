// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearResurfaceCache } from "@/lib/cw-resurface";
import type { LibraryItem } from "@/lib/stremio";
import type { PlayEpisode } from "@/lib/view";
import { clearCwAdvanceCache, useCwAdvance } from "./use-cw-advance";

const mocks = vi.hoisted(() => ({
  fetchEpisodeList: vi.fn<(meta: { id: string }) => Promise<PlayEpisode[]>>(),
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
  clearCwAdvanceCache();
  clearResurfaceCache();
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
});
