import type { BrowseCatalog } from "@/lib/catalog-browse";

export type CanonicalCatalogCategory = "movie" | "series" | "anime" | "tv";

export const CANONICAL_CATEGORIES: readonly CanonicalCatalogCategory[] = [
  "movie",
  "series",
  "anime",
  "tv",
];

export const CATEGORY_LABEL_KEYS: Record<CanonicalCatalogCategory, string> = {
  movie: "Movies",
  series: "Series",
  anime: "Anime",
  tv: "TV",
};

const ADULT_RX = /\b(adult|18\+|xxx|hentai|nsfw|erotic|porn)\b/i;

export function isAdultCatalog(
  cat: Pick<BrowseCatalog, "type" | "name" | "id" | "addonName">,
): boolean {
  const haystack = `${cat.type} ${cat.name} ${cat.id} ${cat.addonName}`;
  return ADULT_RX.test(haystack);
}

/**
 * Collapses noisy third-party addon catalog `type` strings (e.g. "Netflix", "wecima",
 * "Anime"/"anime", "Channels", "Kids") into at most 4 clean media categories.
 */
export function normalizeCatalogCategory(
  cat: Pick<BrowseCatalog, "type" | "name" | "addonName">,
): CanonicalCatalogCategory | null {
  const rawType = cat.type.trim().toLowerCase();
  const addonLower = cat.addonName.trim().toLowerCase();
  const nameLower = cat.name.trim().toLowerCase();

  if (/\b(anime|kitsu|anilist|mal)\b/i.test(rawType) || /\b(anime|kitsu|anilist)\b/i.test(addonLower)) {
    return "anime";
  }
  if (/^(tv|channel|channels|live|iptv|radio)$/i.test(rawType) || /\b(channels?|iptv|live tv)\b/i.test(rawType)) {
    return "tv";
  }
  if (/^(series|tv\s*shows?|shows?|kdrama|drama)$/i.test(rawType)) {
    return "series";
  }
  if (/^(movie|movies|film|films|cinema)$/i.test(rawType)) {
    return "movie";
  }

  // Fallback inspection on catalog title for brand-typed addons (e.g. type="Netflix").
  if (/\b(anime)\b/i.test(nameLower)) return "anime";
  if (/\b(channels?|live|tv)\b/i.test(nameLower) && !/\btv\s*shows?\b/i.test(nameLower)) return "tv";
  if (/\b(series|shows?|tv\s*shows?|episodes?)\b/i.test(nameLower)) return "series";
  if (/\b(movies?|films?|cinema)\b/i.test(nameLower)) return "movie";

  return null;
}

const KNOWN_CATALOG_TITLE_KEYS: Record<string, string> = {
  popular: "Popular",
  top: "Top",
  featured: "Featured",
  trending: "Trending",
  new: "New",
  latest: "Latest",
  "top rated": "Top Rated",
  "now playing": "Now Playing",
  upcoming: "Upcoming",
  "most popular": "Most Popular",
  "top airing": "Top Airing",
  "popular movies": "Popular Movies",
  "popular series": "Popular Series",
  "trending movies": "Trending Movies",
  "trending series": "Trending Series",
  "top movies": "Top Movies",
  "top series": "Top Series",
};

/** Translates standard English addon catalog names when known, preserving custom titles. */
export function localizeCatalogTitle(name: string, t: (key: string) => string): string {
  const trimmed = name.trim();
  const key = KNOWN_CATALOG_TITLE_KEYS[trimmed.toLowerCase()];
  return key ? t(key) : name;
}
