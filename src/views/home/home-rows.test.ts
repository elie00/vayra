// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT } from "@/lib/settings/defaults";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  jikanTopAiring: vi.fn(),
  jikanNewReleases: vi.fn(),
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

import { tmdbRecentMovies } from "@/lib/providers/tmdb/tmdb-catalogs";
import { buildAnimeHomeRows, buildTmdbSpecs } from "./home-rows";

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
});
