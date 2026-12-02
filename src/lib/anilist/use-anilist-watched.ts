import { useAnilist } from "@/lib/anilist/provider";
import { fetchListEntry } from "@/lib/anilist/mutations";
import { resolveAnilistMediaId } from "@/lib/anilist/sync";
import { useAnimeTrackerWatched, type TrackerWatchedState } from "@/lib/tracker-watched-hook";
import type { KitsuEpisode } from "@/lib/providers/kitsu";

export type AnilistWatched = TrackerWatchedState;

export function useAnilistWatched(harborId: string, episodes: KitsuEpisode[]): AnilistWatched {
  const { isConnected } = useAnilist();
  return useAnimeTrackerWatched({
    harborId,
    episodes,
    isConnected,
    resolveId: resolveAnilistMediaId,
    fetchProgress: async (mediaId) => {
      const info = await fetchListEntry(mediaId);
      if (!info?.entry) return null;
      return {
        completed: info.entry.status === "COMPLETED",
        progress: info.entry.progress,
      };
    },
  });
}
