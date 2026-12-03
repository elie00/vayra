import type { LocalEntry } from "@/lib/local-library";
import { formatPlayerTitleInfo } from "@/lib/player/episode-display";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";

export function episodeLabel(e: LocalEntry): string | null {
  if (e.type === "show" && e.season != null && e.episode != null) {
    return `S${String(e.season).padStart(2, "0")}E${String(e.episode).padStart(2, "0")}`;
  }
  return null;
}

export function localPlayerSrc(entry: LocalEntry): PlayerSrc {
  const epLabel = episodeLabel(entry);
  const ep: PlayEpisode | undefined = epLabel
    ? { season: entry.season as number, episode: entry.episode as number, imdbId: entry.imdbId ?? undefined }
    : undefined;
  return {
    localLibraryEntryId: entry.id,
    meta: {
      id: entry.imdbId ?? `local:${entry.id}`,
      type: entry.type === "show" ? "series" : "movie",
      name: entry.title,
      poster: entry.poster ?? undefined,
      releaseInfo: entry.year ? String(entry.year) : undefined,
    },
    imdbId: entry.imdbId ?? undefined,
    episode: ep,
    url: entry.path,
    ...formatPlayerTitleInfo(entry.title, entry.year ? String(entry.year) : entry.filename, ep),
    notWebReady: true,
  };
}
