import { useEffect, useRef, useState } from "react";
import type { KitsuEpisode } from "@/lib/providers/kitsu";

export type TrackerWatchedState = { watchedKeys: Set<string>; completed: boolean };

const EMPTY_WATCHED: TrackerWatchedState = { watchedKeys: new Set(), completed: false };

export function useAnimeTrackerWatched<Id>({
  harborId,
  episodes,
  isConnected,
  resolveId,
  fetchProgress,
}: {
  harborId: string;
  episodes: KitsuEpisode[];
  isConnected: boolean;
  resolveId: (harborId: string) => Promise<Id | null>;
  fetchProgress: (id: Id) => Promise<{ completed: boolean; progress: number } | null>;
}): TrackerWatchedState {
  const [result, setResult] = useState<TrackerWatchedState>(EMPTY_WATCHED);
  const fnsRef = useRef({ resolveId, fetchProgress });
  fnsRef.current = { resolveId, fetchProgress };

  useEffect(() => {
    setResult(EMPTY_WATCHED);
    if (!isConnected || !harborId) return;
    let cancelled = false;
    void (async () => {
      try {
        const id = await fnsRef.current.resolveId(harborId);
        if (cancelled || id == null) return;
        const entry = await fnsRef.current.fetchProgress(id);
        if (cancelled || !entry) return;
        const sorted = [...episodes].sort(
          (a, b) => (a.seasonNumber || 1) - (b.seasonNumber || 1) || a.number - b.number,
        );
        const total = sorted.length;
        const watchedCount = entry.completed
          ? total
          : Math.max(0, Math.min(entry.progress, total));
        const watchedKeys = new Set<string>();
        for (let i = 0; i < watchedCount; i++) {
          const ep = sorted[i];
          watchedKeys.add(`${ep.seasonNumber || 1}:${ep.number}`);
        }
        const completed = entry.completed || (total <= 1 && entry.progress >= 1);
        setResult({ watchedKeys, completed });
      } catch {
        return;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [harborId, isConnected, episodes]);

  return result;
}
