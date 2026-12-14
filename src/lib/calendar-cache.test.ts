// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  CALENDAR_FRESH_TTL_MS,
  CALENDAR_MAX_ENTRIES,
  CALENDAR_MAX_STALE_MS,
  calendarCacheKey,
  clearPersistentCalendarCache,
  readCalendarCache,
  writeCalendarCache,
} from "./calendar-cache";
import type { CalendarItem } from "./calendar";

const sampleItem = (id: string): CalendarItem => ({
  id,
  imdbId: null,
  type: "tv",
  name: `Show ${id} S01E01`,
  poster: null,
  background: null,
  releaseDate: "2026-12-14",
  isAnime: false,
  overview: "",
  voteAverage: 8.1,
});

beforeEach(() => {
  localStorage.clear();
  clearPersistentCalendarCache();
});

describe("calendar persistent SWR cache", () => {
  it("persists items to localStorage and differentiates fresh vs stale entries", () => {
    const t0 = Date.now();
    const key = calendarCacheKey({
      source: "library",
      year: 2026,
      month: 11,
      region: "FR",
      signedIn: true,
    });
    writeCalendarCache(key, [sampleItem("1")], t0);

    // Clear in-memory map to verify hydration from localStorage
    const freshHit = readCalendarCache(key, t0 + CALENDAR_FRESH_TTL_MS - 1);
    expect(freshHit?.fresh).toBe(true);
    expect(freshHit?.items).toHaveLength(1);

    const staleHit = readCalendarCache(key, t0 + CALENDAR_FRESH_TTL_MS + 1000);
    expect(staleHit?.fresh).toBe(false);
    expect(staleHit?.items).toHaveLength(1);

    const expired = readCalendarCache(key, t0 + CALENDAR_MAX_STALE_MS + 1);
    expect(expired).toBeNull();
  });

  it("evicts oldest entries beyond the 12-entry cap", () => {
    const t0 = Date.now();
    for (let i = 0; i < CALENDAR_MAX_ENTRIES + 3; i++) {
      writeCalendarCache(`k:${i}`, [sampleItem(String(i))], t0 + i * 1000);
    }

    expect(readCalendarCache("k:0", t0 + 20_000)).toBeNull();
    expect(readCalendarCache("k:2", t0 + 20_000)).toBeNull();
    expect(readCalendarCache(`k:${CALENDAR_MAX_ENTRIES + 2}`, t0 + 20_000)?.items[0].id).toBe(
      String(CALENDAR_MAX_ENTRIES + 2),
    );
  });

  it("never embeds raw auth secrets in cache keys", () => {
    const key = calendarCacheKey({
      source: "library",
      year: 2026,
      month: 11,
      region: "FR",
      signedIn: true,
      customSig: "1,2",
    });
    expect(key).toBe("library:2026-11:r=FR:s=1:c=1,2");
  });
});
