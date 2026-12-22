import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { isHiddenByLifecycle, useSeriesLifecycleVersion } from "./continuity/series-lifecycle";
import { useAuth } from "@/lib/auth";
import { isCwDismissed, isCwDismissedId, useCwDismissVersion } from "@/lib/cw-dismiss";
import { listLocalCw, localCwVersion, subscribeLocalCw } from "@/lib/local-cw";
import { localCwToLibraryItem } from "@/lib/local-cw-item";
import { useLuma, type LumaResumeEntry } from "@/lib/luma";
import { movieWatchedVersion, subscribeMovieWatched } from "@/lib/movie-watched";
import { useSettings } from "@/lib/settings";
import {
  cwSortKey,
  episodeFromVideoId,
  isCwMember,
  library,
  type LibraryItem,
} from "@/lib/stremio";
import { unifiedResumes } from "@/lib/unified-resumes";
import { useCwAdvance } from "@/views/home/hooks/use-cw-advance";

export type CwCard = {
  id: string;
  type: "movie" | "series";
  name: string;
  poster?: string;
  background?: string;
  season?: number;
  episode?: number;
  videoId?: string;
  progress: number;
  lumaEntry?: LumaResumeEntry;
};

function episodeOf(i: LibraryItem): { season: number; episode: number } | null {
  const season = i.state?.season;
  const episode = i.state?.episode;
  if (season && episode) return { season, episode };
  const vid = i.state?.video_id ?? "";
  if (/^(kitsu|mal|anilist|anidb):/.test(i._id) && vid.split(":").length === 3) {
    const ep = Number(vid.split(":")[2]);
    return Number.isFinite(ep) && ep > 0 ? { season: 1, episode: ep } : null;
  }
  const parsed = episodeFromVideoId(vid);
  return parsed && parsed.episode > 0 ? parsed : null;
}

function toCard(i: LibraryItem): CwCard {
  const ep = i.type === "movie" ? null : episodeOf(i);
  const duration = i.state?.duration ?? 0;
  const offset = i.state?.timeOffset ?? 0;
  return {
    id: i._id,
    type: i.type === "movie" ? "movie" : "series",
    name: i.name,
    poster: i.poster,
    background: i.background,
    season: ep?.season,
    episode: ep?.episode,
    videoId: i.state?.video_id,
    progress: duration > 0 ? Math.min(1, offset / duration) : 0,
  };
}

function lumaToCard(entry: LumaResumeEntry): CwCard {
  const id =
    entry.ref.kind === "catalog" ? entry.ref.metaId : `local:${entry.ref.entryId}`;
  const ep = entry.ref.episode;
  return {
    id,
    type: entry.ref.mediaType,
    name: entry.presentation.title,
    poster: entry.presentation.artwork,
    background: entry.presentation.artwork,
    season: ep?.season,
    episode: ep?.episode,
    videoId: ep?.canonicalVideoId,
    progress: entry.durationMs > 0 ? Math.min(1, entry.positionMs / entry.durationMs) : 0,
    lumaEntry: entry,
  };
}

export function useContinueWatching(excludeId?: string, limit = 12): CwCard[] {
  const { authKey } = useAuth();
  const { settings } = useSettings();
  const luma = useLuma();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const localCwVer = useSyncExternalStore(subscribeLocalCw, localCwVersion, localCwVersion);
  const movieWatchedVer = useSyncExternalStore(
    subscribeMovieWatched,
    movieWatchedVersion,
    movieWatchedVersion,
  );
  const dismissVer = useCwDismissVersion();
  const lifecycleVer = useSeriesLifecycleVersion();

  useEffect(() => {
    if (!authKey) {
      setItems([]);
      return;
    }
    let cancelled = false;
    library(authKey)
      .then((li) => {
        if (!cancelled) setItems(li);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authKey]);

  const baseConnected = useMemo(() => {
    void localCwVer;
    void movieWatchedVer;
    void dismissVer;
    void lifecycleVer;
    const merged = [...items, ...listLocalCw().map(localCwToLibraryItem)]
      .filter(
        (i) =>
          (i.type as string) !== "other" &&
          !i._id.startsWith("iptv:") &&
          !isCwDismissed(i) &&
          isCwMember(i),
      )
      .map((i) => ({ i, k: cwSortKey(i) }))
      .sort((a, b) => b.k - a.k)
      .map((e) => e.i);
    const seen = new Set<string>();
    const out: LibraryItem[] = [];
    for (const i of merged) {
      if (seen.has(i._id)) continue;
      seen.add(i._id);
      out.push(i);
    }
    return out;
  }, [items, localCwVer, movieWatchedVer, dismissVer]);

  const advancedConnected = useCwAdvance(
    baseConnected,
    settings.tmdbKey,
    settings.cwAdvanceNext,
    items,
  );

  return useMemo(() => {
    void dismissVer;
    void lifecycleVer;
    const lumaResumes = luma.document.preferences.rememberActivity
      ? luma.document.resumes.filter((entry) => {
          const id =
            entry.ref.kind === "catalog"
              ? entry.ref.metaId
              : `local:${entry.ref.entryId}`;
          return !isCwDismissedId(id);
        })
      : [];
    const merged = unifiedResumes(lumaResumes, advancedConnected);
    const out: CwCard[] = [];
    for (const entry of merged) {
      const card =
        entry.kind === "local" ? lumaToCard(entry.entry) : toCard(entry.item);
      if (card.id === excludeId || isHiddenByLifecycle(card.id)) continue;
      out.push(card);
      if (out.length >= limit) break;
    }
    return out;
  }, [luma.document, advancedConnected, dismissVer, lifecycleVer, excludeId, limit]);
}
