import { kitsuToAnilist } from "@/lib/providers/anime-mapping";
import { createAnimeSyncEngine, type AnimeSyncEvent } from "@/lib/tracker-shared";
import { AnilistApiError, anilistRequest } from "./client";
import { isAuthenticated } from "./session";

export type SyncEvent = AnimeSyncEvent;

function leadingInt(value: string): number | null {
  const n = Number(value.split(":")[0]);
  return Number.isFinite(n) ? n : null;
}

const MAL_QUERY = `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id } }`;

async function malToAnilist(idMal: number): Promise<number | null> {
  try {
    const data = await anilistRequest<{ Media: { id: number } | null }>(MAL_QUERY, { idMal });
    return data?.Media?.id ?? null;
  } catch {
    return null;
  }
}

export async function resolveAnilistMediaId(harborId: string): Promise<number | null> {
  if (harborId.startsWith("anilist:")) return leadingInt(harborId.slice(8));
  if (harborId.startsWith("kitsu:")) {
    const k = leadingInt(harborId.slice(6));
    return k != null ? kitsuToAnilist(k) : null;
  }
  if (harborId.startsWith("mal:")) {
    const m = leadingInt(harborId.slice(4));
    return m != null ? malToAnilist(m) : null;
  }
  return null;
}

const ENTRY_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    episodes
    mediaListEntry { id progress status }
  }
}`;

const SAVE_MUTATION = `mutation ($mediaId: Int, $progress: Int, $status: MediaListStatus) {
  SaveMediaListEntry(mediaId: $mediaId, progress: $progress, status: $status) {
    id
    progress
    status
  }
}`;

const SAVE_STATUS_MUTATION = `mutation ($mediaId: Int, $status: MediaListStatus) {
  SaveMediaListEntry(mediaId: $mediaId, status: $status) {
    id
    status
  }
}`;

type EntryResponse = {
  Media: {
    id: number;
    episodes: number | null;
    mediaListEntry: { id: number; progress: number; status: string } | null;
  } | null;
};

type SaveResponse = {
  SaveMediaListEntry: { id: number; progress: number; status: string } | null;
};

const engine = createAnimeSyncEngine<number>({
  sentKeyBase: "harbor.anilist.synced.v1",
  isAuthenticated,
  resolveId: resolveAnilistMediaId,
  fetchEntry: async (mediaId) => {
    const cur = await anilistRequest<EntryResponse>(ENTRY_QUERY, { id: mediaId });
    const media = cur?.Media;
    if (!media) return null;
    const entry = media.mediaListEntry;
    return {
      total: media.episodes ?? 0,
      currentProgress: entry?.progress ?? 0,
      hasEntry: !!entry,
      isPlanning: entry?.status === "PLANNING",
    };
  },
  setWatching: async (mediaId) => {
    await anilistRequest<{ SaveMediaListEntry: { id: number } | null }>(SAVE_STATUS_MUTATION, {
      mediaId,
      status: "CURRENT",
    });
  },
  saveProgress: async (mediaId, ep, completed) => {
    const saved = await anilistRequest<SaveResponse>(SAVE_MUTATION, {
      mediaId,
      progress: ep,
      status: completed ? "COMPLETED" : "CURRENT",
    });
    return saved?.SaveMediaListEntry?.progress === ep;
  },
  isAuthError: (e) => e instanceof AnilistApiError && e.status === 401,
  unconfirmedMessage: "AniList did not confirm the update.",
  unreachableMessage: "Couldn't reach AniList.",
});

export const { subscribeSync, getLastSync, resetForProfile } = engine;
export const markAnimeWatching = engine.markWatching;
export const syncAnimeProgress = engine.syncProgress;
