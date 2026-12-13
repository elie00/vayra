import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearResurfaceCache, resurfaceCandidates } from "./cw-resurface";
import { setMovieWatchedLocal } from "./movie-watched";
import { isCwMember, type LibraryItem } from "./stremio";
import type { PlayEpisode } from "./view";

const mocks = vi.hoisted(() => ({
  fetchEpisodeList: vi.fn<() => Promise<PlayEpisode[]>>(),
}));

vi.mock("@/lib/series-episodes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/series-episodes")>();
  return {
    ...actual,
    fetchEpisodeList: (...args: unknown[]) =>
      (mocks.fetchEpisodeList as (...a: unknown[]) => Promise<PlayEpisode[]>)(...args),
  };
});

const storage = new Map<string, string>();

beforeEach(() => {
  vi.clearAllMocks();
  clearResurfaceCache();
  storage.clear();
  vi.stubGlobal("localStorage", {
    get length() {
      return storage.size;
    },
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
    key: (i: number) => [...storage.keys()][i] ?? null,
  });
});

function movieItem(overrides: Partial<LibraryItem> = {}): LibraryItem {
  return {
    _id: "tt0133093",
    type: "movie",
    name: "The Matrix",
    removed: false,
    temp: false,
    _ctime: "",
    _mtime: "2026-12-10T10:00:00Z",
    state: {
      timeOffset: 3_600_000,
      duration: 7_200_000,
      flaggedWatched: 0,
      lastWatched: "2026-12-10T10:00:00Z",
    },
    ...overrides,
  };
}

describe("isCwMember movie completion", () => {
  it("excludes finished movies even when Stremio leaves a trailing timeOffset >= 90%", () => {
    const finishedWithOffset = movieItem({
      state: { timeOffset: 6_800_000, duration: 7_200_000, flaggedWatched: 1 },
    });
    expect(isCwMember(finishedWithOffset)).toBe(false);
  });

  it("excludes movies marked locally watched and keeps unfinished ones", () => {
    const unfinished = movieItem();
    expect(isCwMember(unfinished)).toBe(true);
    setMovieWatchedLocal("tt0133093", true);
    expect(isCwMember(unfinished)).toBe(false);
    setMovieWatchedLocal("tt0133093", false);
    expect(isCwMember(unfinished)).toBe(true);
  });
});

describe("resurfaceCandidates next episode proposal", () => {
  it("rolls across seasons (S01E10 -> S02E01) when the next season premiere has aired", async () => {
    mocks.fetchEpisodeList.mockResolvedValue([
      { season: 1, episode: 9, airDate: "2024-01-01" },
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
      _mtime: new Date().toISOString(),
      state: {
        season: 1,
        episode: 10,
        video_id: "tt2560140:1:10",
        timeOffset: 0,
        duration: 3_000_000,
        flaggedWatched: 1,
        lastWatched: new Date().toISOString(),
      },
    };
    const res = await resurfaceCandidates([show], new Set(), { tmdbKey: "", animeMode: "all" });
    expect(res.get("tt2560140")).toMatchObject({ season: 2, episode: 1 });
  });

  it("proposes next anime episode when Kitsu episode entries omit airDate", async () => {
    mocks.fetchEpisodeList.mockResolvedValue([
      { season: 1, episode: 1, kitsuStreamId: "kitsu:42:1" },
      { season: 1, episode: 2, kitsuStreamId: "kitsu:42:2" },
    ]);
    const anime: LibraryItem = {
      _id: "kitsu:42",
      type: "series",
      name: "Blue Box",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: new Date().toISOString(),
      isAnime: true,
      state: {
        season: 1,
        episode: 1,
        video_id: "kitsu:42:1",
        timeOffset: 0,
        duration: 1_440_000,
        flaggedWatched: 1,
        lastWatched: new Date().toISOString(),
      },
    };
    const res = await resurfaceCandidates([anime], new Set(), { tmdbKey: "", animeMode: "all" });
    expect(res.get("kitsu:42")).toMatchObject({ season: 1, episode: 2, kitsuStreamId: "kitsu:42:2" });
  });

  it("drops caught-up shows whose next episode has not aired yet", async () => {
    mocks.fetchEpisodeList.mockResolvedValue([
      { season: 1, episode: 1, airDate: "2024-01-01" },
      { season: 1, episode: 2, airDate: "2099-01-01" },
    ]);
    const show: LibraryItem = {
      _id: "tt9990001",
      type: "series",
      name: "Weekly Show",
      removed: false,
      temp: false,
      _ctime: "",
      _mtime: new Date().toISOString(),
      state: {
        season: 1,
        episode: 1,
        video_id: "tt9990001:1:1",
        timeOffset: 0,
        duration: 2_400_000,
        flaggedWatched: 1,
        lastWatched: new Date().toISOString(),
      },
    };
    const res = await resurfaceCandidates([show], new Set(), { tmdbKey: "", animeMode: "all" });
    expect(res.size).toBe(0);
  });
});
