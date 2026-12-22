import { fetchEpisodeList, nextUnwatchedAfter } from "@/lib/series-episodes";
import type { Meta } from "@/lib/cinemeta";
import {
  isEpisodeLocallyAvailable,
  offlineCatalogEpisodesFor,
  synthesizeNextEpisode,
} from "@/lib/offline-episodes";
import {
  episodeFromVideoId,
  isAnimeCwItem,
  isCwMember,
  libraryMetaType,
  type LibraryItem,
} from "@/lib/stremio";
import { isCwDismissed } from "@/lib/cw-dismiss";
import { registerProfileCacheReset } from "@/lib/profile-reset";
import type { PlayEpisode } from "@/lib/view";

const ANIME_ID = /^(kitsu|mal|anilist|anidb):/;

export type AnimeMode = "all" | "exclude" | "only";

export function isNextAired(isAnime: boolean, airDate: string | undefined): boolean {
  const t = airDate ? Date.parse(airDate) : NaN;
  if (isAnime) return Number.isFinite(t) && t <= Date.now();
  return !airDate || !Number.isFinite(t) || t <= Date.now();
}

export function nextEpAired(list: PlayEpisode[], nextEp: PlayEpisode, isAnime: boolean): boolean {
  if (isNextAired(isAnime, nextEp.airDate)) return true;
  if (!isAnime || nextEp.airDate) return false;
  const now = Date.now();
  let boundary = -1;
  let anyDated = false;
  for (let k = 0; k < list.length; k++) {
    const raw = list[k].airDate;
    const t = raw ? Date.parse(raw) : NaN;
    if (Number.isFinite(t)) {
      anyDated = true;
      if (t <= now) boundary = k;
    }
  }
  if (!anyDated) return true;
  if (boundary < 0) return false;
  const idx = list.findIndex((e) => e.season === nextEp.season && e.episode === nextEp.episode);
  return idx >= 0 && idx <= boundary;
}

function currentEpisode(i: LibraryItem): { season: number; episode: number } | null {
  const season = i.state?.season;
  const episode = i.state?.episode;
  if (season && episode) return { season, episode };
  const vid = i.state?.video_id ?? "";
  if (ANIME_ID.test(i._id) && vid.split(":").length === 3) {
    const ep = Number(vid.split(":")[2]);
    return Number.isFinite(ep) && ep > 0 ? { season: 1, episode: ep } : null;
  }
  return episodeFromVideoId(vid);
}

const RESURFACE_TTL = 6 * 3600 * 1000;
const RECENT_MS = 45 * 864e5;

type CacheVal = { next: PlayEpisode | null; t: number };
const cache = new Map<string, CacheVal>();

export function clearResurfaceCache(): void {
  cache.clear();
}

registerProfileCacheReset(clearResurfaceCache);

type WatchedFor = (
  i: LibraryItem,
  cur: { season: number; episode: number },
) => (season: number, episode: number) => boolean;

export type CwNextEpisodeResolution = {
  nextEp: PlayEpisode | null;
  authoritativeList: PlayEpisode[] | null;
  caughtUp: boolean;
  fromFallback: boolean;
};

export async function resolveNextEpisodeForCw(
  meta: Meta,
  cur: { season: number; episode: number },
  isAnime: boolean,
  opts: { tmdbKey: string },
  isWatched: (season: number, episode: number) => boolean,
  cachedOnlineList?: PlayEpisode[],
): Promise<CwNextEpisodeResolution> {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (!offline) {
    let eps: PlayEpisode[] | null = cachedOnlineList && cachedOnlineList.length > 0 ? cachedOnlineList : null;
    if (!eps) {
      eps = await fetchEpisodeList(meta, { tmdbKey: opts.tmdbKey }).catch(() => null);
    }
    if (eps && eps.length > 0) {
      const candidate = nextUnwatchedAfter(eps, cur, isWatched);
      const accepted =
        candidate && (nextEpAired(eps, candidate, isAnime) || isEpisodeLocallyAvailable(meta, candidate))
          ? candidate
          : null;
      return {
        nextEp: accepted,
        authoritativeList: eps,
        caughtUp: !accepted,
        fromFallback: false,
      };
    }
  }

  const { episodes: offlineEps, hasCachedCatalog } = offlineCatalogEpisodesFor(meta);
  if (offlineEps.length > 0) {
    const candidate = nextUnwatchedAfter(offlineEps, cur, isWatched);
    if (
      candidate &&
      (isEpisodeLocallyAvailable(meta, candidate) || nextEpAired(offlineEps, candidate, isAnime))
    ) {
      return {
        nextEp: candidate,
        authoritativeList: null,
        caughtUp: false,
        fromFallback: true,
      };
    }
    if (hasCachedCatalog) {
      return {
        nextEp: null,
        authoritativeList: null,
        caughtUp: true,
        fromFallback: true,
      };
    }
  }

  return {
    nextEp: synthesizeNextEpisode(meta.id, cur, isWatched),
    authoritativeList: null,
    caughtUp: false,
    fromFallback: true,
  };
}

export async function resurfaceCandidates(
  library: LibraryItem[],
  inCw: Set<string>,
  opts: { tmdbKey: string; animeMode: AnimeMode },
  watchedFor?: WatchedFor,
): Promise<Map<string, PlayEpisode>> {
  const now = Date.now();
  const out = new Map<string, PlayEpisode>();
  const candidates = library.filter((i) => {
    if (i.type !== "series" && i.type !== "anime" && !ANIME_ID.test(i._id)) return false;
    if (!i.state || (i.removed && !i.temp)) return false;
    if (inCw.has(i._id) || isCwMember(i) || isCwDismissed(i)) return false;
    const anime = isAnimeCwItem(i);
    if (opts.animeMode === "exclude" && anime) return false;
    if (opts.animeMode === "only" && !anime) return false;
    const lw = Date.parse(i.state.lastWatched ?? i._mtime ?? "");
    if (!Number.isFinite(lw) || now - lw > RECENT_MS) return false;
    const cur = currentEpisode(i);
    if (cur == null) return false;
    if ((i.state.flaggedWatched ?? 0) > 0) return true;
    return !!watchedFor && watchedFor(i, cur)(cur.season, cur.episode);
  });
  for (const i of candidates) {
    const cur = currentEpisode(i)!;
    const key = `${i._id}:${cur.season}:${cur.episode}`;
    const cached = cache.get(key);
    let nx: PlayEpisode | null;
    if (cached && now - cached.t < RESURFACE_TTL) {
      nx = cached.next;
    } else {
      const meta: Meta = {
        id: i._id,
        type: libraryMetaType(i.type),
        name: i.name,
        poster: i.poster,
        background: i.background,
      };
      const isAnime = isAnimeCwItem(i) || ANIME_ID.test(i._id);
      const isWatched = watchedFor
        ? watchedFor(i, cur)
        : (s: number, e: number) => s === cur.season && e === cur.episode;
      const res = await resolveNextEpisodeForCw(meta, cur, isAnime, { tmdbKey: opts.tmdbKey }, isWatched);
      nx = res.nextEp;
      if (!res.fromFallback) {
        cache.set(key, { next: nx, t: now });
      }
    }
    if (nx && watchedFor && watchedFor(i, cur)(nx.season, nx.episode)) nx = null;
    if (nx) out.set(i._id, nx);
  }
  return out;
}
