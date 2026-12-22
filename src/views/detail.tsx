import {
  isCompletedPlayback,
  resolveDetailMovieResumeMs,
  resolveDetailSeriesTarget,
} from "@/lib/continuity";
import { useLuma } from "@/lib/luma";
import { readResumeEntry, saveResumeBatch } from "@/lib/resume";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { BookOpen, Check, HardDrive, Pencil, Play, Plus, RotateCcw } from "lucide-react";
import { animeDetails, type FranchiseEntry } from "@/lib/providers/anime-detail";
import { imdbToKitsu, tmdbTvToKitsu } from "@/lib/providers/anime-mapping";
import { kitsuAnime } from "@/lib/providers/kitsu";
import { stripFranchiseSuffix } from "@/lib/providers/jikan";
import { peekCachedLogo, resolveLogo } from "@/lib/logo";
import { useMalRating } from "@/lib/mal-rating";
import type { KitsuEpisode, KitsuStreamer } from "@/lib/providers/kitsu";
import { SectionErrorBoundary } from "@/components/error-boundary";
import { BackToTop } from "@/components/back-to-top";
import { PickCard } from "@/components/pick-card";
import { Row } from "@/components/row";
import { meta as fetchCinemetaMeta, narrowMediaType, isAddonNativeMeta, type Meta } from "@/lib/cinemeta";
import { fetchAddonMeta } from "@/lib/addons";
import { hasProgrammeGuide, programmesOf } from "@/lib/addon-epg";
import { resolveMeta } from "@/lib/meta-resource";
import { useMdblistScores } from "@/lib/providers/mdblist";
import { hasNativeDesktopUx, isMobileTauri } from "@/lib/platform";
import { saveCachedEpisodes } from "@/lib/offline-episodes";
import { omdbPrefetch, omdbScores, type OmdbScores } from "@/lib/providers/omdb";
import { harborImdbTitle } from "@/lib/providers/harbor-imdb";
import { awardSummary, useAwards } from "@/lib/providers/wikidata";
import { useMergedAwards } from "@/lib/awards-history";
import {
  tmdbDetails,
  tmdbImdbId,
  tmdbWatchProviders,
  type TmdbDetail,
  type WatchProvider,
} from "@/lib/providers/tmdb";
import { cinemetaDetails } from "@/lib/providers/cinemeta-details";
import { useAuth } from "@/lib/auth";
import { useSettings } from "@/lib/settings";
import { CLOUD_OK, cloudWriteId, episodeFromVideoId, libraryGetOne, type LibraryItem } from "@/lib/stremio";
import { decodeWatchedEpisodes, stremioMovieWatched } from "@/lib/stremio-watched";
import { setEpisodesWatchedStremio } from "@/lib/stremio-watched-sync";
import { isDetectedAnime } from "@/lib/anime-detect";
import { isMovieWatchedLocal, movieWatchedVersion, subscribeMovieWatched } from "@/lib/movie-watched";
import { manualWatchedState, manualWatchedVersion, subscribeManualWatched } from "@/lib/manual-watched";
import { useTogether } from "@/lib/together/provider";
import { useTrakt } from "@/lib/trakt/provider";
import { useSimkl } from "@/lib/simkl/provider";
import { toggleWatchlist, useInWatchlist } from "@/lib/watchlist";
import { emitAppFeedback } from "@/lib/app-feedback";
import { findLocalSeriesEpisodes, useInLocalLibrary } from "@/lib/local-library";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { playLocalAware } from "@/lib/local-library/playback";
import { openLocalEpisodes } from "@/lib/player/local-episodes-modal";
import { markMovieWatched } from "@/lib/mark-watched";
import { useIsFavorite, useMediaFavorites } from "@/lib/media-favorites";
import { openUrl } from "@/lib/window";
import { profileFromDetail, trackEvent } from "@/lib/discover";
import { MOVIE_GENRES, TV_GENRES } from "@/lib/feed/tags";
import { useScrollMemory, useView, type PlayEpisode } from "@/lib/view";
import { prefetchSegments } from "@/lib/skip-intro";
import { useT } from "@/lib/i18n";
import { useVara } from "@/lib/vara/provider";
import type { ListItemInput } from "@/lib/custom-lists";
import { getLocalCache, saveLocalCache } from "@/lib/simkl/activities";
import { simklRequest } from "@/lib/simkl/client";
import { CollectionRow } from "./detail/collection-row";
import { useTitleBackdrop } from "@/lib/title-backdrop";
import { useTitleLogo } from "@/lib/title-logo";
import { useStableAsset, toHiResBackdrop } from "@/lib/use-stable-asset";
import { ContentRails, type DetailSection } from "./detail/content-rails";
import {
  loadDetailCustomization,
  saveDetailCustomization,
  moveSection,
  toggleSectionHidden,
  resetDetailCustomization,
  type DetailCustomization,
} from "@/lib/detail-customization";
import { HeroBackdrop } from "./detail/hero-backdrop";
import { isTitleUpcoming } from "./detail/helpers";
import { HeroAwardsCorner } from "./detail/hero-awards";
import { CrunchyrollAwardsCorner } from "./detail/crunchyroll-corner";
import { findAnyAwardWins, parseAwardYear } from "@/lib/anime-awards";

function animeAwardLookupName(
  releaseYear: number | undefined,
  ...candidates: (string | null | undefined)[]
): string | null {
  for (const c of candidates) {
    if (!c) continue;
    if (findAnyAwardWins(c, releaseYear).length > 0) return c;
  }
  return null;
}
import { Pill } from "./detail/pill";
import { Credit } from "./detail/credit";
import { TitlePlate } from "./detail/title-plate";
import { PlayModeHint } from "./detail/play-mode-hint";
import { UpcomingCta } from "./detail/upcoming-cta";
import { Synopsis } from "./detail/synopsis";
import { CastCard } from "./detail/cast-card";
import { HeroActionOverflow, useHeroActionOverflow } from "./detail/hero-action-overflow";
import { PlayOnMacButton } from "./detail/play-on-mac-button";
import { HeroRatings } from "./detail/hero-ratings";
import { EpisodeGridSkeleton } from "./detail/episode-grid-skeleton";
import { StreamingLinks } from "./detail/streaming-links";
import { WatchOn } from "./detail/watch-on";
import { InfoBlock } from "./detail/info-block";
import { stremioIdToTraktTarget } from "@/lib/trakt/ids";
import type { IdResolution } from "@/lib/trakt/ids";

const MobileDetail = lazy(() =>
  import("@/mobile/detail").then((m) => ({ default: m.MobileDetail })),
);
const TrailerOverlay = lazy(() =>
  import("./detail/trailer-overlay").then((m) => ({ default: m.TrailerOverlay })),
);
const NarrativeRecapModal = lazy(() =>
  import("@/components/narrative-recap-modal").then((m) => ({ default: m.NarrativeRecapModal })),
);
const DetailHeroTrailer = lazy(() =>
  import("./detail/detail-hero-trailer").then((m) => ({ default: m.DetailHeroTrailer })),
);
const SeriesEpisodes = lazy(() =>
  import("./detail/series-episodes").then((m) => ({ default: m.SeriesEpisodes })),
);
const CinemetaEpisodes = lazy(() =>
  import("./detail/cinemeta-episodes").then((m) => ({ default: m.CinemetaEpisodes })),
);
const AnimeEpisodes = lazy(() =>
  import("./detail/anime-episodes").then((m) => ({ default: m.AnimeEpisodes })),
);
const ProgrammeSchedule = lazy(() =>
  import("./detail/programme-schedule").then((m) => ({ default: m.ProgrammeSchedule })),
);
const MediaGallery = lazy(() =>
  import("./detail/media-gallery").then((m) => ({ default: m.MediaGallery })),
);
const AnimeAwardsBlock = lazy(() =>
  import("@/components/anime-awards-block").then((m) => ({ default: m.AnimeAwardsBlock })),
);
const AwardsBlock = lazy(() =>
  import("@/components/awards-block").then((m) => ({ default: m.AwardsBlock })),
);
const TraktComments = lazy(() =>
  import("./detail/trakt-comments").then((m) => ({ default: m.TraktComments })),
);
const AnilistComments = lazy(() =>
  import("./detail/anilist-comments").then((m) => ({ default: m.AnilistComments })),
);
const LetterboxdPanel = lazy(() =>
  import("./detail/letterboxd-panel").then((m) => ({ default: m.LetterboxdPanel })),
);
const LetterboxdReviews = lazy(() =>
  import("./detail/letterboxd-reviews").then((m) => ({ default: m.LetterboxdReviews })),
);

function parseYear(v: string | number | undefined | null): number {
  if (v == null) return 0;
  const n = Number(String(v).slice(0, 4));
  return Number.isFinite(n) && n > 1900 ? n : 0;
}

async function kitsuYearVerdict(
  kitsuId: number,
  releaseInfo: string | undefined,
  detailYear: string | undefined,
): Promise<"ok" | "reject" | "wait"> {
  const showYear = parseYear(releaseInfo) || parseYear(detailYear);
  if (!showYear) return "wait";
  const ka = await kitsuAnime(kitsuId).catch(() => null);
  const animeYear = parseYear(ka?.year);
  if (!animeYear) return "ok";
  return Math.abs(animeYear - showYear) <= 3 ? "ok" : "reject";
}

