import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadItem } from "@/lib/download/downloads-store";
import type { LocalEntry } from "@/lib/local-library";
import { resolveLocalPlay } from "@/lib/local-library/playback";
import {
  clearEpisodeCache,
  downloadEpisodesFor,
  localLibraryEpisodesFor,
  mergeCachedSeasonEpisodes,
  offlineCatalogEpisodesFor,
  offlinePlayableEpisodesFor,
  readCachedEpisodes,
  saveCachedEpisodes,
  synthesizeNextEpisode,
} from "./offline-episodes";

const mocks = vi.hoisted(() => ({
  downloads: [] as DownloadItem[],
  localEntries: [] as LocalEntry[],
}));

vi.mock("@/lib/download/downloads-store", () => ({
  downloadSnapshot: () => mocks.downloads,
}));

vi.mock("@/lib/local-library", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/local-library")>();
  return {
    ...actual,
    readLocalLibrary: () => mocks.localEntries,
    localShowEpisodes: (show: { imdbId?: string | null; title?: string | null }) =>
      mocks.localEntries
        .filter((e) => {
          if (e.type !== "show" || e.season == null || e.episode == null) return false;
          if (show.imdbId) return e.imdbId === show.imdbId;
          return !!show.title && e.title.trim().toLowerCase() === show.title.trim().toLowerCase();
        })
        .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0)),
    findLocalSeriesEpisodes: (tmdbId?: number | null, imdbId?: string | null) =>
      mocks.localEntries
        .filter(
          (e) =>
            e.type === "show" &&
            ((tmdbId != null && e.tmdbId === tmdbId) || (imdbId != null && e.imdbId === imdbId)),
        )
        .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0)),
    findLocalEpisode: (show: { imdbId?: string | null; title?: string | null }, season: number, episode: number) =>
      mocks.localEntries.find(
        (e) =>
          e.type === "show" &&
          e.season === season &&
          e.episode === episode &&
          (show.imdbId
            ? e.imdbId === show.imdbId
            : !!show.title && e.title.trim().toLowerCase() === show.title.trim().toLowerCase()),
      ) ?? null,
    findLocalEpisodeByIds: (season: number, episode: number, tmdbId?: number | null, imdbId?: string | null) =>
      mocks.localEntries.find(
        (e) =>
          e.type === "show" &&
          e.season === season &&
          e.episode === episode &&
          ((tmdbId != null && e.tmdbId === tmdbId) || (imdbId != null && e.imdbId === imdbId)),
      ) ?? null,
  };
});

const storage = new Map<string, string>();

function dl(overrides: Partial<DownloadItem>): DownloadItem {
  return {
    id: "d1",
    metaId: "tt100",
    title: "Show",
    subtitle: null,
    poster: null,
    season: 1,
    episode: 1,
    streamLabel: null,
    url: "",
    path: "/downloads/show.mkv",
    status: "done",
    receivedBytes: 1000,
    totalBytes: 1000,
    ratio: 1,
    bytesPerSec: 0,
    error: null,
    startedAt: 1,
    ...overrides,
  };
}

function localEp(overrides: Partial<LocalEntry>): LocalEntry {
  return {
    id: "loc-1",
    path: "/media/ep1.mkv",
    filename: "ep1.mkv",
    title: "Local Show",
    year: 2024,
    type: "show",
    season: 1,
    episode: 1,
    addedAt: 1,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.downloads = [];
  mocks.localEntries = [];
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
  clearEpisodeCache();
});

describe("offline-episodes cache", () => {
  it("saves, reads, merges seasons, ignores empty writes, and evicts oldest beyond 80 entries", () => {
    saveCachedEpisodes("tt1", [
      { season: 1, episode: 2, name: "Ep 2", airDate: "2024-01-08", overview: "drop me", still: "drop" },
      { season: 1, episode: 1, name: "Ep 1", airDate: "2024-01-01" },
    ]);
    saveCachedEpisodes("tt1", []);
    expect(readCachedEpisodes("tt1")).toEqual([
      { season: 1, episode: 1, name: "Ep 1", airDate: "2024-01-01" },
      { season: 1, episode: 2, name: "Ep 2", airDate: "2024-01-08" },
    ]);

    mergeCachedSeasonEpisodes("tt1", 2, [{ season: 2, episode: 1, name: "S2E1" }]);
    expect(readCachedEpisodes("tt1")?.map((e) => `${e.season}:${e.episode}`)).toEqual([
      "1:1",
      "1:2",
      "2:1",
    ]);

    for (let i = 0; i < 82; i++) {
      saveCachedEpisodes(`bulk:${i}`, [{ season: 1, episode: 1 }]);
    }
    expect(readCachedEpisodes("tt1")).toBeNull();
    expect(readCachedEpisodes("bulk:81")).toHaveLength(1);
  });
});

