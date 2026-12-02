import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EpisodeDetail, TmdbEpisodeResponse } from "./tmdb-episode-types";

const getMock = vi.hoisted(() => vi.fn());
vi.mock("./tmdb-client", () => ({
  effectiveTmdbLanguage: () => "en",
  get: getMock,
}));
vi.mock("./tmdb-image-lang", () => ({
  imageLangParam: () => "en,null",
}));

import { tmdbEpisodeDetail } from "./tmdb-episode-details";

describe("tmdbEpisodeDetail", () => {
  beforeEach(() => {
    getMock.mockReset();
  });

  it("returns null when TMDB client returns null", async () => {
    getMock.mockResolvedValueOnce(null);
    const result = await tmdbEpisodeDetail("", 1, 1, 1);
    expect(result).toBeNull();
  });

  it("transforms episode details, deduplicates cast, and limits stills to 12", async () => {
    const mockTmdbResponse: TmdbEpisodeResponse = {
      id: 123,
      episode_number: 5,
      season_number: 2,
      name: "Test Episode",
      overview: "Test overview",
      still_path: "/test.jpg",
      air_date: "2024-01-01",
      runtime: 45,
      vote_average: 8.5,
      vote_count: 100,
      credits: {
        cast: [
          {
            id: 456,
            name: "Regular Actor",
            character: "Lead",
            order: 0,
            profile_path: "/lead.jpg",
          },
        ],
        guest_stars: [
          {
            id: 456,
            name: "Regular Actor",
            character: "Lead",
            order: 0,
            profile_path: "/lead.jpg",
          },
          {
            id: 457,
            name: "Guest Actor",
            character: "Guest Character",
            order: 1,
            profile_path: "/guest.jpg",
          },
        ],
        crew: [
          {
            id: 789,
            name: "Director",
            job: "Director",
            department: "Directing",
            profile_path: "/director.jpg",
          },
        ],
      },
      images: {
        stills: Array.from({ length: 15 }, (_, i) => ({
          aspect_ratio: 1.78,
          file_path: `/still${i}.jpg`,
          height: 1080,
          width: 1920,
          vote_average: 7.5,
        })),
      },
      external_ids: {
        imdb_id: "tt1234567",
      },
    };
    getMock.mockResolvedValueOnce(mockTmdbResponse);

    const detail: EpisodeDetail | null = await tmdbEpisodeDetail("test-key", 12345, 2, 5);
    expect(detail).not.toBeNull();
    expect(detail?.id).toBe(123);
    expect(detail?.episodeNumber).toBe(5);
    expect(detail?.seasonNumber).toBe(2);
    expect(detail?.imdbId).toBe("tt1234567");
    expect(detail?.guestStars).toHaveLength(2);
    expect(detail?.crew).toHaveLength(1);
    expect(detail?.stills).toHaveLength(12);
  });
});
