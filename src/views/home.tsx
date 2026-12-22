import { isCompletedPlayback, isHiddenByLifecycle, useSeriesLifecycleVersion } from "@/lib/continuity";
import { LogIn } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BackToTop } from "@/components/back-to-top";
import { ContinueCard } from "@/components/continue-card";
import type { Slide } from "@/components/hero-carousel";
import { TmdbNudge } from "@/components/nudge";
import { Row, ScrollRootContext } from "@/components/row";
import {
  addListRow,
  applyHomeRowCustomization,
  effectiveOrder,
  moveRow,
  renameRow,
  resetHomeRows,
  toggleHeroSource,
  toggleRowHidden,
  toggleRowNumerals,
  type HomeRowCustomization,
} from "@/lib/home-customization";
import { useCustomLists } from "@/lib/custom-lists";
import { StreamingRail } from "@/components/streaming-rail";
import { TopRankCard } from "@/components/top-rank-card";
import { hasTmdbProviderAddon, loadAddonRows, userAddonsCached, type AddonRow } from "@/lib/addons";
import { isAnimeRow } from "@/views/anime";
import { buildArabicHomeRows } from "@/lib/arabic/home-rows";
import { useAuth } from "@/lib/auth";
import { type Meta } from "@/lib/cinemeta";
import { t, useT, useUiLanguage } from "@/lib/i18n";
import { useSettings, type StreamingService } from "@/lib/settings";
import { profileFromMeta, trackEvent } from "@/lib/discover";
import { publishResumeStates } from "@/lib/hover-preview/store";
import { readResumeEntry, saveResumeBatch } from "@/lib/resume";
import { dismissCw, isCwDismissed, restoreDismissedCw, useCwDismissVersion } from "@/lib/cw-dismiss";
import { emitAppFeedback } from "@/lib/app-feedback";
import { listLocalCw, localCwVersion, subscribeLocalCw } from "@/lib/local-cw";
import { localCwToLibraryItem } from "@/lib/local-cw-item";
import { useLuma, type LumaResumeEntry } from "@/lib/luma";
import { unifiedResumes } from "@/lib/unified-resumes";
import { isLibraryItemWatched } from "@/lib/trakt/library-key";
import { dismissManualWatched, manualWatchedLibraryItems, manualWatchedVersion, subscribeManualWatched } from "@/lib/manual-watched";
import { movieWatchedVersion, subscribeMovieWatched } from "@/lib/movie-watched";
import { repairLibraryNames } from "@/lib/stremio-repair";
import {
  cwSortKey,
  episodeFromVideoId,
  isAnimeCwItem,
  isCwMember,
  library,
  type LibraryItem,
} from "@/lib/stremio";
import { useTrakt } from "@/lib/trakt/provider";
import { buildTraktHomeRows } from "@/lib/trakt/home-rails";
import { fetchWatchedKeySet } from "@/lib/trakt/history";
import { recentlyPlayed, subscribePlayback, type WatchedSet } from "@/lib/playback-history";
import { detectAnimeForCw, useDetectedAnimeVersion } from "@/lib/anime-detect";
import { buildSimklHomeRows } from "@/lib/simkl/home-rails";
import { loadSimklWatchedMap, loadSimklStatusMap, type WatchlistStatus } from "@/lib/simkl/list-status";
import { fetchSimklPlaybackItems } from "@/lib/simkl/playback";
import { useSimkl } from "@/lib/simkl/provider";
import { useAnilist } from "@/lib/anilist/provider";
import { loadAnilistWatchedMap } from "@/lib/anilist/watched-map";
import { useLetterboxd } from "@/lib/stremboxd/provider";
import { buildLetterboxdHomeRows } from "@/lib/stremboxd/home-rails";
import { type MediaEntry } from "@/lib/media-favorites";
import { useLocalWatchlist } from "@/lib/local-watchlist";
import { useScrollMemory, useView } from "@/lib/view";
import { CustomizableRows } from "./home/customizable-rows";
import { CustomizeBar } from "./home/customize-bar";
import { CWSection } from "./home/cw-section";
import { useCwAdvance } from "./home/hooks/use-cw-advance";
import { usePinnedRows } from "./home/hooks/use-pinned-rows";
import {
  buildAnimeHomeRows,
  buildCinemetaRows,
  buildTmdbRows,
  interleaveAnimeRows,
  isStreamingServiceRow,
  MAX_PER_ROW,
  mergeRows,
  mixAnimeIntoHeroPool,
} from "./home/home-rows";
import type { HomeRow } from "./home/home-types";
import { RowSkeleton } from "./home/row-skeleton";
import type { SourceRow } from "@/lib/custom-sources";
import { hasNativeDesktopUx, isMobileTauri } from "@/lib/platform";
import { MacPersonalSections } from "./home/mac-personal-sections";
import { MacDiscoveryBanner } from "./home/mac-discovery-banner";
import { ActiveRoomBanner } from "./home/active-room-banner";
import { LumaResumeCard } from "./home/luma-resume-section";
import {
  clearLibrarySnapshot,
  readHomeSnapshot,
  readLibrarySnapshot,
  writeHomeSnapshot,
  writeLibrarySnapshot,
} from "./home/home-snapshot";
import { HOME_CATALOG_TIMEOUT_MS, withRequestTimeout } from "@/lib/request-outcome";

const HeroCarousel = lazy(() => import("@/components/hero-carousel").then((m) => ({ default: m.HeroCarousel })));
const CollectionsRow = lazy(() => import("@/components/collections-row").then((m) => ({ default: m.CollectionsRow })));
const AddSourceModal = lazy(() => import("@/components/add-source-modal").then((m) => ({ default: m.AddSourceModal })));
const MobileHome = lazy(() => import("@/mobile/home").then((m) => ({ default: m.MobileHome })));
const SyncConflictBanner = lazy(() =>
  import("@/components/sync-conflict-banner").then((m) => ({ default: m.SyncConflictBanner })),
);

