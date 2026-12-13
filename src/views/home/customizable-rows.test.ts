// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { resolveDisplayRowTitles } from "./customizable-rows";

describe("resolveDisplayRowTitles", () => {
  const dict: Record<string, string> = {
    "Featured": "Featured",
    "nav.movies": "Movies",
    "nav.shows": "Shows",
    "Trending Series": "Trending Series",
  };
  const translate = (k: string) => dict[k] ?? k;

  it("disambiguates colliding movie/series row titles and keeps unique ones intact", () => {
    const map = resolveDisplayRowTitles(
      [
        { key: "featured-movie", type: "movie", name: "Featured" },
        { key: "featured-series", type: "series", name: "Featured" },
        { key: "trending-tv", type: "series", name: "Trending Series" },
      ],
      translate,
    );
    expect(map.get("featured-movie")).toBe("Featured · Movies");
    expect(map.get("featured-series")).toBe("Featured · Shows");
    expect(map.get("trending-tv")).toBe("Trending Series");
  });
});
