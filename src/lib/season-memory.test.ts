import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSeasonMemoryForTest,
  recallAnimeEntryId,
  recallAnimeSeasonKey,
  recallSeriesSeason,
  rememberAnimeEntryId,
  rememberAnimeSeasonKey,
  rememberSeriesSeason,
} from "./season-memory";

describe("season-memory", () => {
  beforeEach(() => {
    clearSeasonMemoryForTest();
  });

  it("remembers and recalls selected season per series metaId", () => {
    expect(recallSeriesSeason("tmdb:tv:123")).toBeNull();
    rememberSeriesSeason("tmdb:tv:123", 2);
    expect(recallSeriesSeason("tmdb:tv:123")).toBe(2);
    expect(recallSeriesSeason("tmdb:tv:456")).toBeNull();
  });

  it("remembers and recalls anime season key and franchise entry id", () => {
    rememberAnimeSeasonKey("kitsu:10", "2");
    rememberAnimeEntryId("kitsu:10", "kitsu:11");
    expect(recallAnimeSeasonKey("kitsu:10")).toBe("2");
    expect(recallAnimeEntryId("kitsu:10")).toBe("kitsu:11");
  });
});
