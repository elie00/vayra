import type { LocalCwEntry } from "@/lib/local-cw";
import type { LibraryItem } from "@/lib/stremio";

const FINISHED_RATIO = 0.9;

export function localCwToLibraryItem(e: LocalCwEntry): LibraryItem {
  const defaultVid =
    e.season != null && e.episode != null
      ? e.id.startsWith("kitsu:")
        ? `${e.id}:${e.episode}`
        : `${e.id}:${e.season}:${e.episode}`
      : undefined;
  const stamp = new Date(e.t).toISOString();
  return {
    _id: e.id,
    type: e.type,
    name: e.name,
    poster: e.poster,
    background: e.background,
    isAnime: e.isAnime,
    state: {
      timeOffset: e.positionMs,
      duration: e.durationMs,
      season: e.season,
      episode: e.episode,
      video_id: e.videoId ?? defaultVid,
      flaggedWatched:
        e.finished || (e.durationMs > 0 && e.positionMs / e.durationMs >= FINISHED_RATIO) ? 1 : 0,
      lastWatched: stamp,
    },
    removed: false,
    temp: false,
    _ctime: stamp,
    _mtime: stamp,
    local: true,
  };
}
