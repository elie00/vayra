import { describe, expect, it } from "vitest";
import type { LibraryItem } from "@/lib/stremio";
import {
  computeProfileMetrics,
  computeRankProgress,
  computeWatchStreaks,
} from "./profile-metrics";

const DAY = 24 * 60 * 60 * 1000;

function makeItem(overrides: Partial<LibraryItem> = {}): LibraryItem {
  return {
    _id: "tt0000001",
    name: "Sample Movie",
    type: "movie",
    poster: "",
    removed: false,
    temp: false,
    _ctime: "2026-12-01T10:00:00.000Z",
    _mtime: "2026-12-10T10:00:00.000Z",
    state: {
      lastWatched: "2026-12-10T10:00:00.000Z",
      timeWatched: 7200,
      timeOffset: 0,
      overallTimeWatched: 7200,
      timesWatched: 1,
      flaggedWatched: 1,
      duration: 7200,
      video_id: "",
      watched: "",
      noNotif: false,
    },
    ...overrides,
  };
}

describe("computeRankProgress", () => {
  it("maps watched counts to cinephile rank tiers and progress percentage", () => {
    expect(computeRankProgress(0)).toEqual({
      tierKey: "Viewer",
      currentTarget: 0,
      nextTarget: 5,
      remainingToNext: 5,
      progressPct: 0,
    });
    expect(computeRankProgress(12)).toEqual({
      tierKey: "Cinephile",
      currentTarget: 5,
      nextTarget: 20,
      remainingToNext: 8,
      progressPct: 47,
    });
    expect(computeRankProgress(110)).toEqual({
      tierKey: "Legend",
      currentTarget: 100,
      nextTarget: null,
      remainingToNext: 0,
      progressPct: 100,
    });
  });
});

describe("computeWatchStreaks", () => {
  it("computes consecutive active days ending today or yesterday alongside all-time best", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    const timestamps = [
      now - 15 * DAY,
      now - 14 * DAY,
      now - 13 * DAY,
      now - 12 * DAY,
      now - 2 * DAY,
      now - 1 * DAY,
      now,
    ];
    expect(computeWatchStreaks(timestamps, now)).toEqual({
      currentStreakDays: 3,
      bestStreakDays: 4,
    });
  });

  it("returns zero current streak when activity stopped two or more days ago", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    expect(computeWatchStreaks([now - 3 * DAY, now - 2 * DAY], now)).toEqual({
      currentStreakDays: 0,
      bestStreakDays: 2,
    });
    expect(computeWatchStreaks([], now)).toEqual({
      currentStreakDays: 0,
      bestStreakDays: 0,
    });
  });
});

describe("computeProfileMetrics", () => {
  it("derives honest KPIs and unlocked showcase milestones from library + playback entries", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    const items = Array.from({ length: 10 }, (_, idx) =>
      makeItem({
        _id: `tt00000${idx}`,
        name: `Film ${idx}`,
        type: idx < 5 ? "movie" : "series",
        state: {
          ...makeItem().state,
          lastWatched: new Date(now - idx * DAY).toISOString(),
          duration: 18_000,
          timeWatched: 18_000,
          flaggedWatched: 1,
          timesWatched: 1,
        },
      }),
    );

    const metrics = computeProfileMetrics({
      items,
      playbackHistory: [{ savedAt: now }],
      favoritesCount: 4,
      now,
    });

    expect(metrics.watchedCount).toBe(10);
    expect(metrics.watchHours).toBe(50);
    expect(metrics.rank.tierKey).toBe("Cinephile");
    expect(metrics.currentStreakDays).toBe(10);
    expect(metrics.bestStreakDays).toBe(10);
    expect(metrics.weeklyAverageHours).toBe(12.5);
    expect(metrics.milestones.map((m) => m.id)).toEqual([
      "first_screening",
      "ten_titles",
      "fifty_hours",
      "seven_day_streak",
      "curated_favorites",
      "series_finisher",
    ]);
  });
});
