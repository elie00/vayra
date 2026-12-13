import type { LibraryItem } from "@/lib/stremio";
import { computeLibraryStats } from "../stats-compute";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 28 * DAY_MS;

export type CinephileTierKey = "Viewer" | "Cinephile" | "Curator" | "Archivist" | "Legend";

export type ProfileRankProgress = {
  tierKey: CinephileTierKey;
  currentTarget: number;
  nextTarget: number | null;
  remainingToNext: number;
  progressPct: number;
};

export type ShowcaseMilestoneId =
  | "first_screening"
  | "ten_titles"
  | "fifty_hours"
  | "seven_day_streak"
  | "curated_favorites"
  | "series_finisher";

export type ShowcaseMilestone = {
  id: ShowcaseMilestoneId;
  titleKey: string;
  subtitleKey: string;
};

export type ActivityTimestampSource = {
  savedAt: number;
};

export type ProfileMetrics = {
  rank: ProfileRankProgress;
  watchHours: number;
  watchedCount: number;
  inProgressCount: number;
  weeklyAverageHours: number;
  activeLast30: number;
  currentStreakDays: number;
  bestStreakDays: number;
  lastActiveAt: number | null;
  milestones: ShowcaseMilestone[];
};

const TIERS: Array<{ tierKey: CinephileTierKey; minWatched: number }> = [
  { tierKey: "Viewer", minWatched: 0 },
  { tierKey: "Cinephile", minWatched: 5 },
  { tierKey: "Curator", minWatched: 20 },
  { tierKey: "Archivist", minWatched: 50 },
  { tierKey: "Legend", minWatched: 100 },
];

export function computeRankProgress(watchedCount: number): ProfileRankProgress {
  let idx = 0;
  for (let i = 0; i < TIERS.length; i++) {
    if (watchedCount >= TIERS[i].minWatched) idx = i;
  }
  const current = TIERS[idx];
  const next = TIERS[idx + 1] ?? null;
  if (!next) {
    return {
      tierKey: current.tierKey,
      currentTarget: current.minWatched,
      nextTarget: null,
      remainingToNext: 0,
      progressPct: 100,
    };
  }
  const span = next.minWatched - current.minWatched;
  const doneInTier = Math.max(0, watchedCount - current.minWatched);
  const progressPct = Math.min(100, Math.round((doneInTier / span) * 100));
  return {
    tierKey: current.tierKey,
    currentTarget: current.minWatched,
    nextTarget: next.minWatched,
    remainingToNext: Math.max(0, next.minWatched - watchedCount),
    progressPct,
  };
}

function localDayKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayIndexFromKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function computeWatchStreaks(
  timestamps: number[],
  now: number,
): { currentStreakDays: number; bestStreakDays: number } {
  const validDays = new Set<number>();
  for (const ts of timestamps) {
    if (!Number.isFinite(ts) || ts <= 0) continue;
    validDays.add(dayIndexFromKey(localDayKey(ts)));
  }
  if (validDays.size === 0) {
    return { currentStreakDays: 0, bestStreakDays: 0 };
  }

  const sorted = [...validDays].sort((a, b) => a - b);
  let best = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1] + 1) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 1;
    }
  }

  const todayIdx = dayIndexFromKey(localDayKey(now));
  const latestDay = sorted[sorted.length - 1];
  let current = 0;
  if (latestDay === todayIdx || latestDay === todayIdx - 1) {
    current = 1;
    for (let i = sorted.length - 2; i >= 0; i--) {
      if (sorted[i] === sorted[i + 1] - 1) {
        current += 1;
      } else {
        break;
      }
    }
  }

  return { currentStreakDays: current, bestStreakDays: best };
}

function itemLastTs(item: LibraryItem): number {
  const a = Date.parse(item.state?.lastWatched ?? "");
  if (!Number.isNaN(a)) return a;
  const b = Date.parse(item._mtime ?? "");
  return Number.isNaN(b) ? 0 : b;
}

export function computeProfileMetrics({
  items,
  playbackHistory,
  favoritesCount,
  now = Date.now(),
}: {
  items: LibraryItem[];
  playbackHistory: ActivityTimestampSource[];
  favoritesCount: number;
  now?: number;
}): ProfileMetrics {
  const stats = computeLibraryStats(items, now);
  const rank = computeRankProgress(stats.watched);

  const activityTimestamps: number[] = [];
  let recentSeconds28d = 0;

  for (const item of items) {
    if (item.removed && !item.temp) continue;
    const ts = itemLastTs(item);
    if (ts > 0) activityTimestamps.push(ts);
    if (ts >= now - MONTH_MS) {
      const done = (item.state?.flaggedWatched ?? 0) > 0;
      const duration = item.state?.duration ?? 0;
      const offset = item.state?.timeOffset ?? 0;
      recentSeconds28d += Math.max(0, done ? (duration > 0 ? duration : offset) : offset);
    }
  }

  for (const entry of playbackHistory) {
    if (entry.savedAt > 0) activityTimestamps.push(entry.savedAt);
  }

  const { currentStreakDays, bestStreakDays } = computeWatchStreaks(activityTimestamps, now);
  const lastActiveAt =
    activityTimestamps.length > 0 ? Math.max(...activityTimestamps) : null;

  const weeklyAverageHours = Number((recentSeconds28d / 3600 / 4).toFixed(1));

  const milestones: ShowcaseMilestone[] = [];
  if (stats.watched >= 1) {
    milestones.push({
      id: "first_screening",
      titleKey: "First screening",
      subtitleKey: "Milestone",
    });
  }
  if (stats.watched >= 10) {
    milestones.push({
      id: "ten_titles",
      titleKey: "10 titles club",
      subtitleKey: "Milestone",
    });
  }
  if (stats.estimatedHours >= 50) {
    milestones.push({
      id: "fifty_hours",
      titleKey: "50h of cinema",
      subtitleKey: "Milestone",
    });
  }
  if (bestStreakDays >= 7) {
    milestones.push({
      id: "seven_day_streak",
      titleKey: "7-day streak",
      subtitleKey: "Streak",
    });
  }
  if (favoritesCount >= 3) {
    milestones.push({
      id: "curated_favorites",
      titleKey: "Curated taste",
      subtitleKey: "Favorites",
    });
  }
  if (stats.series + stats.anime >= 5) {
    milestones.push({
      id: "series_finisher",
      titleKey: "Series regular",
      subtitleKey: "Series",
    });
  }

  return {
    rank,
    watchHours: stats.estimatedHours,
    watchedCount: stats.watched,
    inProgressCount: stats.inProgress,
    weeklyAverageHours,
    activeLast30: stats.activeLast30,
    currentStreakDays,
    bestStreakDays,
    lastActiveAt,
    milestones,
  };
}