if (typeof document !== "undefined") {
  const __id = "harbor-fade-in-up-style";
  if (!document.getElementById(__id)) {
    const __el = document.createElement("style");
    __el.id = __id;
    __el.textContent =
      "@keyframes harborFadeInUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}.harbor-fade-in-up{animation:harborFadeInUp .4s ease-out both}";
    document.head.appendChild(__el);
  }
}

function FadeInUp({ children }: { children: ReactNode }) {
  return <div className="harbor-fade-in-up">{children}</div>;
}

export function DetailView({
  meta,
  liveContext = false,
  episodeHint,
}: {
  meta: Meta;
  liveContext?: boolean;
  episodeHint?: { season: number; episode: number };
}) {
  const t = useT();
  const { settings, update } = useSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [detail, setDetail] = useState<TmdbDetail | null>(null);
  const [detailError, setDetailError] = useState(false);
  const [detailRetry, setDetailRetry] = useState(0);
  const [animeEpisodes, setAnimeEpisodes] = useState<KitsuEpisode[]>([]);
  const [franchise, setFranchise] = useState<FranchiseEntry[]>([]);
  const [animeCanonicalId, setAnimeCanonicalId] = useState<string | null>(null);
  const [ownLogo, setOwnLogo] = useState<string | undefined>(() =>
    peekCachedLogo(settings.tmdbKey, { id: meta.id, type: meta.type, name: meta.name }, { preferOwn: true }),
  );
  const [detectedKitsu, setDetectedKitsu] = useState<number | null>(null);
  const [detectingAnime, setDetectingAnime] = useState(false);
  const failedKitsu = useRef<number | null>(null);
  const [streamers, setStreamers] = useState<KitsuStreamer[]>([]);
  const [backdrops, setBackdrops] = useState<string[]>([]);
  const [backdropIdx, setBackdropIdx] = useState(0);
  const pinnedBackdrop = useTitleBackdrop(meta.id);
  const pinnedBackdropHi = pinnedBackdrop
    ? pinnedBackdrop.replace(/\/t\/p\/w\d+\//, "/t/p/original/")
    : undefined;
  const [cinemetaFull, setCinemetaFull] = useState<Meta | null>(
    meta.videos && meta.videos.length > 0 ? meta : null,
  );
  const [libraryItem, setLibraryItem] = useState<LibraryItem | null>(null);
  const { authKey } = useAuth();
  const luma = useLuma();
  const [loading, setLoading] = useState(true);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [recapLoading, setRecapLoading] = useState(false);
  const [recapData, setRecapData] = useState<
    import("@/lib/continuity/narrative-recap").SpoilerFreeRecap | null
  >(null);
  const [layout, setLayout] = useState<DetailCustomization>(loadDetailCustomization);
  const [layoutEdit, setLayoutEdit] = useState(false);
  const [scores, setScores] = useState<OmdbScores | null>(null);
  const [cinemetaRating, setCinemetaRating] = useState<string | null>(null);
  const [harborImdbRating, setHarborImdbRating] = useState<string | null>(null);
  const [watchProviders, setWatchProviders] = useState<WatchProvider[]>([]);
  const mdblist = useMdblistScores(
    settings.mdblistKey,
    detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null),
    meta.type === "movie" ? "movie" : "show",
  );
  const scrollRef = useRef<HTMLElement>(null);

  const { setNavStack, openPicker, openPlayer, openFilter, promoteMetaToRoot, goBack, canGoBack } = useView();
  const { snapshot: roomSnapshot, claimHost } = useTogether();
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: simklConnected } = useSimkl();
  const inWatchlist = useInWatchlist(meta.id, [detail?.imdbId]);
  const inLocalLibrary = useInLocalLibrary(meta.id, [detail?.imdbId]);
  const { toggle: toggleFavorite } = useMediaFavorites();
  const isFav = useIsFavorite(meta.id, [detail?.imdbId]);
  const inSession = roomSnapshot.state === "joined" && roomSnapshot.participants.length >= 2;
  useScrollMemory(`meta:${meta.id}`, scrollRef);

  useEffect(() => {
    if (!meta.id.startsWith("simkl:")) return;

    let cancelled = false;
    const simklIdStr = meta.id.slice(6);
    const simklId = parseInt(simklIdStr, 10);

    const resolveSimklId = async () => {
      let resolvedId: string | null = null;
      const cache = getLocalCache();

      if (cache) {
        const imdbKey = Object.keys(cache.imdbToSimkl).find(
          (k) => cache.imdbToSimkl[k] === simklId,
        );
        if (imdbKey) resolvedId = imdbKey;

        if (!resolvedId) {
          const kitsuKey = Object.keys(cache.kitsuToSimkl).find(
            (k) => cache.kitsuToSimkl[k] === simklId,
          );
          if (kitsuKey) resolvedId = `kitsu:${kitsuKey}`;
        }

        if (!resolvedId) {
          const malKey = Object.keys(cache.malToSimkl).find(
            (k) => cache.malToSimkl[k] === simklId,
          );
          if (malKey) resolvedId = `mal:${malKey}`;
        }

        if (!resolvedId) {
          const tmdbKey = Object.keys(cache.tmdbToSimkl).find(
            (k) => cache.tmdbToSimkl[k] === simklId,
          );
          if (tmdbKey) resolvedId = `tmdb:${tmdbKey}`;
        }
      }

      if (!resolvedId) {
        const mediaType =
          cache?.items[simklIdStr]?.type ||
          (meta.type === "movie" ? "movie" : meta.type === "anime" ? "anime" : "show");
        const path =
          mediaType === "movie"
            ? `/movies/${simklId}`
            : mediaType === "anime"
              ? `/anime/${simklId}`
              : `/tv/${simklId}`;

        try {
          const data = await simklRequest<any>(path);
          if (cancelled) return;
          if (data && data.ids) {
            const ids = data.ids;
            if (ids.imdb) {
              resolvedId = ids.imdb;
            } else if (ids.kitsu) {
              resolvedId = `kitsu:${ids.kitsu}`;
            } else if (ids.mal) {
              resolvedId = `mal:${ids.mal}`;
            } else if (ids.tmdb) {
              const tmdbType = mediaType === "movie" ? "movie" : "tv";
              resolvedId = `tmdb:${tmdbType}:${ids.tmdb}`;
            }

            if (resolvedId && cache) {
              if (ids.imdb) cache.imdbToSimkl[ids.imdb] = simklId;
              if (ids.kitsu) cache.kitsuToSimkl[String(ids.kitsu)] = simklId;
              if (ids.mal) cache.malToSimkl[String(ids.mal)] = simklId;
              if (ids.tmdb) {
                const tmdbType = mediaType === "movie" ? "movie" : "tv";
                cache.tmdbToSimkl[`${tmdbType}:${ids.tmdb}`] = simklId;
              }
              saveLocalCache(cache);
            }
          }
        } catch (e) {
          console.error("Failed to resolve SIMKL ID via API", e);
        }
      }

      if (cancelled) return;

      if (resolvedId) {
        const target = resolvedId;
        setNavStack((stack) =>
          stack.map((frame) =>
            frame.kind === "meta" && frame.meta.id === meta.id
              ? { ...frame, meta: { ...frame.meta, id: target } }
              : frame,
          ),
        );
      }
    };

    void resolveSimklId();

    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.type, setNavStack]);

  const idAnime = /^(kitsu|mal|anilist|anidb):/.test(meta.id);
  const isAnime = idAnime || detectedKitsu != null;
  const stickyAwardName = useRef<string | null>(null);
  useEffect(() => {
    stickyAwardName.current = null;
  }, [meta.id]);
  useEffect(() => {
    setHarborImdbRating(null);
    const tt = detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null);
    if (!tt || !tt.startsWith("tt")) return;
    let cancelled = false;
    harborImdbTitle(tt)
      .then((r) => {
        if (!cancelled && r != null) setHarborImdbRating(r.toFixed(1));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detail?.imdbId, meta.id]);
  const addonNative = liveContext || isAddonNativeMeta(meta);
  const trailerCandidate =
    detail?.trailerCandidates?.[0] ?? meta.trailerStreams?.[0]?.ytId ?? null;
  const actionRowRef = useRef<HTMLDivElement | null>(null);
  const actionStage = useHeroActionOverflow(actionRowRef, [meta.id]);
  useVara();

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setAnimeEpisodes([]);
    setFranchise([]);
    setAnimeCanonicalId(null);
    setDetectedKitsu(null);
    setDetectingAnime(false);
    failedKitsu.current = null;
    setStreamers([]);
    setBackdrops([]);
    setBackdropIdx(0);
    setRecapOpen(false);
    setRecapData(null);
    setRecapLoading(false);
    setCinemetaFull(meta.videos && meta.videos.length > 0 ? meta : null);
    if (meta.id.startsWith("tt") && !addonNative) {
      fetchCinemetaMeta(narrowMediaType(meta.type), meta.id)
        .then((full) => {
          if (cancelled || !full) return;
          setCinemetaFull(full);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.type, addonNative, meta]);

  useEffect(() => {
    if (idAnime || detectedKitsu != null || addonNative) return;
    const tmdbTv = meta.id.startsWith("tmdb:tv:") ? Number(meta.id.slice(8)) : null;
    const imdb = meta.id.startsWith("tt")
      ? meta.id
      : detail?.imdbId?.startsWith("tt")
        ? detail.imdbId
        : null;
    if (tmdbTv == null && !imdb) return;
    let cancelled = false;
    setDetectingAnime(true);
    (async () => {
      let k = tmdbTv != null && Number.isFinite(tmdbTv) ? await tmdbTvToKitsu(tmdbTv) : null;
      if (k == null && imdb) k = await imdbToKitsu(imdb);
      if (cancelled) return;
      if (k != null && k !== failedKitsu.current) {
        const verdict = await kitsuYearVerdict(k, meta.releaseInfo, detail?.year);
        if (cancelled) return;
        if (verdict === "ok") setDetectedKitsu(k);
        else if (verdict === "reject") failedKitsu.current = k;
      }
      setDetectingAnime(false);
    })().catch(() => {
      if (!cancelled) setDetectingAnime(false);
    });
    return () => {
      cancelled = true;
    };
  }, [idAnime, detectedKitsu, addonNative, meta.id, detail?.imdbId, detail?.year, meta.releaseInfo]);

  useEffect(() => {
    if (idAnime || detectedKitsu == null) return;
    const showYear = parseYear(meta.releaseInfo);
    const loadedYear = parseYear(detail?.year);
    if (showYear && loadedYear && Math.abs(showYear - loadedYear) > 3) {
      failedKitsu.current = detectedKitsu;
      setDetectedKitsu(null);
    }
  }, [idAnime, detectedKitsu, detail?.year, meta.releaseInfo]);

  useEffect(() => {
    if (meta.type !== "series") return;
    const imdb =
      meta.id.startsWith("tt") ? meta.id : detail?.imdbId?.startsWith("tt") ? detail.imdbId : null;
    if (!imdb) return;
    if (cinemetaFull?.videos && cinemetaFull.videos.length > 0) return;
    let cancelled = false;
    fetchCinemetaMeta(narrowMediaType(meta.type), imdb)
      .then((full) => {
        if (cancelled || !full) return;
        setCinemetaFull(full);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [meta.id, detail?.imdbId, meta.type, cinemetaFull?.videos]);

  useEffect(() => {
    if (meta.type !== "series" && !addonNative) return;
    const base = meta.addonOrigin?.base;
    if (!base) return;
    if (cinemetaFull?.videos && cinemetaFull.videos.length > 0) return;
    let cancelled = false;
    fetchAddonMeta(base, meta.type, meta.id)
      .then((full) => {
        if (cancelled || !full?.videos?.length) return;
        setCinemetaFull(full);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.type, meta.addonOrigin?.base, addonNative, cinemetaFull?.videos]);

  useEffect(() => {
    if (meta.type !== "series") return;
    if (meta.addonOrigin?.base) return;
    if (/^(tt\d|tmdb:|kitsu:|mal:|anilist:|anidb:|simkl:)/.test(meta.id)) return;
    if (cinemetaFull?.videos && cinemetaFull.videos.length > 0) return;
    let cancelled = false;
    resolveMeta(authKey, narrowMediaType(meta.type), meta.id)
      .then((full) => {
        if (cancelled || !full?.videos?.length) return;
        setCinemetaFull(full);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.type, meta.addonOrigin?.base, authKey, cinemetaFull?.videos]);

  useEffect(() => {
    setLibraryItem(null);
    if (!authKey || meta.id.startsWith("simkl:")) return;
    const candidates: string[] = [];
    if (meta.id.startsWith("tt")) candidates.push(meta.id);
    if (detail?.imdbId?.startsWith("tt") && !candidates.includes(detail.imdbId)) {
      candidates.push(detail.imdbId);
    }
    if (!meta.id.startsWith("tt") && CLOUD_OK.test(meta.id)) candidates.push(meta.id);
    if (candidates.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const cid of candidates) {
        const item = await libraryGetOne(authKey, cid).catch(() => null);
        if (cancelled) return;
        if (item) {
          setLibraryItem(item);
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authKey, meta.id, detail?.imdbId]);

  const [stremioWatched, setStremioWatched] = useState<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    decodeWatchedEpisodes(libraryItem?.state?.watched, cinemetaFull?.videos)
      .then((keys) => {
        if (!cancelled) setStremioWatched(keys);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [libraryItem?.state?.watched, cinemetaFull?.videos]);

  useEffect(() => {
    if (!luma.document.preferences.rememberActivity || !libraryItem?.state) return;
    const st = libraryItem.state;
    if (!st.timeOffset || st.timeOffset <= 0) return;
    const t = Date.parse(st.lastWatched ?? libraryItem._mtime ?? "");
    if (!Number.isFinite(t)) return;
    const series = libraryItem.type === "series";
    const se = episodeFromVideoId(st.video_id);
    const season = series ? st.season ?? se?.season : undefined;
    const episode = series ? st.episode ?? se?.episode : undefined;
    if (series && (isAnime || season == null || !episode)) return;
    saveResumeBatch([{ id: meta.id, season, episode, t, ms: st.timeOffset, durationMs: st.duration,
      cleared: isCompletedPlayback(st.timeOffset, st.duration) }]);
  }, [libraryItem, meta.id, isAnime, luma.document.preferences.rememberActivity]);

  useEffect(() => {
    let cancelled = false;
    if (addonNative) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setDetailError(false);
    const work = isAnime
      ? animeDetails(settingsRef.current, detectedKitsu != null ? { ...meta, id: `kitsu:${detectedKitsu}` } : meta).then((res) => {
          if (cancelled) return null;
          if (!res) {
            if (detectedKitsu != null) {
              failedKitsu.current = detectedKitsu;
              setDetectedKitsu(null);
            }
            return null;
          }
          setAnimeEpisodes(res.episodes);
          setFranchise([]);
          void res.franchisePromise
            .then((fr) => {
              if (!cancelled) setFranchise(fr);
            })
            .catch(() => {});
          void res.enrichPromise
            .then((eps) => {
              if (!cancelled) setAnimeEpisodes([...eps]);
            })
            .catch(() => {});
          void res.extrasPromise
            .then((patch) => {
              if (cancelled) return;
              setDetail((prev) => (prev ? { ...prev, ...patch } : prev));
              if (patch.gallery?.backdrops?.length) setBackdrops(patch.gallery.backdrops);
            })
            .catch(() => {});
          setAnimeCanonicalId(`kitsu:${res.kitsuId}`);
          setStreamers(res.streamers);
          setBackdrops(res.backdrops);
          return res.detail;
        })
      : settingsRef.current.tmdbKey
        ? tmdbDetails(settingsRef.current.tmdbKey, meta).then((d) =>
            d ?? cinemetaDetails(meta),
          )
        : cinemetaDetails(meta);
    work
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setDetailError(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.type, settings.tmdbKey, settings.fanartKey, settings.tvdbKey, settings.tmdbLanguage, settings.translateDescriptions, settings.translateTitles, isAnime, addonNative, detectedKitsu, meta, detailRetry]);

  useEffect(() => {
    if (!detail) return;
    const profile = profileFromDetail(detail);
    trackEvent(meta.id, "open", profile);
    const t = setTimeout(() => trackEvent(meta.id, "dwell", profile), 8000);
    return () => clearTimeout(t);
  }, [detail, meta.id]);

  useEffect(() => {
    setScores(null);
    const imdbId = detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null);
    if (!imdbId || !settings.omdbKey) return;
    let cancelled = false;
    omdbScores(settings.omdbKey, imdbId).then((s) => {
      if (!cancelled) setScores(s);
    });
    return () => {
      cancelled = true;
    };
  }, [detail?.imdbId, meta.id, settings.omdbKey]);

  useEffect(() => {
    setCinemetaRating(null);
    if (meta.id.startsWith("tt")) return;
    const imdb = detail?.imdbId;
    if (!imdb || !imdb.startsWith("tt")) return;
    let cancelled = false;
    fetchCinemetaMeta(narrowMediaType(meta.type), imdb)
      .then((full) => {
        if (!cancelled && full?.imdbRating) setCinemetaRating(full.imdbRating);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.type, detail?.imdbId]);

  useEffect(() => {
    if (!settings.omdbKey || !detail) return;
    const queue = [...detail.recommendations.slice(0, 6), ...detail.similar.slice(0, 6)];
    for (const m of queue) {
      tmdbImdbId(settings.tmdbKey, m.id).then((id) => {
        if (id) omdbPrefetch(settings.omdbKey, id);
      });
    }
  }, [detail, settings.tmdbKey, settings.omdbKey]);

  useEffect(() => {
    setWatchProviders([]);
    if (isAnime || !settings.tmdbKey || !detail) return;
    const k = detail.kind;
    if ((k !== "movie" && k !== "tv") || !Number.isFinite(Number(detail.id))) return;
    let cancelled = false;
    tmdbWatchProviders(settings.tmdbKey, k, detail.id, settings.region)
      .then((p) => {
        if (!cancelled) setWatchProviders(p);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detail, isAnime, settings.tmdbKey, settings.region]);

  const rawTitle = detail?.title ?? meta.name;
  const title = isAnime ? stripFranchiseSuffix(rawTitle) : rawTitle;
  const listSeed: ListItemInput = {
    id: meta.id,
    type: meta.type,
    name: title || meta.name,
    poster: meta.poster ?? detail?.poster,
  };
  const overview = detail?.overview ?? (meta.id.startsWith("tmdb:") ? "" : meta.description) ?? "";
  const tagline = detail?.tagline ?? "";
  const pinnedLogo = useTitleLogo(meta.id);
  const stableBackdrop = useStableAsset([meta.background, detail?.backdrop], meta.id);
  const primaryBackdrop =
    pinnedBackdropHi || stableBackdrop || (loading ? undefined : meta.poster) || undefined;
  const backdropPool = useMemo(() => {
    const seen = new Set<string>();
    const pool: string[] = [];
    for (const b of [primaryBackdrop, ...backdrops]) {
      const hi = toHiResBackdrop(b ?? undefined);
      if (!hi || seen.has(hi)) continue;
      seen.add(hi);
      pool.push(hi);
    }
    return pool;
  }, [primaryBackdrop, backdrops]);
  const carouselOn =
    settings.heroBackdropCarousel && !pinnedBackdrop && backdropPool.length >= 2;
  useEffect(() => {
    if (!carouselOn) return;
    const id = window.setInterval(() => {
      setBackdropIdx((i) => (i + 1) % backdropPool.length);
    }, 12000);
    return () => window.clearInterval(id);
  }, [carouselOn, backdropPool.length]);
  const backdrop = (carouselOn ? backdropPool[backdropIdx] : backdropPool[0]) || primaryBackdrop;
  const stableLogo = useStableAsset(
    isAnime ? [ownLogo, detail?.logo, meta.logo] : [detail?.logo, meta.logo],
    meta.id,
  );
  const logo = pinnedLogo || stableLogo;
  const year = detail?.year ?? meta.releaseInfo;
  const releaseYearNum = parseAwardYear(year);
  const imdbRatingValue =
    harborImdbRating ??
    scores?.imdbRating ??
    cinemetaRating ??
    (meta.id.startsWith("tt") ? meta.imdbRating : undefined);
  const malRating = useMalRating(
    isAnime
      ? { ...meta, id: animeCanonicalId ?? meta.id, imdbRating: detail?.rating ?? meta.imdbRating }
      : undefined,
  );
  const rating = isAnime ? malRating : (imdbRatingValue ?? detail?.rating ?? meta.imdbRating);
  const runtime = detail?.runtime;
  const genres = detail?.genres ?? meta.genres ?? [];
  const recommendations = detail?.recommendations ?? [];
  const similar = detail?.similar ?? [];
  const liveAwards = useAwards(detail?.imdbId ?? undefined);
  const awards = useMergedAwards(liveAwards, meta.name, releaseYearNum ?? undefined);
  const heroAwardSummary = awardSummary(awards).slice(0, 2);
  const awardsInDescription = (settings.theme.preset as string) === "elegantfin";
  const renderHeroAwards = () => {
    if (isAnime) {
      const animeName =
        animeAwardLookupName(releaseYearNum, title, meta.name, detail?.title) ??
        stickyAwardName.current;
      if (animeName) {
        stickyAwardName.current = animeName;
        return <CrunchyrollAwardsCorner name={animeName} year={releaseYearNum} inline />;
      }
    }
    if (heroAwardSummary.length > 0) {
      return <HeroAwardsCorner summary={heroAwardSummary} inline />;
    }
    const resolved =
      animeAwardLookupName(releaseYearNum, title, meta.name, detail?.title) ??
      stickyAwardName.current;
    if (resolved) stickyAwardName.current = resolved;
    if (resolved) return <CrunchyrollAwardsCorner name={resolved} year={releaseYearNum} inline />;
    return null;
  };
  const awardsNode = renderHeroAwards();
  const heroAwardsInline = awardsInDescription ? awardsNode : null;
  const heroAwardsCorner = awardsInDescription ? null : awardsNode;
  const isSeries = detail?.kind != null
    ? detail.kind === "tv"
    : meta.type === "series";
  const traktResolution = useMemo((): IdResolution => {
    if (isAnime) return { ok: false, reason: "anime" };
    const imdbId = detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null);
    const tmdbId = detail?.id;
    if (isSeries && (imdbId || (tmdbId && detail?.kind === "tv"))) {
      const ids: Record<string, string | number> = {};
      if (imdbId) ids.imdb = imdbId;
      if (tmdbId) ids.tmdb = tmdbId;
      return { ok: true, target: { kind: "show", ids } } as IdResolution;
    }
    if (!isSeries && (imdbId || tmdbId)) {
      const ids: Record<string, string | number> = {};
      if (imdbId) ids.imdb = imdbId;
      if (tmdbId) ids.tmdb = tmdbId;
      return { ok: true, target: { kind: "movie", ids } } as IdResolution;
    }
    return stremioIdToTraktTarget(meta.id);
  }, [meta.id, isSeries, isAnime, detail?.imdbId, detail?.id, detail?.kind]);
  const playMeta: Meta = useMemo(() => ({
    ...meta,
    name: title,
    logo,
    background: backdrop,
    releaseDate: detail?.releaseDate ?? meta.releaseDate,
    releaseInfo: detail?.year ?? meta.releaseInfo,
    behaviorHints: meta.behaviorHints ?? cinemetaFull?.behaviorHints,
    videos: meta.videos ?? cinemetaFull?.videos,
  }), [meta, title, logo, backdrop, detail?.releaseDate, detail?.year, cinemetaFull?.behaviorHints, cinemetaFull?.videos]);

  useEffect(() => {
    if (!isAnime) return;
    const seasonMeta: Meta = { id: animeCanonicalId ?? meta.id, type: meta.type, name: title || meta.name };
    const seed = peekCachedLogo(settings.tmdbKey, seasonMeta, { preferOwn: true });
    if (seed) setOwnLogo(seed);
    let cancelled = false;
    resolveLogo(settings.tmdbKey, seasonMeta, { preferOwn: true })
      .then((u) => {
        if (!cancelled && u) setOwnLogo(u);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAnime, animeCanonicalId, meta.id, meta.type, meta.name, title, settings.tmdbKey]);

  useSyncExternalStore(subscribeMovieWatched, movieWatchedVersion, movieWatchedVersion);
  const watchedMark = meta.type === "movie" && (isMovieWatchedLocal(meta.id) || stremioMovieWatched(libraryItem));
  const markThisMovieWatched = () => {
    void markMovieWatched(meta, detail?.imdbId, meta.id.startsWith("tmdb:") ? meta.id.split(":")[2] : null);
  };

  const seriesWatchedVer = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion, manualWatchedVersion);
  const prevSeriesWatchedVerRef = useRef(-1);
  const stremioVideosRef = useRef<{ imdb: string; videos: NonNullable<Meta["videos"]> } | null>(null);
  useEffect(() => {
    if (seriesWatchedVer === prevSeriesWatchedVerRef.current) return;
    if (!authKey || !isSeries || isAnime || isDetectedAnime(meta.id)) return;
    const imdb =
      meta.id.startsWith("tt") ? meta.id : detail?.imdbId?.startsWith("tt") ? detail.imdbId : null;
    const cid = cloudWriteId(meta.id, detail?.imdbId ?? null, !!detail?.imdbId);
    if (!cid) return;
    let cancelled = false;
    void (async () => {
      let videos = cinemetaFull?.videos;
      const aligned = imdb ? (videos?.[0]?.id?.startsWith(imdb) ?? false) : true;
      if (imdb && !aligned) {
        if (stremioVideosRef.current?.imdb === imdb) {
          videos = stremioVideosRef.current.videos;
        } else {
          const full = await fetchCinemetaMeta(narrowMediaType(meta.type), imdb).catch(() => null);
          if (full?.videos?.length) {
            videos = full.videos;
            stremioVideosRef.current = { imdb, videos: full.videos };
          }
        }
      }
      if (cancelled || !videos || videos.length === 0) return;
      const prior = await decodeWatchedEpisodes(libraryItem?.state?.watched, videos).catch(
        () => new Set<string>(),
      );
      const merged = new Set<string>(prior);
      for (const v of videos) {
        if (v.season == null || v.episode == null) continue;
        const k = `${v.season}:${v.episode}`;
        const manual = manualWatchedState(meta.id, v.season, v.episode);
        if (manual === true) merged.add(k);
        else if (manual === false) merged.delete(k);
      }
      if (cancelled) return;
      prevSeriesWatchedVerRef.current = seriesWatchedVer;
      const unchanged = merged.size === prior.size && [...merged].every((k) => prior.has(k));
      if (unchanged) return;
      await setEpisodesWatchedStremio(authKey, playMeta, cid, merged, videos);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesWatchedVer, authKey, isSeries, isAnime, cinemetaFull?.videos, detail?.imdbId, meta.id]);

  const upcoming = !loading && isTitleUpcoming(detail, meta);
  const currentFranchiseId = animeCanonicalId ?? meta.id;

  const lastPlay = useMemo(
    () =>
      resolveDetailSeriesTarget({
        metaId: meta.id,
        metaName: meta.name,
        title,
        animeCanonicalId,
        imdbId: detail?.imdbId ?? null,
        tmdbNumericId: detail?.id ?? null,
        isAnime,
        episodeHint,
        libraryItem,
        lumaDocument: luma.document,
        animeEpisodes,
        cinemetaVideos: cinemetaFull?.videos,
        stremioWatched,
      }),
    [
      meta.id,
      meta.name,
      title,
      animeCanonicalId,
      detail?.imdbId,
      detail?.id,
      libraryItem,
      isAnime,
      episodeHint,
      animeEpisodes,
      cinemetaFull?.videos,
      stremioWatched,
      luma.document,
    ],
  );

  useEffect(() => {
    const videos = cinemetaFull?.videos;
    if (!videos || videos.length === 0) return;
    const mapped = videos
      .filter((v) => typeof v.season === "number" && v.season >= 1 && typeof v.episode === "number" && v.episode >= 1)
      .map((v) => ({
        season: v.season!,
        episode: v.episode!,
        name: v.title || v.name || undefined,
        airDate: v.released || v.firstAired,
      }));
    if (mapped.length === 0) return;
    saveCachedEpisodes(meta.id, mapped);
    if (detail?.imdbId && detail.imdbId !== meta.id) saveCachedEpisodes(detail.imdbId, mapped);
  }, [cinemetaFull?.videos, meta.id, detail?.imdbId]);

  useEffect(() => {
    if (!isAnime || animeEpisodes.length === 0) return;
    const mapped = animeEpisodes.map((e) => ({
      season: e.seasonNumber || 1,
      episode: e.number,
      name: e.title || undefined,
      airDate: e.airdate ?? undefined,
      kitsuStreamId: e.streamId,
      imdbId: e.imdbId,
      imdbSeason: e.imdbSeason,
      imdbEpisode: e.imdbEpisode,
    }));
    saveCachedEpisodes(meta.id, mapped);
    if (animeCanonicalId && animeCanonicalId !== meta.id) saveCachedEpisodes(animeCanonicalId, mapped);
  }, [isAnime, animeEpisodes, meta.id, animeCanonicalId]);

  useEffect(() => {
    if (loading) return;
    let targetEp: PlayEpisode | undefined;
    if (isSeries) {
      if (isAnime) {
        const wantedEp = lastPlay
          ? animeEpisodes.find(
              (e) => (e.seasonNumber || 1) === lastPlay.season && e.number === lastPlay.episode,
            )
          : animeEpisodes[0];
        if (wantedEp) {
          targetEp = {
            season: wantedEp.seasonNumber || 1,
            episode: wantedEp.number,
            name: wantedEp.title,
            still: wantedEp.thumbnail ?? undefined,
            overview: wantedEp.synopsis || undefined,
            kitsuStreamId: wantedEp.streamId,
            imdbId: wantedEp.imdbId,
            imdbSeason: wantedEp.imdbSeason,
            imdbEpisode: wantedEp.imdbEpisode,
          };
        }
      } else {
        const lp = lastPlay || { season: 1, episode: 1 };
        targetEp = { season: lp.season, episode: lp.episode };
        const v = cinemetaFull?.videos?.find((x) => x.season === lp.season && x.episode === lp.episode);
        if (v) targetEp.imdbId = v.id;
      }
    }
    prefetchSegments(playMeta, targetEp);
  }, [loading, isSeries, isAnime, lastPlay, animeEpisodes, cinemetaFull?.videos, playMeta]);

  const handleToggleWatchlist = useCallback(() => {
    const wasInWatchlist = inWatchlist;
    toggleWatchlist({
      id: meta.id,
      type: meta.type,
      name: title || meta.name,
      poster: meta.poster ?? detail?.poster,
      imdbId: detail?.imdbId,
    });
    emitAppFeedback({
      kind: "success",
      text: t(wasInWatchlist ? "Removed from watchlist" : "Added to watchlist"),
      durationMs: 2200,
    });
  }, [detail?.imdbId, detail?.poster, inWatchlist, meta.id, meta.name, meta.poster, meta.type, t, title]);

  const smartPlay = useCallback(async (forcePicker = false, handoffSec?: number) => {
    if (inSession) claimHost(true);
    const opts = { autoPlay: !forcePicker && settings.instantPlay, resume: true, ...(handoffSec != null ? { handoffSec } : {}) };
    const launch = (episode: PlayEpisode | undefined) => {
      const stream = () => openPicker(playMeta, episode, opts);
      if (forcePicker) {
        stream();
        return;
      }
      if (isSeries && !isAnime && settings.localPlaybackMode !== "stream") {
        const tmdbMatch = meta.id.match(/^tmdb:tv:(\d+)$/);
        const tmdbId = tmdbMatch ? parseInt(tmdbMatch[1], 10) : null;
        const seriesImdb = detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null);
        if (findLocalSeriesEpisodes(tmdbId, seriesImdb).length > 0) {
          openLocalEpisodes({
            title: playMeta.name,
            tmdbId,
            imdbId: seriesImdb,
            poster: playMeta.poster,
            videos: cinemetaFull?.videos,
            initialSeason: episode?.season,
            highlightEpisode: episode?.episode,
            onPlayLocal: (e) => {
              const local = localPlayerSrc(e);
              const same = local.episode?.season === episode?.season && local.episode?.episode === episode?.episode;
              openPlayer(same && handoffSec != null ? { ...local, handoffSec } : local);
            },
            onStream: stream,
          });
          return;
        }
      }
      playLocalAware({
        meta: playMeta,
        episode: episode ?? null,
        extraImdb: detail?.imdbId,
        mode: settings.localPlaybackMode,
        source: "manual",
        playLocal: (e, o) => openPlayer({ ...localPlayerSrc(e), handoffSec, startFromZero: o?.fromStart }),
        playStream: stream,
        setMode: (m) => update({ localPlaybackMode: m }),
      });
    };
    if (!isSeries) {
      launch(undefined);
      return;
    }
    if (isAnime) {
      const wantedEp = lastPlay
        ? animeEpisodes.find(
            (e) => (e.seasonNumber || 1) === lastPlay.season && e.number === lastPlay.episode,
          )
        : animeEpisodes[0];
      if (wantedEp) {
        launch({
          season: wantedEp.seasonNumber || 1,
          episode: wantedEp.number,
          name: wantedEp.title,
          still: wantedEp.thumbnail ?? undefined,
          overview: wantedEp.synopsis || undefined,
          kitsuStreamId: wantedEp.streamId,
          imdbId: wantedEp.imdbId,
          imdbSeason: wantedEp.imdbSeason,
          imdbEpisode: wantedEp.imdbEpisode,
        });
        return;
      }
      launch(lastPlay ? { season: lastPlay.season, episode: lastPlay.episode } : { season: 1, episode: 1 });
      return;
    }
    if (lastPlay) {
      launch({ season: lastPlay.season, episode: lastPlay.episode });
      return;
    }
    if (authKey) {
      const candidates: string[] = [];
      if (meta.id.startsWith("tt")) candidates.push(meta.id);
      if (detail?.imdbId?.startsWith("tt") && !candidates.includes(detail.imdbId)) {
        candidates.push(detail.imdbId);
      }
      if (!meta.id.startsWith("tt") && CLOUD_OK.test(meta.id)) candidates.push(meta.id);
      for (const cid of candidates) {
        const item = await libraryGetOne(authKey, cid).catch(() => null);
        const st = item?.state;
        if (st && (st.timeOffset ?? 0) > 0) {
          const se = episodeFromVideoId(st.video_id);
          const season = st.season ?? se?.season;
          const episode = st.episode ?? se?.episode;
          if (
            typeof season === "number" &&
            typeof episode === "number" &&
            season >= 1 &&
            episode >= 1
          ) {
            launch({ season, episode });
            return;
          }
        }
        if (item) break;
      }
    }
    launch({ season: 1, episode: 1 });
  }, [isSeries, isAnime, animeEpisodes, lastPlay, openPicker, openPlayer, playMeta, settings.instantPlay, settings.localPlaybackMode, update, inSession, claimHost, authKey, meta.id, detail?.imdbId, cinemetaFull?.videos]);
  const movieResumeMs = useMemo(
    () =>
      isSeries
        ? 0
        : resolveDetailMovieResumeMs({
            metaId: meta.id,
            imdbId: detail?.imdbId ?? null,
            lumaDocument: luma.document,
          }),
    [isSeries, meta.id, detail?.imdbId, luma.document],
  );

  const canShowRecap =
    isSeries &&
    !upcoming &&
    lastPlay != null &&
    (lastPlay.season > 1 || lastPlay.episode > 1 || stremioWatched.size > 0);

  const openRecap = useCallback(async () => {
    if (!lastPlay) return;
    setRecapOpen(true);
    setRecapLoading(true);
    try {
      const [{ buildSpoilerFreeRecap }, { tmdbSeasonEpisodes }] = await Promise.all([
        import("@/lib/continuity/narrative-recap"),
        import("@/lib/providers/tmdb"),
      ]);
      type RecapEp = import("@/lib/continuity/narrative-recap").RecapEpisodeInput;
      let episodes: RecapEp[] = [];
      if (isAnime && animeEpisodes.length > 0) {
        episodes = animeEpisodes.map((e) => ({
          season: e.seasonNumber || 1,
          episode: e.number,
          name: e.title || undefined,
          overview: e.synopsis || undefined,
        }));
      } else {
        const seasonsToLoad: number[] = [];
        if (lastPlay.season > 1 && lastPlay.episode <= 3) {
          seasonsToLoad.push(lastPlay.season - 1);
        }
        seasonsToLoad.push(lastPlay.season);
        if (detail?.id && settingsRef.current.tmdbKey) {
          const loaded = await Promise.all(
            seasonsToLoad.map((s) =>
              tmdbSeasonEpisodes(settingsRef.current.tmdbKey, detail.id, s).catch(() => []),
            ),
          );
          episodes = loaded.flat().map((e) => ({
            season: e.seasonNumber,
            episode: e.episodeNumber,
            name: e.name || undefined,
            overview: e.overview || undefined,
          }));
        }
        if (episodes.length === 0 && cinemetaFull?.videos?.length) {
          episodes = cinemetaFull.videos
            .filter(
              (v): v is typeof v & { season: number; episode: number } =>
                typeof v.season === "number" &&
                v.season >= 1 &&
                typeof v.episode === "number" &&
                v.episode >= 1,
            )
            .map((v) => ({
              season: v.season,
              episode: v.episode,
              name: v.title || v.name || undefined,
              overview: v.overview || v.description || undefined,
            }));
        }
      }
      const resumeEntry =
        readResumeEntry(meta.id, lastPlay.season, lastPlay.episode) ??
        (detail?.imdbId ? readResumeEntry(detail.imdbId, lastPlay.season, lastPlay.episode) : null);
      const positionSec =
        resumeEntry && resumeEntry.ms > 0 ? Math.floor(resumeEntry.ms / 1000) : undefined;
      const recap = buildSpoilerFreeRecap({
        seriesName: title || meta.name,
        episodes,
        cast: detail?.cast?.slice(0, 6).map((c) => ({
          name: c.name,
          character: c.character || undefined,
          profile: c.profilePath ?? undefined,
        })),
        currentEpisode: {
          season: lastPlay.season,
          episode: lastPlay.episode,
          positionSec,
        },
        isEpisodeWatched: (s, e) => {
          const ids = detail?.imdbId ? [meta.id, detail.imdbId] : [meta.id];
          const manual = ids.map((id) => manualWatchedState(id, s, e)).find((v) => v !== undefined);
          if (manual !== undefined) return manual;
          if (stremioWatched.has(`${s}:${e}`)) return true;
          return luma.document.completed?.some(({ ref }) => ref.kind === "catalog" &&
            ids.includes(ref.metaId) && ref.episode?.season === s && ref.episode.episode === e) ?? false;
        },
      });
      setRecapData(recap);
    } finally {
      setRecapLoading(false);
    }
  }, [animeEpisodes, cinemetaFull?.videos, detail?.cast, detail?.id, detail?.imdbId, isAnime, lastPlay, luma.document.completed, meta.id, meta.name, stremioWatched, title]);

  const handleRecapResume = useCallback(
    (rewindSec?: number) => {
      if (rewindSec && rewindSec > 0 && lastPlay) {
        const entry =
          readResumeEntry(meta.id, lastPlay.season, lastPlay.episode) ??
          (detail?.imdbId ? readResumeEntry(detail.imdbId, lastPlay.season, lastPlay.episode) : null);
        if (entry && entry.ms > 0) {
          void smartPlay(false, Math.max(0, entry.ms / 1000 - rewindSec));
          return;
        }
      }
      void smartPlay(false);
    },
    [detail?.imdbId, lastPlay, meta.id, smartPlay],
  );

  const smartPlayLabel = inSession && !liveContext
    ? t("Play Together")
    : isSeries && lastPlay
      ? t("Resume S{s}:E{e}", { s: lastPlay.season, e: lastPlay.episode })
      : hasNativeDesktopUx() && !isSeries && movieResumeMs > 0
        ? t("Resume at {time}", { time: `${Math.floor(movieResumeMs / 60000)}:${String(Math.floor(movieResumeMs / 1000) % 60).padStart(2, "0")}` })
        : t("Play");

  const heroPills = (
    <>
      {year && (
        <Pill
          onClick={() => {
            const n = Number(String(year).slice(0, 4));
            if (Number.isFinite(n)) {
              openFilter({ kind: "year", mediaType: isSeries ? "tv" : "movie", value: n });
            }
          }}
        >
          {year}
        </Pill>
      )}
      {inLocalLibrary && (
        <Pill>
          <span className="flex items-center gap-1.5">
            <HardDrive size={12} strokeWidth={2.4} />
            {t("In your local library")}
          </span>
        </Pill>
      )}
      <HeroRatings
        rating={rating}
        isAnime={isAnime}
        scores={scores}
        mdblist={mdblist}
        imdbId={detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null)}
        mediaType={meta.type === "movie" ? "movie" : "show"}
        ratingSource={imdbRatingValue != null ? "imdb" : "tmdb"}
        animeImdbRating={harborImdbRating}
        onOpenUrl={openUrl}
      />
      {runtime && (
        <Pill
          onClick={() => {
            if (isSeries) {
              document
                .querySelector("[data-episodes], [data-anime-episodes]")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
              return;
            }
            const minutes = parseInt(String(runtime), 10);
            if (Number.isFinite(minutes)) {
              openFilter({ kind: "runtime", mediaType: "movie", value: minutes });
            }
          }}
        >
          {runtime}
        </Pill>
      )}
      {meta.addonOrigin ? (
        <span className="inline-flex h-7 items-center gap-2 rounded-lg border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/80 ps-1.5 pe-2.5 text-[12.5px] font-medium text-ink-muted backdrop-blur-md">
          {meta.addonOrigin.logo ? (
            <img
              src={meta.addonOrigin.logo}
              alt=""
              draggable={false}
              className="h-4.5 w-4.5 rounded-full object-cover"
            />
          ) : (
            <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full bg-raised text-[10px] font-semibold text-ink">
              {meta.addonOrigin.name.charAt(0).toUpperCase()}
            </span>
          )}
          {meta.addonOrigin.name}
        </span>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {genres.slice(0, 3).map((g) => {
            const map = isSeries ? TV_GENRES : MOVIE_GENRES;
            const id = map[g];
            return (
              <Pill
                key={g}
                onClick={
                  id
                    ? () => openFilter({ kind: "genre", mediaType: isSeries ? "tv" : "movie", name: g, id })
                    : undefined
                }
              >
                {g}
              </Pill>
            );
          })}
        </div>
      )}
    </>
  );

  useEffect(() => {
    if (isMobileTauri()) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "Escape") {
        if (trailerOpen) {
          e.preventDefault();
          setTrailerOpen(false);
        } else if (layoutEdit) {
          e.preventDefault();
          setLayoutEdit(false);
        } else if (canGoBack) {
          e.preventDefault();
          goBack();
        }
        return;
      }
      if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        void smartPlay(false);
      } else if (e.key === "w" || e.key === "W") {
        e.preventDefault();
        handleToggleWatchlist();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canGoBack, goBack, handleToggleWatchlist, layoutEdit, smartPlay, trailerOpen]);

  if (isMobileTauri()) {
    return (
      <Suspense fallback={null}>
        <MobileDetail
          meta={meta}
          playMeta={playMeta}
          title={title}
          logo={logo}
          backdrop={backdrop}
          year={year}
          rating={rating}
          runtime={runtime}
          overview={overview}
          isSeries={isSeries}
          isAnime={isAnime}
          detail={detail}
          recommendations={recommendations}
          similar={similar}
          cinemetaVideos={cinemetaFull?.videos}
          stremioWatched={stremioWatched}
          imdbId={detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null)}
          traktConnected={traktConnected}
          simklConnected={simklConnected}
          resumeSeason={lastPlay?.season ?? episodeHint?.season}
          resumeEpisode={lastPlay?.episode ?? episodeHint?.episode}
          animeEpisodes={animeEpisodes}
          franchise={franchise}
          animeCanonicalId={animeCanonicalId}
          inWatchlist={inWatchlist}
          onToggleWatchlist={handleToggleWatchlist}
          onPlay={() => void smartPlay(false)}
          playLabel={smartPlayLabel}
          trailerCandidate={trailerCandidate}
        />
      </Suspense>
    );
  }

  return (
    <main
      ref={scrollRef}
      data-title-detail
      className="absolute inset-0 z-30 overflow-y-auto bg-canvas"
    >
      <section className="relative">
        <div
          data-tauri-drag-region
          className="harbor-bleed-stremio relative h-[74vh] min-h-[580px] max-h-[820px] overflow-hidden"
        >
          <div className="vayra-hero-fade-bottom pointer-events-none absolute inset-0 overflow-hidden">
            {carouselOn ? (
              backdropPool.map((b, i) => (
                <img
                  key={b}
                  src={b}
                  alt=""
                  decoding="async"
                  fetchPriority={i === 0 ? "high" : "low"}
                  loading={i < 3 ? "eager" : "lazy"}
                  className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[1200ms] ${i === backdropIdx ? "opacity-100" : "opacity-0"}`}
                />
              ))
            ) : backdrop ? (
              <HeroBackdrop url={backdrop} />
            ) : (
              <div className="absolute inset-0 animate-pulse bg-white/[0.02]" />
            )}
            {settings.detailTrailerAutoplay && trailerCandidate && (
              <Suspense fallback={null}>
                <DetailHeroTrailer candidateId={trailerCandidate} paused={trailerOpen} />
              </Suspense>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0c141b]/68 via-[#0c141b]/20 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r rtl:bg-gradient-to-l from-[#0c141b]/78 via-[#0c141b]/34 to-transparent" />
          </div>

          <div className="absolute inset-x-0 bottom-0 px-8 pb-12 sm:px-12">
            <div className={awardsInDescription ? "max-w-3xl" : undefined}>
              {tagline && !loading && !detectingAnime && (
                <p
                  className={`mb-3.5 text-[12px] font-semibold uppercase tracking-[0.22em] ${
                    awardsInDescription
                      ? "text-white/85 [text-shadow:0_1px_12px_rgba(0,0,0,0.7)]"
                      : "max-w-3xl text-ink-subtle"
                  }`}
                >
                  {tagline}
                </p>
              )}
              <TitlePlate title={title} logo={logo} loading={loading} />
              {awardsInDescription ? (
                <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink-muted">
                  {heroPills}
                </div>
              ) : (
                <div className="mt-5 flex items-center justify-between gap-8">
                  <div className="flex max-w-3xl flex-wrap items-center gap-2 text-[13px] font-medium text-ink-muted">
                    {heroPills}
                  </div>
                  {heroAwardsCorner && <div className="shrink-0">{heroAwardsCorner}</div>}
                </div>
              )}
              <div
                ref={actionRowRef}
                className={`mt-7 flex ${awardsInDescription ? "" : "w-fit max-w-full "}items-center gap-2.5 [&>*]:shrink-0`}
              >
                {upcoming ? (
                  <UpcomingCta detail={detail} onTry={() => smartPlay()} />
                ) : (
                  <PlayModeHint>
                  <button
                    type="button"
                    onClick={() => smartPlay(false)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      void smartPlay(true);
                    }}
                    className="inline-flex h-11 items-center gap-2.5 rounded-full bg-ink px-6 text-[14.5px] font-semibold tracking-[-0.01em] text-canvas shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)] transition-[opacity,transform] duration-150 hover:opacity-92 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98]"
                  >
                    <Play size={17} fill="currentColor" />
                    {smartPlayLabel}
                  </button>
                  </PlayModeHint>
                )}
                {!upcoming && !isAnime && (
                  <PlayOnMacButton
                    meta={playMeta}
                    episode={isSeries ? (lastPlay ?? { season: 1, episode: 1 }) : undefined}
                  />
                )}
                {hasNativeDesktopUx() && actionStage < 2 && (
                  <button
                    type="button"
                    onClick={() => void smartPlay(true)}
                    className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/85 px-4.5 text-[13.5px] font-medium text-ink backdrop-blur-xl transition-[color,background-color,border-color,transform] duration-150 hover:border-edge hover:bg-elevated focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98]"
                  >
                    {t("Choose another source")}
                  </button>
                )}
                {canShowRecap && actionStage < 2 && (
                  <button
                    type="button"
                    onClick={() => void openRecap()}
                    className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/85 px-4.5 text-[13.5px] font-medium text-ink backdrop-blur-xl transition-[color,background-color,border-color,transform] duration-150 hover:border-edge hover:bg-elevated focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98]"
                  >
                    <BookOpen size={15} strokeWidth={2.1} aria-hidden />
                    {t("Recap so far")}
                  </button>
                )}
                {actionStage < 2 && (
                  <button
                    type="button"
                    onClick={handleToggleWatchlist}
                    title={traktConnected ? t("Synced to Trakt") : t("Saved locally. Connect Trakt in Settings to sync.")}
                    className={`inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full border px-4.5 text-[13.5px] font-medium backdrop-blur-xl transition-[color,background-color,border-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98] ${
                      inWatchlist
                        ? "border-accent/45 bg-accent/16 text-ink hover:bg-accent/22"
                        : "border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/85 text-ink hover:border-edge hover:bg-elevated"
                    }`}
                  >
                    {inWatchlist ? (
                      <>
                        <Check size={16} strokeWidth={2.4} className="text-accent" />
                        {t("In Watchlist")}
                      </>
                    ) : (
                      <>
                        <Plus size={16} strokeWidth={2.1} />
                        {t("Add to Watchlist")}
                      </>
                    )}
                  </button>
                )}
                <HeroActionOverflow
                  meta={meta}
                  isFav={isFav}
                  onToggleFavorite={() =>
                    toggleFavorite({
                      id: meta.id,
                      type: meta.type,
                      name: title || meta.name,
                      poster: meta.poster ?? detail?.poster,
                    })
                  }
                  hasTrailer={!!trailerCandidate}
                  onTrailer={() => setTrailerOpen(true)}
                  canDownload={meta.type === "movie"}
                  showWatched={settings.showWatchedButton && meta.type === "movie"}
                  watchedMark={watchedMark}
                  onWatched={markThisMovieWatched}
                  showSync
                  listItem={listSeed}
                  inWatchlist={inWatchlist}
                  onToggleWatchlist={handleToggleWatchlist}
                  simkl={{
                    harborId: isAnime ? (animeCanonicalId ?? meta.id) : meta.id,
                    type: meta.type === "movie" ? "movie" : "series",
                  }}
                  anilist={isAnime ? { harborId: animeCanonicalId ?? meta.id } : null}
                />
                {liveContext && (
                  <button
                    type="button"
                    onClick={promoteMetaToRoot}
                    className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/85 px-4.5 text-[13.5px] font-medium text-ink-muted backdrop-blur-xl transition-colors hover:border-edge hover:bg-elevated hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    {meta.type === "series" || meta.type === "tv"
                      ? t("Open in TV Shows")
                      : meta.type === "anime"
                        ? t("Open in Anime")
                        : t("Open in Movies")}
                  </button>
                )}
              </div>
              </div>
          </div>
        </div>
      </section>

      <div data-tauri-drag-region className="flex flex-col gap-14 px-8 pb-24 pt-12 sm:px-12">
        {(overview || heroAwardsInline) && (
          <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:gap-10">
            {overview && <Synopsis text={overview} />}
            {heroAwardsInline && (
              <div className="lg:ms-auto lg:shrink-0">{heroAwardsInline}</div>
            )}
          </div>
        )}
        {loading && (meta.type === "series" || isAnime) && <EpisodeGridSkeleton />}

        {isAnime && streamers.length > 0 && <FadeInUp><StreamingLinks streamers={streamers} /></FadeInUp>}

        {!isAnime && watchProviders.length > 0 && <FadeInUp><WatchOn providers={watchProviders} /></FadeInUp>}

        {!liveContext && detail && isAnime && (animeEpisodes.length > 1 || franchise.length > 1) && (
          <FadeInUp>
            <Suspense fallback={<EpisodeGridSkeleton />}>
              <AnimeEpisodes
                meta={playMeta}
                episodes={animeEpisodes}
                franchise={franchise}
                currentId={currentFranchiseId}
                scrollRef={scrollRef}
                trackId={animeCanonicalId ?? undefined}
                imdbId={
                  detail.imdbId ??
                  animeEpisodes.find((e) => e.imdbId)?.imdbId ??
                  (meta.id.startsWith("tt") ? meta.id : null)
                }
              />
            </Suspense>
          </FadeInUp>
        )}

        {!liveContext && detail && !isAnime && isSeries && detail.seasons.length > 0 && (
          <FadeInUp>
            <Suspense fallback={<EpisodeGridSkeleton />}>
              <SeriesEpisodes
                meta={playMeta}
                tvId={detail.id}
                imdbId={detail.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null)}
                seasons={detail.seasons}
                lastEpisodeAir={detail.lastEpisodeAir}
                scrollRef={scrollRef}
                cinemetaVideos={cinemetaFull?.videos}
                stremioWatched={stremioWatched}
                resumeSeason={lastPlay?.season}
                resumeEpisode={lastPlay?.episode}
              />
            </Suspense>
          </FadeInUp>
        )}

        {!liveContext &&
          !loading &&
          (!detail || detail.seasons.length === 0) &&
          !isAnime &&
          (isSeries || (addonNative && (meta.type === "channel" || meta.type === "tv"))) &&
          cinemetaFull?.videos &&
          (addonNative
            ? cinemetaFull.videos.length > 0
            : cinemetaFull.videos.some((v) => v.season != null && v.season > 0 && v.episode != null)) && (
            <Suspense fallback={<EpisodeGridSkeleton />}>
              {hasProgrammeGuide(cinemetaFull)
                ? <FadeInUp><ProgrammeSchedule programmes={programmesOf(cinemetaFull.videos)} /></FadeInUp>
                : <FadeInUp><CinemetaEpisodes meta={playMeta} videos={cinemetaFull.videos} /></FadeInUp>}
            </Suspense>
          )}

        {(() => {
          const railSections: DetailSection[] = [];
          if (detail && (detail.directors.length > 0 || detail.creators.length > 0 || detail.writers.length > 0)) {
            railSections.push({
              key: "crew",
              label: t("Crew"),
              minHeight: 160,
              node: (
                <div className="grid grid-cols-1 gap-x-12 gap-y-6 border-b border-edge-soft pb-12 sm:grid-cols-2 lg:grid-cols-3">
                  {detail.directors.length > 0 && (
                    <Credit label={detail.directors.length === 1 ? t("Director") : t("Directors")} people={detail.directors} />
                  )}
                  {detail.creators.length > 0 && (
                    <Credit label={detail.creators.length === 1 ? t("Creator") : t("Creators")} people={detail.creators} />
                  )}
                  {detail.writers.length > 0 && (
                    <Credit label={detail.writers.length === 1 ? t("Writer") : t("Writers")} people={detail.writers.slice(0, 6)} />
                  )}
                  {detail.producers.length > 0 && (
                    <Credit label={t("Producers")} people={detail.producers.slice(0, 6)} />
                  )}
                  {detail.cinematography.length > 0 && (
                    <Credit label={t("Cinematography")} people={detail.cinematography} />
                  )}
                  {detail.composer.length > 0 && (
                    <Credit label={t("Music")} people={detail.composer} />
                  )}
                  {detail.editor.length > 0 && (
                    <Credit label={detail.editor.length === 1 ? t("Editor") : t("Editors")} people={detail.editor} />
                  )}
                </div>
              ),
            });
          }
          if (detail && detail.cast.length > 0) {
            railSections.push({
              key: "cast",
              label: t("Cast"),
              minHeight: 240,
              node: (
                <Row title={t("Cast · {n}", { n: detail.cast.length })} min={128}>
                  {detail.cast.map((c, i) => (
                    <CastCard key={`${c.id}-${i}`} cast={c} />
                  ))}
                </Row>
              ),
            });
          }
          if (detail?.collection) {
            railSections.push({
              key: "collection",
              label: t("Collection"),
              node: <CollectionRow collection={detail.collection} currentId={meta.id} />,
            });
          }
          if (recommendations.length > 0) {
            railSections.push({
              key: "moreLikeThis",
              label: t("More Like This"),
              node: (
                <Row title={t("More Like This")}>
                  {recommendations.map((r) => (
                    <PickCard key={r.id} meta={r} />
                  ))}
                </Row>
              ),
            });
          }
          if (similar.length > 0) {
            railSections.push({
              key: "similar",
              label: t("You Might Also Like"),
              node: (
                <Row title={t("You Might Also Like")}>
                  {similar.map((r) => (
                    <PickCard key={`s-${r.id}`} meta={r} />
                  ))}
                </Row>
              ),
            });
          }
          if (detail) {
            railSections.push({
              key: "mediaGallery",
              label: t("Media"),
              node: (
                <Suspense fallback={null}>
                  <MediaGallery detail={detail} title={title} logo={logo} metaId={meta.id} />
                </Suspense>
              ),
            });
          }
          if (isAnime) {
            railSections.push({
              key: "animeAwards",
              label: t("Awards"),
              minHeight: 160,
              node: (
                <Suspense fallback={null}>
                  <AnimeAwardsBlock
                    name={
                      animeAwardLookupName(releaseYearNum, title, meta.name, detail?.title) ??
                      stickyAwardName.current ??
                      title
                    }
                    year={releaseYearNum}
                  />
                </Suspense>
              ),
            });
          }
          if (detail && awards) {
            railSections.push({
              key: "awards",
              label: t("Awards & Recognition"),
              minHeight: 200,
              node: (
                <Suspense fallback={null}>
                  <AwardsBlock awards={awards} />
                </Suspense>
              ),
            });
          }
          if (detail) {
            railSections.push({
              key: "info",
              label: t("Information"),
              minHeight: 200,
              node: <InfoBlock detail={detail} isAnime={isAnime} />,
            });
          }
          if (!isAnime && settings.showTraktComments === true) {
            railSections.push({
              key: "traktComments",
              label: t("Comments"),
              minHeight: 120,
              node: (
                <Suspense fallback={null}>
                  <TraktComments resolution={traktResolution} />
                </Suspense>
              ),
            });
          }
          if (isAnime && settings.showAnilistComments === true) {
            railSections.push({
              key: "anilistComments",
              label: t("AniList Comments"),
              minHeight: 120,
              node: (
                <Suspense fallback={null}>
                  <AnilistComments harborId={animeCanonicalId ?? meta.id} />
                </Suspense>
              ),
            });
          }
          if (!isAnime) {
            railSections.push({
              key: "letterboxdPanel",
              label: t("Letterboxd"),
              minHeight: 120,
              node: (
                <Suspense fallback={null}>
                  <LetterboxdPanel
                    meta={meta}
                    imdbId={detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null)}
                  />
                </Suspense>
              ),
            });
            railSections.push({
              key: "letterboxdReviews",
              label: t("Letterboxd Reviews"),
              minHeight: 120,
              node: (
                <Suspense fallback={null}>
                  <LetterboxdReviews
                    meta={meta}
                    imdbId={detail?.imdbId ?? (meta.id.startsWith("tt") ? meta.id : null)}
                  />
                </Suspense>
              ),
            });
          }
          if (railSections.length === 0) return null;
          const railKeys = railSections.map((s) => s.key);
          const persist = (next: DetailCustomization) => {
            setLayout(next);
            saveDetailCustomization(next);
          };
          const hasChanges = layout.order.length > 0 || layout.hidden.length > 0;
          const wrappedSections = railSections.map((section) => ({
            ...section,
            node: (
              <SectionErrorBoundary label={section.label} compact resetKey={meta.id}>
                {section.node}
              </SectionErrorBoundary>
            ),
          }));
          return (
            <>
              <div className="flex items-center justify-end gap-2">
                {layoutEdit && hasChanges && (
                  <button
                    onClick={() => persist(resetDetailCustomization())}
                    className="flex h-8 items-center gap-1.5 rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/85 px-3 text-[12px] font-medium text-ink-muted transition-colors hover:bg-elevated hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    <RotateCcw size={12} strokeWidth={2.2} />
                    {t("Reset")}
                  </button>
                )}
                <button
                  onClick={() => setLayoutEdit((v) => !v)}
                  className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
                    layoutEdit
                      ? "border-accent/45 bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 hover:bg-accent/22"
                      : "border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/80 text-ink-muted hover:bg-elevated hover:text-ink"
                  }`}
                >
                  <Pencil size={12} strokeWidth={2.4} className={layoutEdit ? "text-accent" : undefined} />
                  {layoutEdit ? t("Done editing") : t("Customize layout")}
                </button>
              </div>
              <FadeInUp>
              <ContentRails
                sections={wrappedSections}
                custom={layout}
                editMode={layoutEdit}
                onMove={(k, d) => persist(moveSection(layout, railKeys, k, d))}
                onToggleHidden={(k) => persist(toggleSectionHidden(layout, k))}
              />
              </FadeInUp>
            </>
          );
        })()}

        {!loading && !detail && detailError && !isAnime && !addonNative && (
          <div
            role="alert"
            className="vayra-surface flex flex-wrap items-center justify-between gap-4 px-5 py-4"
          >
            <p className="text-[13.5px] text-ink-muted">
              {t("Could not load full details right now. You can still play or try again.")}
            </p>
            <button
              type="button"
              onClick={() => setDetailRetry((n) => n + 1)}
              className="mac-secondary-button shrink-0"
            >
              {t("Try again")}
            </button>
          </div>
        )}

        {!loading && !detail && !detailError && !isAnime && !addonNative && !settings.tmdbKey && (
          <div className="rounded-2xl border border-dashed border-edge px-6 py-12 text-center text-[14px] text-ink-muted">
            {t("Add a TMDB key in Settings to see cast, related titles, and trailers here.")}
          </div>
        )}
      </div>
      <BackToTop scrollRef={scrollRef} />
      {trailerOpen && trailerCandidate && (
        <Suspense fallback={null}>
          <TrailerOverlay
            id={trailerCandidate}
            title={title}
            logo={logo}
            onClose={() => setTrailerOpen(false)}
          />
        </Suspense>
      )}
      {recapOpen && (
        <Suspense fallback={null}>
          <NarrativeRecapModal
            recap={recapData}
            loading={recapLoading}
            onClose={() => setRecapOpen(false)}
            onResume={handleRecapResume}
          />
        </Suspense>
      )}
    </main>
  );
}
