import { useMal } from "@/lib/mal/provider";
import { fetchListEntry, resolveMalMediaId } from "@/lib/mal/mutations";
import { useAnimeTrackerWatched, type TrackerWatchedState } from "@/lib/tracker-watched-hook";
import type { KitsuEpisode } from "@/lib/providers/kitsu";

export type MalWatched = TrackerWatchedState;

export function useMalWatched(harborId: string, episodes: KitsuEpisode[]): MalWatched {
  const { isConnected } = useMal();
  return useAnimeTrackerWatched({
    harborId,
    episodes,
    isConnected,
    resolveId: resolveMalMediaId,
    fetchProgress: async (malId) => {
      const info = await fetchListEntry(malId);
      if (!info?.entry) return null;
      return {
        completed: info.entry.status === "completed",
        progress: info.entry.numEpisodesWatched,
      };
    },
  });
}
