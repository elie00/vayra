import { simklRequest } from "./client";
import { simklTargetIds } from "./ids";
import type { SimklIds, SimklTarget } from "./types";

export async function addToHistory(target: SimklTarget): Promise<boolean> {
  const watchedAt = new Date().toISOString();
  try {
    if (target.kind === "movie") {
      const r = await simklRequest<{ added?: { movies?: number } }>("/sync/history", {
        method: "POST",
        body: { movies: [{ ids: target.ids, watched_at: watchedAt }] },
      });
      return (r?.added?.movies ?? 0) > 0;
    }
    if (target.kind === "episode") {
      const r = await simklRequest<{ added?: { episodes?: number; shows?: number } }>(
        "/sync/history",
        {
          method: "POST",
          body: {
            shows: [
              {
                ids: target.show.ids,
                seasons: [
                  {
                    number: target.season,
                    episodes: [{ number: target.number, watched_at: watchedAt }],
                  },
                ],
              },
            ],
          },
        },
      );
      return (r?.added?.episodes ?? r?.added?.shows ?? 0) > 0;
    }
    const r = await simklRequest<{ added?: { shows?: number } }>("/sync/history", {
      method: "POST",
      body: { shows: [{ ids: simklTargetIds(target), watched_at: watchedAt }] },
    });
    return (r?.added?.shows ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function markEpisodesWatched(
  show: SimklIds,
  season: number,
  episodes: number[],
): Promise<boolean> {
  if (episodes.length === 0) return false;
  const watchedAt = new Date().toISOString();
  try {
    await simklRequest("/sync/history", {
      method: "POST",
      body: {
        shows: [
          {
            ids: show,
            seasons: [
              {
                number: season,
                episodes: episodes.map((n) => ({ number: n, watched_at: watchedAt })),
              },
            ],
          },
        ],
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function unmarkEpisodeWatched(
  show: SimklIds,
  season: number,
  episode: number,
): Promise<boolean> {
  try {
    await simklRequest("/sync/history/remove", {
      method: "POST",
      body: {
        shows: [{ ids: show, seasons: [{ number: season, episodes: [{ number: episode }] }] }],
      },
    });
    return true;
  } catch {
    return false;
  }
}