export function Home({ active = true }: { active?: boolean }) {
  const { authKey, user } = useAuth();
  const luma = useLuma();
  const { openSettings } = useView();
  const { settings, update } = useSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const t = useT();
  const uiLang = useUiLanguage();
  const [editMode, setEditMode] = useState(false);
  const [isAddSourceModalOpen, setAddSourceModalOpen] = useState(false);
  const initialSnapRef = useRef<ReturnType<typeof readHomeSnapshot> | undefined>(undefined);
  if (initialSnapRef.current === undefined) {
    initialSnapRef.current = readHomeSnapshot(settings, uiLang, { userId: user?._id, authKey });
  }
  const [rows, setRows] = useState<HomeRow[]>(() => initialSnapRef.current?.rows ?? []);
  const [hydratedFromSnapshot, setHydratedFromSnapshot] = useState<boolean>(
    () => (initialSnapRef.current?.rows.length ?? 0) > 0,
  );
  const [catalogStatus, setCatalogStatus] = useState<"loading" | "done" | "error">("loading");
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [animeRows, setAnimeRows] = useState<HomeRow[]>([]);
  const [arabicRows, setArabicRows] = useState<HomeRow[]>([]);
  const [traktRows, setTraktRows] = useState<HomeRow[]>([]);
  const [simklRows, setSimklRows] = useState<HomeRow[]>([]);
  const [letterboxdRows, setLetterboxdRows] = useState<HomeRow[]>([]);
  const [simklCw, setSimklCw] = useState<LibraryItem[]>([]);
  const [traktWatched, setTraktWatched] = useState<Set<string>>(() => new Set());
  const [simklWatchedMap, setSimklWatchedMap] = useState<Map<string, Set<string>>>(() => new Map());
  const [simklStatusMap, setSimklStatusMap] = useState<Map<string, WatchlistStatus>>(() => new Map());
  const [anilistWatchedMap, setAnilistWatchedMap] = useState<Map<string, Set<string>>>(() => new Map());
  const [localWatched, setLocalWatched] = useState<WatchedSet>(() => recentlyPlayed());
  useEffect(() => subscribePlayback(() => setLocalWatched(recentlyPlayed())), []);
  const [heroPool, setHeroPool] = useState<Meta[]>(() => initialSnapRef.current?.hero ?? []);
  const [items, setItems] = useState<LibraryItem[]>(() =>
    authKey ? (readLibrarySnapshot(user?._id) ?? []) : [],
  );
  const cwVersion = useCwDismissVersion();
  const lifecycleVer = useSeriesLifecycleVersion();
  const [tmdbProvidedByAddon, setTmdbProvidedByAddon] = useState(false);
  const [addonsTick, setAddonsTick] = useState(0);
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: simklConnected } = useSimkl();
  const { isConnected: anilistConnected } = useAnilist();
  const letterboxd = useLetterboxd();
  const rowsRef = useRef<HomeRow[]>([]);
  const loadingRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  const loadMore = useCallback((rowKey: string) => {
    if (loadingRef.current.has(rowKey)) return;
    const row = rowsRef.current.find((r) => r.key === rowKey);
    if (!row || !row.fetcher || !row.hasMore || row.metas.length === 0) return;
    if (row.metas.length >= MAX_PER_ROW) return;
    loadingRef.current.add(rowKey);
    const next = row.page + 1;
    row
      .fetcher(next)
      .then((more) => {
        setRows((rs) =>
          rs.map((r) => {
            if (r.key !== rowKey) return r;
            const ids = new Set(r.metas.map((m) => m.id));
            const fresh = more.filter((m) => !ids.has(m.id));
            const combined = [...r.metas, ...fresh];
            const reachedCap = combined.length >= MAX_PER_ROW;
            return {
              ...r,
              metas: reachedCap ? combined.slice(0, MAX_PER_ROW) : combined,
              page: next,
              hasMore: !reachedCap && fresh.length > 0,
            };
          }),
        );
      })
      .catch(() => {})
      .finally(() => {
        loadingRef.current.delete(rowKey);
      });
  }, []);

  useEffect(() => {
    const onAddonsChanged = () => setAddonsTick((t) => t + 1);
    window.addEventListener("vayra:addons-changed", onAddonsChanged);
    return () => window.removeEventListener("vayra:addons-changed", onAddonsChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const diagnostics = { failed: false };
    const emptyBuilt = () => { diagnostics.failed = true; return { rows: [] as HomeRow[], hero: [] as Meta[] }; };
    setCatalogStatus("loading");
    const request = (async () => {
      const currentSettings = settingsRef.current;
      const isClassic = currentSettings.homeMode === "classic";
      const includeAddonCatalogs = isClassic || currentSettings.homeShowAllAddonRows;
      const preview = (batch: { rows: HomeRow[]; hero: Meta[] }) => {
        if (cancelled || rowsRef.current.length > 0 || !batch.rows.length) return;
        setRows(batch.rows);
        if (batch.hero.length) setHeroPool(batch.hero);
      };
      // Only fetch addon catalogs when classic mode or explicit opt-in is enabled.
      const addonsPromise = includeAddonCatalogs
        ? loadAddonRows(authKey, {
            dedup: !isClassic,
            diagnostics,
            onFirstRow: isClassic
              ? (row) => preview({ rows: mergeRows([], [row], { dedup: false }), hero: [] })
              : undefined,
          }).catch(
            () => { diagnostics.failed = true; return [] as AddonRow[]; },
          )
        : Promise.resolve([] as AddonRow[]);

      let built: { rows: HomeRow[]; hero: Meta[] } = { rows: [], hero: [] };
      if (!isClassic) {
        built = currentSettings.tmdbKey
          ? await buildTmdbRows(currentSettings, diagnostics, preview).catch(emptyBuilt)
          : await buildCinemetaRows(diagnostics, preview).catch(emptyBuilt);
        if (!cancelled && currentSettings.tmdbKey && built.rows.length === 0) {
          built = await buildCinemetaRows(diagnostics, preview).catch(emptyBuilt);
        }
      }
      if (cancelled) return;
      if (!isClassic && !(diagnostics.failed && built.rows.length === 0 && rowsRef.current.length > 0)) {
        if (includeAddonCatalogs) setRows(built.rows);
        if (built.hero.length > 0 || !diagnostics.failed) {
          setHeroPool(built.hero);
        }
      }

      const addons = await addonsPromise;
      if (cancelled) return;
      const filtered = !includeAddonCatalogs
        ? []
        : isClassic
          ? addons
          : addons.filter((a) => !isAnimeRow(a) && !isStreamingServiceRow(a.name));
      const merged = filtered.length ? mergeRows(built.rows, filtered, { dedup: !isClassic }) : built.rows;
      if (!(diagnostics.failed && merged.length === 0 && rowsRef.current.length > 0)) {
        setRows(merged);
      }
      setHydratedFromSnapshot(false);
      if (!diagnostics.failed && (merged.length > 0 || built.hero.length > 0)) {
        writeHomeSnapshot(currentSettings, uiLang, merged, built.hero, { userId: user?._id, authKey });
      }

      // Catalog readiness does not depend on the optional TMDB setup hint.
      if (authKey && !isClassic) {
        void userAddonsCached(authKey).then((installed) => {
          if (!cancelled) setTmdbProvidedByAddon(hasTmdbProviderAddon(installed));
        }).catch(() => {
          if (!cancelled) setTmdbProvidedByAddon(false);
        });
      } else {
        setTmdbProvidedByAddon(false);
      }
    })();
    void withRequestTimeout(request, HOME_CATALOG_TIMEOUT_MS, controller.signal).then(() => {
      if (!cancelled) {
        setHydratedFromSnapshot(false);
        setCatalogStatus(diagnostics.failed ? "error" : "done");
      }
    }, () => {
      if (cancelled) return;
      cancelled = true;
      setHydratedFromSnapshot(false);
      setCatalogStatus("error");
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    authKey,
    user?._id,
    settings.tmdbKey,
    settings.tmdbLanguage,
    settings.region,
    settings.homeMode,
    settings.homeShowAllAddonRows,
    settings.hideContent.anime,
    settings.hideContent.liveTv,
    settings.hideContent.sports,
    settings.hideContent.adult,
    addonsTick,
    catalogRetry,
    uiLang,
  ]);

  useEffect(() => {
    if (settings.hideContent.anime || settings.homeMode === "classic") {
      setAnimeRows([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const built = await buildAnimeHomeRows();
      if (cancelled) return;
      setAnimeRows(built);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [settings.hideContent.anime, settings.homeMode]);

  useEffect(() => {
    if (uiLang !== "ar" || settings.homeMode === "classic" || !settings.tmdbKey) {
      setArabicRows([]);
      return;
    }
    let cancelled = false;
    buildArabicHomeRows(settings.tmdbKey)
      .then((rs) => {
        if (!cancelled) setArabicRows(rs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [uiLang, settings.homeMode, settings.tmdbKey, settings.tmdbLanguage]);

  useEffect(() => {
    if (!traktConnected) {
      setTraktRows([]);
      setTraktWatched(new Set());
      return;
    }
    let cancelled = false;
    buildTraktHomeRows(settings.tmdbKey)
      .then((rs) => {
        if (!cancelled) setTraktRows(rs);
      })
      .catch(() => {});
    fetchWatchedKeySet()
      .then((set) => {
        if (!cancelled) setTraktWatched(set);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [traktConnected, settings.tmdbKey]);

  useEffect(() => {
    if (!simklConnected) {
      setSimklRows([]);
      return;
    }
    let cancelled = false;
    buildSimklHomeRows(settingsRef.current)
      .then((rs) => {
        if (!cancelled) setSimklRows(rs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    simklConnected,
    settings.tmdbKey,
    settings.simklHomeRailsEnabled,
    settings.simklUpNextRailEnabled,
    settings.simklTrendingRailEnabled,
    settings.simklGranularFilters.movies.plantowatch,
    settings.simklGranularFilters.shows.watching,
    settings.simklGranularFilters.shows.plantowatch,
    settings.simklGranularFilters.anime.watching,
    settings.simklGranularFilters.anime.plantowatch,
  ]);

  useEffect(() => {
    if (!simklConnected) {
      setSimklWatchedMap(new Map());
      setSimklStatusMap(new Map());
      return;
    }
    let cancelled = false;
    loadSimklWatchedMap()
      .then((map) => {
        if (!cancelled) setSimklWatchedMap(map);
      })
      .catch(() => {});
    loadSimklStatusMap()
      .then((map) => {
        if (!cancelled) setSimklStatusMap(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [simklConnected]);

  useEffect(() => {
    if (!simklConnected) {
      setSimklCw([]);
      return;
    }
    let cancelled = false;
    fetchSimklPlaybackItems()
      .then((cw) => {
        if (!cancelled) setSimklCw(cw);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [simklConnected]);

  useEffect(() => {
    if (!letterboxd.isActive) {
      setLetterboxdRows([]);
      return;
    }
    // Full mode needs session; public mode needs configSegment
    if (letterboxd.mode === "full" && !letterboxd.session) {
      setLetterboxdRows([]);
      return;
    }
    if (letterboxd.mode === "public" && !letterboxd.configSegment) {
      setLetterboxdRows([]);
      return;
    }
    let cancelled = false;
    buildLetterboxdHomeRows({
      configSegment: letterboxd.configSegment,
      selectedCatalogs: letterboxd.selectedCatalogs,
      hiddenCatalogs: letterboxd.hiddenCatalogs,
      catalogOrder: letterboxd.catalogOrder,
      session: letterboxd.session,
      listRefs: letterboxd.listRefs,
    })
      .then((rs) => {
        if (!cancelled) setLetterboxdRows(rs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    letterboxd.isActive,
    letterboxd.mode,
    letterboxd.configSegment,
    letterboxd.selectedCatalogs,
    letterboxd.hiddenCatalogs,
    letterboxd.catalogOrder,
    letterboxd.session,
    letterboxd.listRefs,
  ]);

  const trackedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!authKey) {
      setItems([]);
      clearLibrarySnapshot();
      return;
    }
    const cachedLib = readLibrarySnapshot(user?._id);
    if (cachedLib && cachedLib.length > 0) {
      setItems((prev) => (prev.length === 0 ? cachedLib : prev));
    }
    let cancelled = false;
    const load = () => {
      library(authKey)
        .then((libItems) => {
          if (cancelled) return;
          setItems(libItems);
          if (!luma.document.preferences.rememberActivity) return;
          writeLibrarySnapshot(user?._id, libItems);
          const importKey = `harbor.discover.libImported.${user?._id ?? "anon"}`;
          let importedSince = 0;
          try {
            importedSince = Number(localStorage.getItem(importKey) ?? 0) || 0;
          } catch {}
          const resumeEntries: { id: string; ms: number; season?: number; episode?: number; t?: number; durationMs?: number; cleared?: boolean }[] = [];
          for (const i of libItems) {
            const mt = Date.parse(i.state?.lastWatched ?? i._mtime ?? "");
            if (i.state?.timeOffset && i.state.timeOffset > 0) {
              const vid = i.state.video_id ?? "";
              const kitsuThreeSeg =
                /^(kitsu|mal|anilist|anidb):/.test(i._id) && vid.split(":").length === 3;
              const se = kitsuThreeSeg ? null : episodeFromVideoId(i.state.video_id);
              const s = i.state.season ?? (kitsuThreeSeg ? 1 : se?.season);
              const e = i.state.episode ?? (kitsuThreeSeg ? Number(vid.split(":")[2]) : se?.episode);
              const local = readResumeEntry(i._id, s, e);
              if (!local || (Number.isFinite(mt) && mt > local.t)) {
                resumeEntries.push({
                  id: i._id,
                  ms: i.state.timeOffset,
                  durationMs: i.state.duration,
                  cleared: isCompletedPlayback(i.state.timeOffset, i.state.duration),
                  season: s,
                  episode: e,
                  t: Number.isFinite(mt) ? mt : undefined,
                });
              }
            }
            if ((i.removed && !i.temp) || trackedRef.current.has(i._id)) continue;
            trackedRef.current.add(i._id);
            if (!Number.isFinite(mt) || Date.now() - mt > 14 * 864e5) continue;
            if (importedSince > 0 && mt <= importedSince) continue;
            const offset = i.state?.timeOffset ?? 0;
            // Imported offsets include seeks, previews and interrupted sessions.
            // Only explicit library additions are useful without a playback clock.
            if (!i.temp && offset === 0 && !i.state?.flaggedWatched) {
              trackEvent(
                i._id,
                "watchlist",
                profileFromMeta({
                  id: i._id,
                  type: i.type === "series" ? "series" : "movie",
                  name: i.name ?? "",
                  genres: i.isAnime ? ["Animation"] : undefined,
                }),
                mt,
              );
            }
          }
          saveResumeBatch(resumeEntries);
          try {
            localStorage.setItem(importKey, String(Date.now()));
          } catch {}
          void repairLibraryNames(authKey, libItems, user?._id ?? "", settings.tmdbKey);
        })
        .catch(console.error);
    };
    load();
    if (active) {
      const refresh = () => {
        if (document.visibilityState === "visible") load();
      };
      window.addEventListener("focus", refresh);
      document.addEventListener("visibilitychange", refresh);
      const poll = window.setInterval(() => {
        if (document.visibilityState === "visible") load();
      }, 30000);
      return () => {
        cancelled = true;
        window.removeEventListener("focus", refresh);
        document.removeEventListener("visibilitychange", refresh);
        window.clearInterval(poll);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [authKey, active, user?._id, settings.tmdbKey, luma.document.preferences.rememberActivity, luma.document.profileId]);

  const localCwVer = useSyncExternalStore(subscribeLocalCw, localCwVersion);
  const manualWatchedVer = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const movieWatchedVer = useSyncExternalStore(subscribeMovieWatched, movieWatchedVersion);
  const animeDetectVer = useDetectedAnimeVersion();
  const stremioWatchedIds = useMemo(() => {
    const s = new Set<string>();
    for (const i of items) if ((i.state?.flaggedWatched ?? 0) > 0) s.add(i._id);
    return s;
  }, [items]);
  const continueWatching = useMemo(() => {
    void localCwVer;
    void cwVersion;
    void lifecycleVer;
    void movieWatchedVer;
    void animeDetectVer;
    const localCwItems: LibraryItem[] = listLocalCw().map(localCwToLibraryItem);
    const eligible = [...items, ...simklCw, ...localCwItems]
      .filter(
        (i) =>
          (i.type as string) !== "other" &&
          !i._id.startsWith("iptv:") &&
          !isCwDismissed(i) &&
          !isHiddenByLifecycle(i._id) &&
          isCwMember(i) &&
          !(settings.animeOnlyInAnimeRoom && isAnimeCwItem(i)),
      )
      .map((i) => ({ i, k: cwSortKey(i) }))
      .sort((a, b) => b.k - a.k)
      .map((e) => e.i);
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
    const seenId = new Set<string>();
    const seenName = new Set<string>();
    const out: typeof eligible = [];
    for (const i of eligible) {
      if (seenId.has(i._id)) continue;
      const nm = norm(i.name ?? "");
      const key = `${i.type}:${nm}`;
      if (nm && seenName.has(key)) continue;
      seenId.add(i._id);
      if (nm) seenName.add(key);
      out.push(i);
      if (out.length >= 15) break;
    }
    return out;
  }, [items, simklCw, localCwVer, cwVersion, lifecycleVer, movieWatchedVer, settings.animeOnlyInAnimeRoom, animeDetectVer]);
  const resurfaceLibrary = useMemo(() => {
    void manualWatchedVer;
    const manual = manualWatchedLibraryItems();
    if (manual.length === 0) return items;
    const cwMemberIds = new Set(items.filter(isCwMember).map((i) => i._id));
    const usable = manual.filter((i) => !cwMemberIds.has(i._id));
    if (usable.length === 0) return items;
    const overrideIds = new Set(usable.map((i) => i._id));
    return [...items.filter((i) => !overrideIds.has(i._id)), ...usable];
  }, [items, manualWatchedVer]);
  useEffect(() => {
    if (!anilistConnected) {
      setAnilistWatchedMap((prev) => (prev.size ? new Map() : prev));
      return;
    }
    let cancelled = false;
    const ids = continueWatching.filter((i) => /^(kitsu|mal|anilist):/.test(i._id)).map((i) => i._id);
    loadAnilistWatchedMap(ids)
      .then((m) => {
        if (!cancelled) setAnilistWatchedMap(m);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [anilistConnected, continueWatching]);

  const cwItems = useCwAdvance(
    continueWatching,
    settings.tmdbKey,
    settings.cwAdvanceNext,
    resurfaceLibrary,
    settings.animeOnlyInAnimeRoom ? "exclude" : "all",
    manualWatchedVer,
    traktWatched,
    simklWatchedMap,
    anilistWatchedMap,
    simklStatusMap,
    animeDetectVer,
  );

  useEffect(() => {
    void detectAnimeForCw([...items, ...continueWatching, ...resurfaceLibrary]);
  }, [items, continueWatching, resurfaceLibrary]);

  useEffect(() => {
    publishResumeStates(cwItems);
  }, [cwItems]);

  const [lumaAnnouncement, setLumaAnnouncement] = useState("");
  const onDismissCw = useCallback(
    (item: LibraryItem) => {
      if (item.manualWatched) {
        dismissManualWatched(item._id);
        return;
      }
      dismissCw(item, authKey);
      emitAppFeedback({
        kind: "info",
        text: t("Removed from Continue Watching"),
        durationMs: 5000,
        action: {
          label: t("Undo"),
          onAction: () => restoreDismissedCw(item, authKey),
        },
      });
    },
    [authKey, t],
  );
  const onDismissLumaEntry = useCallback(
    (entry: LumaResumeEntry) => {
      const id =
        entry.ref.kind === "catalog"
          ? entry.ref.metaId
          : `local:${entry.ref.entryId}`;
      const synthetic: LibraryItem = {
        _id: id,
        type: entry.ref.mediaType,
        name: entry.presentation.title,
        poster: entry.presentation.artwork,
        removed: false,
        temp: false,
        _ctime: new Date(entry.updatedAt).toISOString(),
        _mtime: new Date(entry.updatedAt).toISOString(),
        state: {
          timeOffset: entry.positionMs,
          duration: entry.durationMs,
          season: entry.ref.episode?.season,
          episode: entry.ref.episode?.episode,
        },
      };
      onDismissCw(synthetic);
    },
    [onDismissCw],
  );

  const { items: localItems } = useLocalWatchlist();
  const personalRows = useMemo<HomeRow[]>(() => {
    const toMetas = (m: Map<string, MediaEntry>): Meta[] =>
      [...m.values()]
        .sort((a, b) => b.addedAt - a.addedAt)
        .map((e) => ({ id: e.id, type: e.type, name: e.name, poster: e.poster }));
    const out: HomeRow[] = [];
    if (localItems.size > 0) {
      out.push({ key: "harbor-watchlist", type: "movie", name: "My Watchlist", metas: toMetas(localItems), page: 1, hasMore: false, noDedup: true });
    }
    return out;
  }, [localItems]);

  const heroSourceRow = useMemo<HomeRow | null>(() => {
    const key = settings.homeRows.heroSource;
    if (!key) return null;
    const all = [...personalRows, ...traktRows, ...simklRows, ...letterboxdRows, ...rows, ...animeRows];
    const hit = all.find((r) => r.key === key);
    return hit && hit.metas.some((m) => m.background || m.poster) ? hit : null;
  }, [settings.homeRows.heroSource, personalRows, traktRows, simklRows, letterboxdRows, rows, animeRows]);

  const animeHeroIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of animeRows) {
      for (const m of r.metas) ids.add(m.id);
    }
    return ids;
  }, [animeRows]);

  const heroSlides = useMemo<Slide[]>(() => {
    const effectivePool =
      !heroSourceRow && !settings.hideContent.anime
        ? mixAnimeIntoHeroPool(heroPool, animeRows)
        : heroPool;
    const pool = (
      heroSourceRow
        ? [
            ...heroSourceRow.metas.filter((m) => m.background),
            ...heroSourceRow.metas.filter((m) => !m.background && m.poster),
          ]
        : effectivePool
    ).filter((m) => typeof m.id === "string");
    const seen = new Set<string>();
    const out: Slide[] = [];
    for (const m of pool) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      const isAnime = m.type === "anime" || animeHeroIds.has(m.id);
      out.push({
        meta: m,
        rank: {
          label: isAnime ? "Anime" : m.type === "series" ? "TV" : "Movies",
          position: out.length + 1,
        },
      });
      if (out.length >= 4) break;
    }
    return out;
  }, [heroPool, heroSourceRow, animeRows, animeHeroIds, settings.hideContent.anime]);

  const scrollRef = useRef<HTMLElement>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const scrollCb = useCallback((el: HTMLElement | null) => {
    (scrollRef as { current: HTMLElement | null }).current = el;
    setScrollEl(el);
  }, []);
  useScrollMemory("home", scrollRef, active);

  const { homeResetTick } = useView();
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [homeResetTick]);

  const displayed = useMemo(() => {
    const FIRST_PAGE = 20;
    const seen = new Set<string>();
    for (const s of heroSlides) seen.add(s.meta.id);
    const isClassic = settings.homeMode === "classic";
    if (isClassic) {
      return { top10: [] as Meta[], top10Title: "", rest: rows };
    }
    const firstRow = rows[0];
    const firstRowHead = (firstRow?.metas ?? []).slice(0, FIRST_PAGE);
    const top10 = firstRowHead.filter((m) => typeof m.id === "string" && !seen.has(m.id)).slice(0, 10);
    for (const m of top10) seen.add(m.id);
    const rest: HomeRow[] = [];
    for (const row of rows.slice(1)) {
      if (row.noDedup) {
        rest.push(row);
        continue;
      }
      const filtered = row.metas.filter((m) => typeof m.id === "string" && !seen.has(m.id));
      if (filtered.length < 4) continue;
      for (const m of filtered) seen.add(m.id);
      rest.push({ ...row, metas: filtered });
    }
    return { top10, top10Title: firstRow?.name ?? "", rest };
  }, [rows, heroSlides, settings.homeMode]);

  const top10 = displayed.top10;
  const restRows = displayed.rest;

  const homeRowsCustom = settings.homeRows;

  const sourceRows = useMemo<HomeRow[]>(() => {
    const uniqueSources = new Map<string, SourceRow>();
    for (const sr of homeRowsCustom.customSources || []) {
      if (!uniqueSources.has(sr.id)) uniqueSources.set(sr.id, sr);
    }
    return Array.from(uniqueSources.values()).map((sr) => ({
      key: `source-${sr.id}`,
      type: "movie",
      name: sr.title,
      metas: [],
      page: 1,
      hasMore: false,
      sourceRow: sr,
      noDedup: true,
    }));
  }, [homeRowsCustom.customSources]);

  const customLists = useCustomLists();
  const listHomeRows = useMemo<HomeRow[]>(() => {
    const ids = homeRowsCustom.listRows ?? [];
    if (ids.length === 0) return [];
    const byId = new Map(customLists.map((l) => [l.id, l]));
    const out: HomeRow[] = [];
    for (const id of ids) {
      const l = byId.get(id);
      if (!l || l.items.length === 0) continue;
      out.push({
        key: `list-${l.id}`,
        type: "movie",
        name: l.name,
        metas: l.items.map((it) => ({ id: it.id, type: it.type, name: it.name, poster: it.poster })),
        page: 1,
        hasMore: false,
        noDedup: true,
      });
    }
    return out;
  }, [customLists, homeRowsCustom.listRows]);
  const availableListRows = useMemo(
    () =>
      customLists
        .filter((l) => l.items.length > 0 && !(homeRowsCustom.listRows ?? []).includes(l.id))
        .map((l) => ({ id: l.id, name: l.name })),
    [customLists, homeRowsCustom.listRows],
  );

  const pinnedRows = usePinnedRows();
  const allCustomizableRows = useMemo(
    () => [
      ...sourceRows,
      ...listHomeRows,
      ...pinnedRows,
      ...arabicRows,
      ...personalRows,
      ...traktRows,
      ...simklRows,
      ...letterboxdRows,
      ...interleaveAnimeRows(restRows, animeRows),
    ],
    [sourceRows, listHomeRows, pinnedRows, arabicRows, personalRows, traktRows, simklRows, letterboxdRows, restRows, animeRows],
  );
  const visibleRows = useMemo(
    () => applyHomeRowCustomization(allCustomizableRows, homeRowsCustom, false),
    [allCustomizableRows, homeRowsCustom],
  );
  const editRows = useMemo(
    () => applyHomeRowCustomization(allCustomizableRows, homeRowsCustom, true),
    [allCustomizableRows, homeRowsCustom],
  );
  const orderKeys = useMemo(
    () => effectiveOrder(editRows, homeRowsCustom),
    [editRows, homeRowsCustom],
  );

  const mutateHomeRows = useCallback(
    (next: HomeRowCustomization) => update({ homeRows: next }),
    [update],
  );
  const handleMove = useCallback(
    (key: string, delta: -1 | 1) =>
      mutateHomeRows(moveRow(homeRowsCustom, editRows, key, delta)),
    [homeRowsCustom, editRows, mutateHomeRows],
  );
  const handleToggleHidden = useCallback(
    (key: string) => mutateHomeRows(toggleRowHidden(homeRowsCustom, key)),
    [homeRowsCustom, mutateHomeRows],
  );
  const handleRename = useCallback(
    (key: string, label: string) => mutateHomeRows(renameRow(homeRowsCustom, key, label)),
    [homeRowsCustom, mutateHomeRows],
  );
  const handleToggleNumerals = useCallback(
    (key: string) => mutateHomeRows(toggleRowNumerals(homeRowsCustom, key)),
    [homeRowsCustom, mutateHomeRows],
  );
  const handleToggleHero = useCallback(
    (key: string) => mutateHomeRows(toggleHeroSource(homeRowsCustom, key)),
    [homeRowsCustom, mutateHomeRows],
  );
  const handleAddListRow = useCallback(
    (listId: string) => mutateHomeRows(addListRow(homeRowsCustom, listId)),
    [homeRowsCustom, mutateHomeRows],
  );

  const handleSaveCustomSources = useCallback((newSources: SourceRow[]) => {
    const existing = homeRowsCustom.customSources || [];
    const next = [...existing];
    for (const ns of newSources) {
      const idx = next.findIndex((s) => s.id === ns.id);
      if (idx >= 0) {
        next[idx] = ns;
      } else {
        next.push(ns);
      }
    }
    mutateHomeRows({ ...homeRowsCustom, customSources: next });
  }, [homeRowsCustom, mutateHomeRows]);

  const handleDeleteCustomSource = useCallback((key: string) => {
    const id = key.replace(/^source-/, "");
    mutateHomeRows({
      ...homeRowsCustom,
      customSources: (homeRowsCustom.customSources || []).filter((sr) => sr.id !== id),
    });
  }, [homeRowsCustom, mutateHomeRows]);

  const handleEditFolderImages = useCallback((sourceId: string, folderId: string, coverImageUrl: string, focusGifUrl: string) => {
    mutateHomeRows({
      ...homeRowsCustom,
      customSources: (homeRowsCustom.customSources || []).map((sr) => {
        if (sr.id !== sourceId) return sr;
        return {
          ...sr,
          folders: sr.folders.map((f) => {
            if (f.id !== folderId) return f;
            return { ...f, coverImageUrl: coverImageUrl || null, focusGifUrl: focusGifUrl || null };
          }),
        };
      }),
    });
  }, [homeRowsCustom, mutateHomeRows]);

  const enabledServices = useMemo(
    () =>
      settings.tmdbKey
        ? (Object.keys(settings.streaming) as StreamingService[]).filter(
            (s) => settings.streaming[s],
          )
        : [],
    [settings.tmdbKey, settings.streaming],
  );

  if (isMobileTauri())
    return (
      <Suspense fallback={null}>
        <MobileHome
          nudgeSuppress={tmdbProvidedByAddon || settings.homeMode === "classic"}
          heroSlides={heroSlides}
          signedIn={!!authKey}
          cwItems={cwItems}
          onDismissCw={onDismissCw}
          top10={top10}
          top10Title={displayed.top10Title}
          rows={visibleRows}
          loadMore={loadMore}
        />
      </Suspense>
    );

  const tmdbNudge = <TmdbNudge suppress={tmdbProvidedByAddon || settings.homeMode === "classic"} />;
  const nativeDesktop = hasNativeDesktopUx();
  const showHero = settings.homeMode !== "classic" && !homeRowsCustom.hidden.includes("hero");
  const desktopOpeningStage =
    nativeDesktop && showHero && heroSlides.length > 0 ? (
      <div data-scroll-anchor="hero" className="relative mac-home-discovery">
        {editMode && (
          <PinnedRowControls
            label={t("Featured hero")}
            hidden={false}
            onToggleHidden={() => handleToggleHidden("hero")}
          />
        )}
        <MacDiscoveryBanner
          meta={heroSlides[0]?.meta}
          items={heroSlides.map((s) => s.meta)}
        />
      </div>
    ) : null;

  return (
    <main
      ref={scrollCb}
      className={`flex-1 overflow-y-auto overflow-x-hidden px-5 pb-16 sm:px-8 lg:px-12 ${
        nativeDesktop ? "native-home pt-12 lg:pt-14" : "pt-24 lg:pt-28"
      }`}
    >
      <ScrollRootContext.Provider value={scrollEl}>
        <div data-tauri-drag-region className="relative flex flex-col gap-8">
          {nativeDesktop ? (
            <MacPersonalSections
              items={cwItems}
              libraryItems={items}
              onDismiss={onDismissCw}
              notice={tmdbNudge}
              stage={desktopOpeningStage}
            />
          ) : (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-30">
              <div className="pointer-events-auto">{tmdbNudge}</div>
            </div>
          )}
          {editMode && (
            <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
              <div className="pointer-events-auto rounded-xl border border-edge/70 bg-elevated/95 px-3 py-2 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.75)] backdrop-blur-md">
                <CustomizeBar
                  editMode={editMode}
                  customization={homeRowsCustom}
                  onToggleEdit={() => setEditMode((v) => !v)}
                  onReset={() => mutateHomeRows(resetHomeRows())}
                  onAddSource={() => setAddSourceModalOpen(true)}
                  availableListRows={availableListRows}
                  onAddListRow={handleAddListRow}
                />
              </div>
            </div>
          )}
          {!nativeDesktop && showHero && (
            <div
              data-scroll-anchor="hero"
              className={`relative ${settings.heroFull ? "-mt-24 lg:-mt-28 -mb-12 harbor-hero-full" : ""}`}
            >
              {editMode && (
                <PinnedRowControls
                  label={t("Featured hero")}
                  hidden={false}
                  onToggleHidden={() => handleToggleHidden("hero")}
                />
              )}
              <Suspense fallback={null}>
                <HeroCarousel
                  slides={heroSlides}
                  full={settings.heroFull}
                  fullQuality={settings.heroFullQuality}
                />
              </Suspense>
              {!editMode && (
                <div className="pointer-events-none absolute -bottom-3 end-5 z-20 flex justify-end [&>*]:pointer-events-auto">
                  <CustomizeBar
                    editMode={editMode}
                    customization={homeRowsCustom}
                    onToggleEdit={() => setEditMode((v) => !v)}
                    onReset={() => mutateHomeRows(resetHomeRows())}
                  />
                </div>
              )}
            </div>
          )}
          {editMode && homeRowsCustom.hidden.includes("hero") && (
            <PinnedRowControls
              label={t("Featured hero")}
              hidden
              onToggleHidden={() => handleToggleHidden("hero")}
            />
          )}
          {!nativeDesktop && !editMode && settings.homeMode !== "classic" && homeRowsCustom.hidden.includes("hero") && (
            <div className="pointer-events-none absolute end-5 top-0 z-20 [&>*]:pointer-events-auto">
              <CustomizeBar
                editMode={editMode}
                customization={homeRowsCustom}
                onToggleEdit={() => setEditMode((v) => !v)}
                onReset={() => mutateHomeRows(resetHomeRows())}
              />
            </div>
          )}
          {!hasNativeDesktopUx() && (() => {
            const visibleLuma = luma.document.preferences.rememberActivity
              ? luma.document.resumes.filter((entry) => {
                  const id =
                    entry.ref.kind === "catalog"
                      ? entry.ref.metaId
                      : `local:${entry.ref.entryId}`;
                  return !isHiddenByLifecycle(id) && !isCwDismissed({
                    _id: id,
                    type: entry.ref.mediaType,
                    name: entry.presentation.title,
                    removed: false,
                    temp: false,
                    _ctime: "",
                    _mtime: "",
                  });
                })
              : [];
            const unified = unifiedResumes(visibleLuma, cwItems).slice(0, 15);
            const signInButton = authKey ? null : (
              <button
                type="button"
                onClick={() => openSettings("account")}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-edge/70 bg-surface/85 px-3 py-1 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <LogIn size={13} strokeWidth={2.2} className="text-accent" />
                {t("Connect Stremio in Settings")}
              </button>
            );
            return (
              <>
                <ActiveRoomBanner />
                {(luma.conflicts?.length ?? 0) > 0 && (
                  <Suspense fallback={null}>
                    <SyncConflictBanner />
                  </Suspense>
                )}
                <div data-scroll-anchor="cw">
                  {unified.length > 0 ? (
                    <>
                      <Row
                        title={t("Continue Watching")}
                        min={260}
                        shape="landscape"
                        scrollKey="home:cw"
                        headerRight={signInButton}
                      >
                        {unified.map((entry) =>
                          entry.kind === "local" ? (
                            <LumaResumeCard
                              key={`local:${entry.entry.id}`}
                              entry={entry.entry}
                              announce={setLumaAnnouncement}
                              onDismiss={onDismissLumaEntry}
                            />
                          ) : (
                            <ContinueCard
                              key={`connected:${entry.item._id}`}
                              item={entry.item}
                              watched={isLibraryItemWatched(entry.item, traktWatched)}
                              onDismiss={onDismissCw}
                            />
                          ),
                        )}
                      </Row>
                      <p role="status" aria-live="polite" className="sr-only">
                        {lumaAnnouncement}
                      </p>
                    </>
                  ) : (
                    <CWSection
                      signedIn={!!authKey}
                      items={[]}
                      watchedSet={traktWatched}
                      onDismiss={onDismissCw}
                    />
                  )}
                </div>
              </>
            );
          })()}
          {settings.homeMode !== "classic" && (
            <div data-scroll-anchor="streaming">
              <StreamingRail services={enabledServices} />
            </div>
          )}
          {settings.homeMode !== "classic" && top10.length >= 10 && !homeRowsCustom.hidden.includes("top10") && (
            <div data-scroll-anchor="top10">
              {editMode && (
                <PinnedRowControls
                  label={t("Top 10 Trending This Week")}
                  hidden={false}
                  onToggleHidden={() => handleToggleHidden("top10")}
                />
              )}
              <Row
                title={rows[0].name.toLowerCase().includes("top") ? t(rows[0].name) : t("Top 10 {name}", { name: t(rows[0].name) })}
                min={268}
                shape="rank"
              >
                {top10.map((m, i) => (
                  <TopRankCard key={m.id} meta={m} rank={i + 1} />
                ))}
              </Row>
            </div>
          )}
          {editMode && settings.homeMode !== "classic" && top10.length >= 10 && homeRowsCustom.hidden.includes("top10") && (
            <PinnedRowControls
              label={t("Top 10 Trending This Week")}
              hidden
              onToggleHidden={() => handleToggleHidden("top10")}
            />
          )}
          {settings.homeMode !== "classic" && settings.tmdbKey && !homeRowsCustom.hidden.includes("collections") && (
            <div data-scroll-anchor="collections">
              {editMode && (
                <PinnedRowControls
                  label={t("Collections")}
                  hidden={false}
                  onToggleHidden={() => handleToggleHidden("collections")}
                />
              )}
              <Suspense fallback={null}>
                <CollectionsRow />
              </Suspense>
            </div>
          )}
          {editMode && settings.homeMode !== "classic" && settings.tmdbKey && homeRowsCustom.hidden.includes("collections") && (
            <PinnedRowControls
              label={t("Collections")}
              hidden
              onToggleHidden={() => handleToggleHidden("collections")}
            />
          )}
          <CustomizableRows
              rows={(editMode ? editRows : visibleRows).filter((r) => !hasNativeDesktopUx() || r.key !== "harbor-watchlist")}
              editMode={editMode}
              customization={homeRowsCustom}
              orderKeys={orderKeys}
              onMove={handleMove}
              onToggleHidden={handleToggleHidden}
              onRename={handleRename}
              onToggleNumerals={handleToggleNumerals}
              onToggleHero={handleToggleHero}
              onLoadMore={loadMore}
              onDeleteCustomSource={handleDeleteCustomSource}
              onEditFolderImages={handleEditFolderImages}
              hideWatched={settings.hideWatchedInCatalogs}
              watchedSet={traktWatched}
              localWatched={localWatched}
              stremioWatched={stremioWatchedIds}
              homeLanguages={settings.homeLanguages}
          />
          {catalogStatus === "loading" && !hydratedFromSnapshot && <div role="status" className="flex flex-col gap-8">
            <p className="text-[13.5px] font-medium text-ink-muted">{t("Loading catalogs…")}</p>
            {visibleRows.length === 0 && Array.from({ length: 3 }).map((_, i) => <RowSkeleton key={`skel-${i}`} />)}
          </div>}
          {catalogStatus === "error" && <div className="vayra-surface flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <p role="alert" className="min-w-0 flex-1 text-[13.5px] text-ink-muted">{t("Some catalogs could not be loaded. Your available rows are still shown.")}</p>
            <button type="button" className="mac-secondary-button" onClick={() => setCatalogRetry((n) => n + 1)}>{t("Retry catalogs")}</button>
          </div>}
          {catalogStatus === "done" && visibleRows.length === 0 && <div className="vayra-surface flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <p role="status" className="text-[13.5px] text-ink-muted">{t("No catalogs to show yet.")}</p>
            <button type="button" className="mac-secondary-button" onClick={() => setCatalogRetry((n) => n + 1)}>{t("Retry catalogs")}</button>
          </div>}
          {nativeDesktop && settings.homeMode !== "classic" && !editMode && (
            <div className="flex justify-end pt-2 opacity-70 transition-opacity duration-200 hover:opacity-100">
              <CustomizeBar
                editMode={editMode}
                customization={homeRowsCustom}
                onToggleEdit={() => setEditMode((v) => !v)}
                onReset={() => mutateHomeRows(resetHomeRows())}
              />
            </div>
          )}
        </div>
      </ScrollRootContext.Provider>
      <BackToTop scrollRef={scrollRef} />

      {isAddSourceModalOpen && (
        <Suspense fallback={null}>
          <AddSourceModal
            isOpen={isAddSourceModalOpen}
            onClose={() => setAddSourceModalOpen(false)}
            onSave={handleSaveCustomSources}
          />
        </Suspense>
      )}
    </main>
  );
}

function PinnedRowControls({
  label,
  hidden,
  onToggleHidden,
}: {
  label: string;
  hidden: boolean;
  onToggleHidden: () => void;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-2">
      <span className="flex items-center gap-2 text-[13px] font-semibold text-ink">
        <span className="rounded-full bg-accent/16 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-accent ring-1 ring-inset ring-accent/35">
          {t("Pinned")}
        </span>
        {label}
        {hidden && <span className="text-[11.5px] font-normal text-ink-subtle">{t("· currently hidden")}</span>}
      </span>
      <button
        type="button"
        onClick={onToggleHidden}
        className="h-8 rounded-md border border-edge/70 bg-elevated/80 px-3 text-[12px] font-medium text-ink-muted transition-colors hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        {hidden ? t("Show") : t("Hide")}
      </button>
    </div>
  );
}