describe("downloadEpisodesFor and localLibraryEpisodesFor", () => {
  it("returns only completed episodic downloads and parses anime season/episode subtitles", () => {
    mocks.downloads = [
      dl({ id: "a", metaId: "kitsu:43818", season: 1, episode: 56, subtitle: "S2 · E05 · L'Aube d'or" }),
      dl({ id: "b", metaId: "kitsu:43818", season: 1, episode: 55, status: "paused" }),
      dl({ id: "c", metaId: "kitsu:43818", season: null, episode: null }),
    ];
    expect(downloadEpisodesFor("kitsu:43818")).toEqual([
      {
        season: 1,
        episode: 56,
        name: "L'Aube d'or",
        imdbSeason: 2,
        imdbEpisode: 5,
        kitsuStreamId: "kitsu:43818:56",
      },
    ]);
  });

  it("finds episodes for tt, tmdb:tv, and pure local:<id> series and resolves local playback", () => {
    mocks.localEntries = [
      localEp({ id: "e1", title: "Local Show", season: 1, episode: 1, path: "/media/s1e1.mkv" }),
      localEp({ id: "e2", title: "Local Show", season: 1, episode: 2, path: "/media/s1e2.mkv" }),
      localEp({ id: "e3", title: "TMDB Show", tmdbId: 77, season: 1, episode: 3, path: "/media/t3.mkv" }),
    ];

    expect(localLibraryEpisodesFor({ id: "local:e1", name: "Local Show" })).toEqual([
      { season: 1, episode: 1, imdbId: undefined },
      { season: 1, episode: 2, imdbId: undefined },
    ]);
    expect(localLibraryEpisodesFor({ id: "tmdb:tv:77", name: "TMDB Show" })).toEqual([
      { season: 1, episode: 3, imdbId: undefined },
    ]);
    expect(
      resolveLocalPlay({ id: "local:e1", type: "series", name: "Local Show" }, { season: 1, episode: 2 }),
    )?.toMatchObject({ id: "e2", path: "/media/s1e2.mkv" });
  });
});

describe("offlinePlayableEpisodesFor, offlineCatalogEpisodesFor, and synthesizeNextEpisode", () => {
  it("enriches playable episodes with cached metadata without leaking unplayable cached episodes", () => {
    mocks.downloads = [dl({ id: "d1", metaId: "tt55", season: 1, episode: 2, subtitle: null })];
    saveCachedEpisodes("tt55", [
      { season: 1, episode: 1, name: "Pilot", airDate: "2024-01-01" },
      { season: 1, episode: 2, name: "Second", airDate: "2024-01-08" },
      { season: 1, episode: 3, name: "Third", airDate: "2024-01-15" },
    ]);

    expect(offlinePlayableEpisodesFor({ id: "tt55", name: "Show" })).toEqual([
      { season: 1, episode: 2, name: "Second", airDate: "2024-01-08" },
    ]);
    const catalog = offlineCatalogEpisodesFor({ id: "tt55", name: "Show" });
    expect(catalog.hasCachedCatalog).toBe(true);
    expect(catalog.episodes.map((e) => e.episode)).toEqual([1, 2, 3]);
  });

  it("synthesizes the next unwatched episode and attaches kitsuStreamId for kitsu IDs", () => {
    const next = synthesizeNextEpisode("kitsu:42", { season: 1, episode: 1 }, (s, e) => s === 1 && e <= 2);
    expect(next).toEqual({ season: 1, episode: 3, kitsuStreamId: "kitsu:42:3" });
  });
});
