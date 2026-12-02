import { createAnimeSyncEngine, type AnimeSyncEvent } from "@/lib/tracker-shared";
import { malRequest, MalApiError } from "./client";
import { resolveMalMediaId } from "./mutations";
import { isAuthenticated } from "./session";

export type SyncEvent = AnimeSyncEvent;

type EntryResponse = {
  num_episodes: number | null;
  my_list_status: { num_episodes_watched: number; status: string } | null;
};

const engine = createAnimeSyncEngine<number>({
  sentKeyBase: "harbor.mal.synced.v1",
  isAuthenticated,
  resolveId: resolveMalMediaId,
  fetchEntry: async (malId) => {
    const cur = await malRequest<EntryResponse>(`/anime/${malId}?fields=num_episodes,my_list_status`);
    if (!cur) return null;
    const entry = cur.my_list_status;
    return {
      total: cur.num_episodes ?? 0,
      currentProgress: entry?.num_episodes_watched ?? 0,
      hasEntry: !!entry,
      isPlanning: entry?.status === "plan_to_watch",
    };
  },
  setWatching: async (malId) => {
    await malRequest(`/anime/${malId}/my_list_status`, {
      method: "PATCH",
      body: new URLSearchParams({ status: "watching" }),
    });
  },
  saveProgress: async (malId, ep, completed) => {
    const saved = await malRequest<{ num_episodes_watched: number }>(
      `/anime/${malId}/my_list_status`,
      {
        method: "PATCH",
        body: new URLSearchParams({
          num_watched_episodes: String(ep),
          status: completed ? "completed" : "watching",
        }),
      },
    );
    return saved?.num_episodes_watched === ep;
  },
  isAuthError: (e) => e instanceof MalApiError && e.status === 401,
  unconfirmedMessage: "MAL did not confirm the update.",
  unreachableMessage: "Couldn't reach MyAnimeList.",
});

export const { subscribeSync, getLastSync, resetForProfile } = engine;
export const markMalWatching = engine.markWatching;
export const syncMalProgress = engine.syncProgress;
