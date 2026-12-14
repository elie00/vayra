import { describe, expect, it } from "vitest";
import { buildStreamIds } from "./stream-ids";

describe("buildStreamIds", () => {
  it("emits resolved Kitsu, MAL, and IMDb IDs for mal: anime movie metas", () => {
    const ids = buildStreamIds("mal:5114", undefined, "tt1355642", null, "kitsu:3936");
    expect(ids).toEqual(["mal:5114", "kitsu:3936", "tt1355642"]);
  });

  it("emits episode-level Kitsu ID for mal: and anilist: episode picks", () => {
    const malIds = buildStreamIds(
      "mal:5114",
      { season: 1, episode: 3 },
      null,
      null,
      "kitsu:3936",
    );
    expect(malIds).toContain("kitsu:3936:3");

    const anilistIds = buildStreamIds(
      "anilist:5114",
      { season: 1, episode: 3 },
      null,
      null,
      "kitsu:3936",
    );
    expect(anilistIds).toContain("kitsu:3936:3");
  });

  it("keeps standard IMDb movie and TV series stream IDs unchanged", () => {
    expect(buildStreamIds("tt1160419", undefined, "tt1160419")).toEqual(["tt1160419"]);
    expect(buildStreamIds("tt0903747", { season: 1, episode: 2 }, "tt0903747")).toEqual([
      "tt0903747:1:2",
    ]);
  });
});
