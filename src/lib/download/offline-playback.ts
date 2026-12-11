import { invoke } from "@tauri-apps/api/core";
import type { Meta } from "@/lib/cinemeta";
import { formatPlayerTitleInfo, parseEpisodeSubtitleMeta } from "@/lib/player/episode-display";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import type { DownloadItem } from "./downloads-store";

export function completedDownloadFor(items: DownloadItem[], metaId: string, episode?: PlayEpisode): DownloadItem | undefined {
  return items.find((d) => d.metaId === metaId && d.status === "done" && d.receivedBytes > 0 &&
    (episode ? d.season === episode.season && d.episode === episode.episode : d.season == null && d.episode == null));
}
export async function validatedDownloadSource(item: DownloadItem, meta?: Meta, episode?: PlayEpisode): Promise<PlayerSrc | null> {
  if (item.status !== "done" || item.path.endsWith(".part") || item.receivedBytes <= 0) return null;
  const expectedBytes = item.totalBytes ?? item.receivedBytes;
  if (expectedBytes !== item.receivedBytes) return null;
  const valid = await invoke<boolean>("download_file_valid", { path: item.path, expectedBytes, stamp: item.receipt?.file ?? null }).catch(() => false);
  if (!valid) return null;
  const parsedSub = parseEpisodeSubtitleMeta(item.subtitle);
  const baseEpisode: PlayEpisode | undefined =
    episode ??
    (item.season != null && item.episode != null
      ? { season: item.season, episode: item.episode }
      : undefined);
  const resolvedEpisode: PlayEpisode | undefined = baseEpisode
    ? {
        ...baseEpisode,
        name: baseEpisode.name || parsedSub?.name,
        imdbSeason:
          baseEpisode.imdbSeason ??
          (parsedSub?.season != null && parsedSub.season !== baseEpisode.season
            ? parsedSub.season
            : undefined),
        imdbEpisode:
          baseEpisode.imdbEpisode ??
          (parsedSub?.episode != null && parsedSub.episode !== baseEpisode.episode
            ? parsedSub.episode
            : undefined),
      }
    : undefined;
  const resolvedMeta =
    meta ?? {
      id: item.metaId,
      name: item.title,
      type: resolvedEpisode == null ? "movie" : "series",
      poster: item.poster ?? undefined,
    };
  return {
    meta: resolvedMeta,
    episode: resolvedEpisode,
    url: item.path,
    ...formatPlayerTitleInfo(item.title, item.subtitle ?? undefined, resolvedEpisode),
    notWebReady: true,
    resume: true,
  };
}
