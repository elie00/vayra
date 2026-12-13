import { describe, expect, it } from "vitest";
import type { BrowseCatalog } from "@/lib/catalog-browse";
import {
  CANONICAL_CATEGORIES,
  isAdultCatalog,
  localizeCatalogTitle,
  normalizeCatalogCategory,
} from "./catalog-categories";
import { filterAndGroupCatalogs } from "./use-catalog-list";

function makeCat(overrides: Partial<BrowseCatalog> = {}): BrowseCatalog {
  return {
    key: "addon-movie-top",
    addonName: "Cinemeta",
    base: "https://v3-cinemeta.strem.io",
    type: "movie",
    id: "top",
    name: "Top Movies",
    genreExtra: null,
    genres: [],
    ...overrides,
  };
}

describe("catalog-categories", () => {
  it("normalizes casing duplicates like anime/Anime and collapses raw provider types cleanly", () => {
    const animeLower = makeCat({ key: "k1", addonName: "Kitsu", type: "anime", name: "Trending" });
    const animeUpper = makeCat({ key: "k2", addonName: "Anime Kitsu", type: "Anime", name: "Top" });
    const brandOnly = makeCat({ key: "n1", addonName: "Streaming", type: "Netflix", name: "Featured" });
    const rawScraper = makeCat({ key: "w1", addonName: "Wecima", type: "wecima", name: "Latest Movies" });
    const channels = makeCat({ key: "c1", addonName: "IPTV", type: "Channels", name: "USA" });
    const adult = makeCat({ key: "a1", addonName: "Adult Addon", type: "Adult", name: "XXX" });

    expect(normalizeCatalogCategory(animeLower)).toBe("anime");
    expect(normalizeCatalogCategory(animeUpper)).toBe("anime");
    expect(normalizeCatalogCategory(brandOnly)).toBeNull();
    expect(normalizeCatalogCategory(rawScraper)).toBe("movie");
    expect(normalizeCatalogCategory(channels)).toBe("tv");
    expect(isAdultCatalog(adult)).toBe(true);

    const res = filterAndGroupCatalogs(
      [animeLower, animeUpper, brandOnly, rawScraper, channels, adult],
      { query: "", typeFilter: "all", addonFilter: "all" },
      [],
      [],
      { hideAdult: true },
    );

    expect(res.types).toEqual(["movie", "anime", "tv"]);
    expect(res.types.every((ty) => CANONICAL_CATEGORIES.includes(ty))).toBe(true);
    expect(res.filtered.some((c) => c.key === "a1")).toBe(false);
    // Non-standard brand types stay visible under "all" even without spawning raw pills.
    expect(res.filtered.some((c) => c.key === "n1")).toBe(true);
  });

  it("localizes standard English catalog titles through the translator function", () => {
    const dict: Record<string, string> = {
      "Popular Movies": "Films populaires",
      "Top Airing": "Diffusion en cours",
      Trending: "Tendances",
    };
    const t = (k: string) => dict[k] ?? k;

    expect(localizeCatalogTitle("popular movies", t)).toBe("Films populaires");
    expect(localizeCatalogTitle("Top Airing", t)).toBe("Diffusion en cours");
    expect(localizeCatalogTitle("Trending", t)).toBe("Tendances");
    expect(localizeCatalogTitle("Custom Studio Picks", t)).toBe("Custom Studio Picks");
  });
});
