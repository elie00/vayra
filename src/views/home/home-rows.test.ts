// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT } from "@/lib/settings/defaults";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  jikanTopAiring: vi.fn(),
  jikanNewReleases: vi.fn(),
  fetchAnilistTopAnime: vi.fn(),
  fetchAnilistTrendingAnime: vi.fn(),
}));

vi.mock("@/lib/providers/tmdb/tmdb-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/providers/tmdb/tmdb-client")>()),
  get: mocks.get,
}));

vi.mock("@/lib/providers/jikan", async (orig) => ({
  ...(await orig<typeof import("@/lib/providers/jikan")>()),
  jikanTopAiring: mocks.jikanTopAiring,
  jikanNewReleases: mocks.jikanNewReleases,
}));

vi.mock("@/lib/anilist/browse", async (orig) => ({
  ...(await orig<typeof import("@/lib/anilist/browse")>()),
  fetchAnilistTopAnime: mocks.fetchAnilistTopAnime,
  fetchAnilistTrendingAnime: mocks.fetchAnilistTrendingAnime,
}));

import { tmdbRecentMovies } from "@/lib/providers/tmdb/tmdb-catalogs";
import {
  buildAnimeHomeRows,
  buildTmdbSpecs,
  interleaveAnimeRows,
  mixAnimeIntoHeroPool,
} from "./home-rows";

describe("Home curated rails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("curates the 6 non-redundant TMDB Home specs without in-theaters or generic popular rows", () => {
    const specs = buildTmdbSpecs({ ...DEFAULT, tmdbKey: "tmdb-fixture", region: "FR" });
    expect(specs.map((s) => s.key)).toEqual([
      "tmdb-trending-movies",
      "tmdb-recent-movies",
      "tmdb-trending-tv",
      "tmdb-on-the-air",
      "tmdb-top-rated-tv",
      "tmdb-top-rated-movies",
    ]);
    const names = specs.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect(specs.every((s) => !s.noDedup)).toBe(true);
  });

  it("queries discover/movie for digital/physical/TV releases in tmdbRecentMovies without marking inTheaters", async () => {
    mocks.get.mockResolvedValueOnce({
      results: [
        { id: 42, title: "Recent Digital Film", poster_path: "/p.jpg", release_date: "2026-11-15", vote_average: 7.4 },
      ],
    });
    const metas = await tmdbRecentMovies("tmdb-fixture", 2);
    expect(mocks.get).toHaveBeenCalledWith(
      "tmdb-fixture",
      "discover/movie",
      expect.objectContaining({
        with_release_type: "4|5|6",
        "with_runtime.gte": "60",
        "vote_count.gte": "25",
        sort_by: "popularity.desc",
        page: "2",
      }),
      undefined,
    );
    expect(metas).toHaveLength(1);
    expect(metas[0].name).toBe("Recent Digital Film");
    expect(metas[0].inTheaters).toBeUndefined();
  });

  it("returns only Trending Anime and New Anime Releases with noDedup enabled", async () => {
    const makePage = (prefix: string) =>
      Array.from({ length: 6 }, (_, i) => ({ id: `${prefix}-${i}`, type: "series" as const, name: `${prefix} ${i}` }));
    mocks.jikanTopAiring.mockImplementation(async (page: number) => (page === 1 ? makePage("air") : []));
    mocks.jikanNewReleases.mockImplementation(async (page: number) => (page === 1 ? makePage("new") : []));

    const rows = await buildAnimeHomeRows();
    expect(rows.map((r) => r.key)).toEqual(["anime-airing", "anime-new"]);
    expect(rows.every((r) => r.noDedup === true)).toBe(true);
  });

  it("falls back to AniList when Jikan returns empty due to rate limiting", async () => {
    const makeAnilist = (prefix: string) =>
      Array.from({ length: 6 }, (_, i) => ({
        id: `al-${prefix}-${i}`,
        type: "series" as const,
        name: `AniList ${prefix} ${i}`,
      }));
    mocks.jikanTopAiring.mockResolvedValue([]);
    mocks.jikanNewReleases.mockResolvedValue([]);
    mocks.fetchAnilistTrendingAnime.mockResolvedValue(makeAnilist("trend"));
    mocks.fetchAnilistTopAnime.mockResolvedValue(makeAnilist("top"));

    const rows = await buildAnimeHomeRows();
    expect(rows.map((r) => r.key)).toEqual(["anime-airing", "anime-new"]);
    expect(rows[0].metas[0].id).toBe("al-trend-0");
    expect(rows[1].metas[0].id).toBe("al-top-0");
  });

  it("interleaves anime rows near the top of Home and mixes anime into hero pool slot 2", () => {
    const mainRows = Array.from({ length: 6 }, (_, i) => ({
      key: `main-${i}`,
      type: "movie" as const,
      name: `Main ${i}`,
      metas: [],
      page: 1,
      hasMore: false,
    }));
    const animeRows = [
      {
        key: "anime-airing",
        type: "series" as const,
        name: "Trending Anime",
        metas: [{ id: "mal:1", type: "series" as const, name: "Frieren", background: "https://bg" }],
        page: 1,
        hasMore: false,
      },
      {
        key: "anime-new",
        type: "series" as const,
        name: "New Anime Releases",
        metas: [{ id: "mal:2", type: "series" as const, name: "Dandadan", poster: "https://p" }],
        page: 1,
        hasMore: false,
      },
    ];

    const interleaved = interleaveAnimeRows(mainRows, animeRows);
    expect(interleaved.map((r) => r.key)).toEqual([
      "main-0",
      "main-1",
      "anime-airing",
      "main-2",
      "main-3",
      "anime-new",
      "main-4",
      "main-5",
    ]);

    const baseHero = [
      { id: "tt1", type: "movie" as const, name: "Movie 1" },
      { id: "tt2", type: "series" as const, name: "Series 1" },
      { id: "tt3", type: "movie" as const, name: "Movie 2" },
    ];
    const mixed = mixAnimeIntoHeroPool(baseHero, animeRows);
    expect(mixed.map((m) => m.id)).toEqual(["tt1", "tt2", "mal:1", "tt3"]);
  });
});
