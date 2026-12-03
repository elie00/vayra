import type { PlayEpisode } from "@/lib/view";

export type ParsedEpisodeSubtitleMeta = {
  season?: number;
  episode?: number;
  name?: string;
};

const EP_SUBTITLE_RX = /^\s*S(\d+)(?:\s*[·\-:]\s*|\s*)E(\d+)(?:\s*[·\-:]\s*(.+))?\s*$/i;

/** Parses `"S2 · E05 · Episode title"` subtitle metadata saved by download/playback records. */
export function parseEpisodeSubtitleMeta(
  subtitle?: string | null,
): ParsedEpisodeSubtitleMeta | null {
  if (!subtitle) return null;
  const match = EP_SUBTITLE_RX.exec(subtitle);
  if (!match) return null;
  const season = Number.parseInt(match[1], 10);
  const episode = Number.parseInt(match[2], 10);
  const name = match[3]?.trim() || undefined;
  return {
    season: Number.isFinite(season) ? season : undefined,
    episode: Number.isFinite(episode) ? episode : undefined,
    name,
  };
}

/**
 * Formats primary/secondary title lines for the player header.
 * For series/anime episodes, displays `"S{season} · E{episode} · {episodeName}"` (without the bare show/season title).
 */
export function formatPlayerTitleInfo(
  title: string,
  subtitle: string | undefined,
  episode?: PlayEpisode | null,
): { title: string; subtitle?: string } {
  if (!episode) return { title, subtitle };
  const season = episode.imdbSeason ?? episode.season;
  const epNum = episode.imdbEpisode ?? episode.episode;
  const code = `S${season} · E${String(epNum).padStart(2, "0")}`;
  const epName = episode.name?.trim();
  return {
    title: epName ? `${code} · ${epName}` : code,
    subtitle: undefined,
  };
}
