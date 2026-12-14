import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import type { Settings } from "@/lib/settings";
import { clearEpisodeCache } from "@/lib/providers/tmdb/tmdb-episode-cache";
import { fetchEpisodeData } from "./episode-data-fetcher";

const mocks = vi.hoisted(() => ({
  tmdbEpisodeDetail: vi.fn(),
  aniZipByKitsu: vi.fn(),
  aniZipByAnilist: vi.fn(),
  aniZipByMal: vi.fn(),
  aniZipByAnidb: vi.fn(),
  tmdbFind: vi.fn(),
}));

vi.mock("@/lib/providers/tmdb/tmdb-episode-details", () => ({
  tmdbEpisodeDetail: (...args: unknown[]) => mocks.tmdbEpisodeDetail(...args),
}));

vi.mock("@/lib/providers/tmdb/tmdb-client", () => ({
  effectiveTmdbLanguage: () => "fr-FR",
  get: (...args: unknown[]) => mocks.tmdbFind(...args),
}));

vi.mock("@/lib/providers/anizip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/providers/anizip")>();
  return {
    ...actual,
    aniZipByKitsu: (...args: unknown[]) => mocks.aniZipByKitsu(...args),
    aniZipByAnilist: (...args: unknown[]) => mocks.aniZipByAnilist(...args),
    aniZipByMal: (...args: unknown[]) => mocks.aniZipByMal(...args),
    aniZipByAnidb: (...args: unknown[]) => mocks.aniZipByAnidb(...args),
  };
});

const ANIME_META: Meta = {
  id: "kitsu:48899",
  type: "series",
  name: "The Apothecary Diaries Season 3",
  isAnime: true,
};

const SETTINGS = { tmdbKey: "test-tmdb-key" } as Settings;

beforeEach(() => {
  clearEpisodeCache();
  vi.clearAllMocks();
});

describe("fetchEpisodeData", () => {
  it("resolves anime kitsu IDs via AniZip -> TMDB using imdbSeason/imdbEpisode mapping", async () => {
    mocks.aniZipByKitsu.mockResolvedValue({
      mappings: { themoviedb_id: 210733, imdb_id: "tt26743760" },
      episodes: {
        "2": {
          seasonNumber: 3,
          episodeNumber: 2,
          overview: "AniZip fallback overview",
        },
      },
    });
    mocks.tmdbEpisodeDetail.mockResolvedValue({
      id: 9002,
      seasonNumber: 3,
      episodeNumber: 2,
      name: "The Fire-Rat Cloak",
      overview: "An interesting cloak points Maomao toward palace politics.",
      stillPath: "/cloak.jpg",
      airDate: "2026-10-09",
      runtime: 24,
      voteAverage: 8.2,
      voteCount: 41,
      imdbId: null,
      guestStars: [],
      crew: [],
      stills: [],
    });

    const result = await fetchEpisodeData(
      "kitsu:48899",
      ANIME_META,
      3,
      2,
      SETTINGS,
      {
        name: "The Fire-Rat Cloak",
        imdbSeason: 3,
        imdbEpisode: 2,
        imdbId: "tt26743760",
        isAnime: true,
      },
    );

    expect(mocks.aniZipByKitsu).toHaveBeenCalledWith(48899);
    expect(mocks.tmdbEpisodeDetail).toHaveBeenCalledWith(
      "test-tmdb-key",
      210733,
      3,
      2,
      "fr-FR",
    );
    expect(result).not.toBeNull();
    expect(result?.name).toBe("The Fire-Rat Cloak");
    expect(result?.imdbId).toBe("tt26743760");
    expect(result?.stills).toHaveLength(1);
    expect(result?.stills[0]?.filePath).toBe("/cloak.jpg");
  });

  it("falls back to seed when TMDB returns null and Cinemeta has no videos (upcoming anime)", async () => {
    mocks.aniZipByKitsu.mockResolvedValue(null);
    mocks.tmdbEpisodeDetail.mockResolvedValue(null);

    const result = await fetchEpisodeData(
      "kitsu:48899",
      ANIME_META,
      3,
      2,
      SETTINGS,
      {
        name: "The Fire-Rat Cloak",
        overview: "An interesting cloak points Maomao's imagination towards international politics.",
        stillPath: "https://media.kitsu.app/ep2.jpg",
        airDate: "2026-10-09",
        runtime: 24,
        voteAverage: 7.5,
        kitsuStreamId: "kitsu:48899:2",
        isAnime: true,
      },
    );

    expect(result).not.toBeNull();
    expect(result?.seasonNumber).toBe(3);
    expect(result?.episodeNumber).toBe(2);
    expect(result?.name).toBe("The Fire-Rat Cloak");
    expect(result?.overview).toContain("international politics");
    expect(result?.runtime).toBe(24);
    expect(result?.stillPath).toBe("https://media.kitsu.app/ep2.jpg");
  });

  it("extracts bare tmdb:<id> IDs directly without calling find API", async () => {
    mocks.tmdbEpisodeDetail.mockResolvedValue({
      id: 777,
      seasonNumber: 1,
      episodeNumber: 4,
      name: "Direct TMDB",
      overview: "Works directly.",
      stillPath: null,
      airDate: "2026-01-01",
      runtime: 42,
      voteAverage: 7.9,
      voteCount: 10,
      imdbId: "tt9999999",
      guestStars: [],
      crew: [],
      stills: [],
    });

    const result = await fetchEpisodeData(
      "tmdb:12345",
      { id: "tmdb:12345", type: "series", name: "Show" },
      1,
      4,
      SETTINGS,
    );

    expect(mocks.tmdbFind).not.toHaveBeenCalled();
    expect(mocks.tmdbEpisodeDetail).toHaveBeenCalledWith(
      "test-tmdb-key",
      12345,
      1,
      4,
      "fr-FR",
    );
    expect(result?.name).toBe("Direct TMDB");
  });
});
