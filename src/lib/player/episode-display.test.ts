import { describe, expect, it } from "vitest";
import { formatPlayerTitleInfo, parseEpisodeSubtitleMeta } from "./episode-display";

describe("formatPlayerTitleInfo", () => {
  it("shows season, padded episode number, and episode title for episodes", () => {
    expect(
      formatPlayerTitleInfo("Black Clover Season 2", "old subtitle", {
        season: 2,
        episode: 5,
        name: "L'Aube d'or",
      }),
    ).toEqual({
      title: "S2 · E05 · L'Aube d'or",
      subtitle: undefined,
    });
  });

  it("prefers IMDb season and episode numbers when provided", () => {
    expect(
      formatPlayerTitleInfo("Black Clover Season 2", undefined, {
        season: 1,
        episode: 52,
        imdbSeason: 2,
        imdbEpisode: 1,
        name: "Whoever Wins",
      }),
    ).toEqual({
      title: "S2 · E01 · Whoever Wins",
      subtitle: undefined,
    });
  });

  it("omits trailing separator when episode name is absent", () => {
    expect(
      formatPlayerTitleInfo("Black Clover Season 2", undefined, {
        season: 2,
        episode: 5,
      }),
    ).toEqual({
      title: "S2 · E05",
      subtitle: undefined,
    });
  });

  it("preserves movie title and subtitle when there is no episode", () => {
    expect(formatPlayerTitleInfo("Inception", "2010", undefined)).toEqual({
      title: "Inception",
      subtitle: "2010",
    });
  });
});

describe("parseEpisodeSubtitleMeta", () => {
  it("parses season, episode, and title from formatted subtitle strings", () => {
    expect(parseEpisodeSubtitleMeta("S2 · E05 · Titre")).toEqual({
      season: 2,
      episode: 5,
      name: "Titre",
    });
    expect(parseEpisodeSubtitleMeta("S1 · E12")).toEqual({
      season: 1,
      episode: 12,
      name: undefined,
    });
    expect(parseEpisodeSubtitleMeta(null)).toBeNull();
  });
});
