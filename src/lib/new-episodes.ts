import { useEffect, useState } from "react";
import { meta as fetchMeta } from "@/lib/cinemeta";
import { fetchEpisodeList } from "@/lib/series-episodes";
import { libraryMetaType, type LibraryItem } from "@/lib/stremio";

const TTL = 6 * 60 * 60 * 1000;
const RECENT_MS = 45 * 24 * 60 * 60 * 1000;
const ANIME_ID = /^(kitsu|mal|anilist|anidb):/;
const cache = new Map<string, { value: number; t: number }>();
const inflight = new Map<string, Promise<number>>();

function countRecentAired(dates: Array<string | undefined>, lastWatchedMs: number): number {
  const now = Date.now();
  let count = 0;
  for (const raw of dates) {
    const rel = raw ? Date.parse(raw) : NaN;
    if (!Number.isFinite(rel)) continue;
    if (rel > now) continue;
    if (rel > lastWatchedMs && now - rel < RECENT_MS) count++;
  }
  return count;
}

async function compute(
  id: string,
  mediaType: string,
  lastWatchedMs: number,
  tmdbKey: string,
): Promise<number> {
  if (id.startsWith("tt")) {
    const m = await fetchMeta("series", id).catch(() => null);
    const vids = m?.videos ?? [];
    if (vids.length > 0) {
      return countRecentAired(
        vids.map((v) => v.released ?? v.firstAired),
        lastWatchedMs,
      );
    }
  }
  if (!id.startsWith("tt") && !id.startsWith("tmdb:tv:") && !ANIME_ID.test(id)) return 0;
  const eps = await fetchEpisodeList(
    { id, type: libraryMetaType(mediaType), name: "" },
    { tmdbKey },
  ).catch(() => []);
  return countRecentAired(
    eps.map((ep) => ep.airDate),
    lastWatchedMs,
  );
}

export function hasNewEpisodeForMeta(
  id: string,
  mediaType: string,
  lastWatchedMs: number,
  tmdbKey = "",
): Promise<number> {
  const isSeriesLike = mediaType === "series" || mediaType === "anime" || ANIME_ID.test(id);
  if (!id || !isSeriesLike || !Number.isFinite(lastWatchedMs) || lastWatchedMs <= 0) {
    return Promise.resolve(0);
  }
  if (!id.startsWith("tt") && !id.startsWith("tmdb:tv:") && !ANIME_ID.test(id)) {
    return Promise.resolve(0);
  }
  const key = `${id}|${Math.floor(lastWatchedMs / 60_000)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return Promise.resolve(hit.value);
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = compute(id, mediaType, lastWatchedMs, tmdbKey)
    .then((value) => {
      cache.set(key, { value, t: Date.now() });
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}

export function hasNewEpisode(item: LibraryItem, tmdbKey = ""): Promise<number> {
  const lastWatched = Date.parse(item.state?.lastWatched ?? item._mtime ?? "");
  return hasNewEpisodeForMeta(item._id, item.type, lastWatched, tmdbKey);
}

export function useHasNewEpisodeForMeta(
  id: string | null | undefined,
  mediaType: string | null | undefined,
  lastWatchedMs: number,
  tmdbKey = "",
): number {
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setFresh(0);
    if (!id || !mediaType) return;
    void hasNewEpisodeForMeta(id, mediaType, lastWatchedMs, tmdbKey).then((v) => {
      if (!cancelled) setFresh(v);
    });
    return () => {
      cancelled = true;
    };
  }, [id, mediaType, lastWatchedMs, tmdbKey]);
  return fresh;
}

export function useHasNewEpisode(item: LibraryItem, tmdbKey = ""): number {
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setFresh(0);
    void hasNewEpisode(item, tmdbKey).then((v) => {
      if (!cancelled) setFresh(v);
    });
    return () => {
      cancelled = true;
    };
  }, [item, tmdbKey]);
  return fresh;
}
