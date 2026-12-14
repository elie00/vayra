// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearJikanCacheForTest } from "@/lib/providers/jikan";
import {
  clearAnimeShelvesCacheForTest,
  fetchAllAnimeShelves,
  peekAnimeShelf,
} from "./anime-shelves";
import * as client from "./client";
import type { AnilistMedia } from "./types";

function makeMedia(id: number, malId: number, english: string): AnilistMedia {
  return {
    id,
    idMal: malId,
    title: {
      romaji: english,
      english,
      native: english,
      userPreferred: english,
    },
    coverImage: {
      extraLarge: `https://img.example/${id}.jpg`,
      large: null,
      medium: null,
    },
    bannerImage: `https://img.example/${id}-banner.jpg`,
    format: "TV",
    episodes: 12,
    averageScore: 84,
    seasonYear: 2024,
    countryOfOrigin: "JP",
    description: "Test description.",
  };
}

describe("anilist batched anime shelves", () => {
  beforeEach(() => {
    localStorage.clear();
    clearAnimeShelvesCacheForTest();
    clearJikanCacheForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAnimeShelvesCacheForTest();
    clearJikanCacheForTest();
  });

  it("loads all 20 anime shelves in at most 4 batched requests, persists cache, and serves instant fresh hits", async () => {
    const spy = vi.spyOn(client, "anilistRequest").mockImplementation(async (query) => {
      const out: Record<string, { media: AnilistMedia[] }> = {};
      const aliasMatches = query.matchAll(/\b(s_[a-z0-9_]+)\s*:\s*Page/g);
      let idx = 1;
      for (const m of aliasMatches) {
        const alias = m[1];
        out[alias] = {
          media: [
            makeMedia(idx * 100 + 1, idx * 100 + 10, `Show ${alias} Season 1`),
            makeMedia(idx * 100 + 2, idx * 100 + 11, `Show ${alias} Season 2`),
            makeMedia(idx * 100 + 3, idx * 100 + 12, `Second ${alias}`),
          ],
        };
        idx += 1;
      }
      return out as never;
    });

    const partials: Array<Record<string, unknown>> = [];
    const all = await fetchAllAnimeShelves((p) => partials.push(p));

    expect(spy).toHaveBeenCalledTimes(4);
    expect(partials.length).toBeGreaterThan(0);
    expect(Object.keys(all)).toHaveLength(20);
    // Dedupes Season 1 / Season 2 by franchise key and keeps mal: ID + malId.
    expect(all["airing"]?.map((m) => m.id)).toEqual(["mal:110", "mal:112"]);
    expect(all["airing"]?.[0]?.malId).toBe(110);

    const peek = peekAnimeShelf("genre-horror");
    expect(peek?.fresh).toBe(true);
    expect(peek?.metas).toHaveLength(2);

    // Subsequent call uses fresh cache with zero network requests.
    const cached = await fetchAllAnimeShelves();
    expect(spy).toHaveBeenCalledTimes(4);
    expect(Object.keys(cached)).toHaveLength(20);
  });

  it("reuses cached ARM kitsu IDs from harbor.armcache when mapping AniList shelves", async () => {
    localStorage.setItem(
      "harbor.armcache",
      JSON.stringify({
        110: { kitsu: 4444, t: Date.now() },
      }),
    );

    vi.spyOn(client, "anilistRequest").mockImplementation(async (query) => {
      const out: Record<string, { media: AnilistMedia[] }> = {};
      const aliasMatches = query.matchAll(/\b(s_[a-z0-9_]+)\s*:\s*Page/g);
      let idx = 1;
      for (const m of aliasMatches) {
        const alias = m[1];
        out[alias] = {
          media: [makeMedia(idx * 100 + 1, idx === 1 ? 110 : idx * 100 + 10, `Title ${alias}`)],
        };
        idx += 1;
      }
      return out as never;
    });

    const all = await fetchAllAnimeShelves();
    expect(all["airing"]?.[0]?.id).toBe("kitsu:4444");
    expect(all["airing"]?.[0]?.malId).toBe(110);
  });
});
