import { spoilerMaskFor } from "@/lib/spoilers";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, Download, Eye, EyeOff, Heart, Pause, Play, Plus, RotateCw } from "lucide-react";
import { PickCard } from "@/components/pick-card";
import type { Meta } from "@/lib/cinemeta";
import {
  activeDownloadFor,
  pauseDownload,
  resumeDownload,
  useDownloads,
} from "@/lib/download/downloads-store";
import { getEpisodeProgress, resumeDefaultSeason } from "@/lib/episode-progress";
import { useT } from "@/lib/i18n";
import {
  manualWatchedVersion,
  recordManualWatchedMeta,
  setManualWatched,
  subscribeManualWatched,
} from "@/lib/manual-watched";
import { useOptionalMediaFavorites } from "@/lib/media-favorites";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import type { FranchiseEntry } from "@/lib/providers/anime-detail";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { mergeCachedSeasonEpisodes } from "@/lib/offline-episodes";
import { tmdbSeasonEpisodes, type Episode, type Season, type TmdbDetail } from "@/lib/providers/tmdb";
import { recallSeriesSeason, rememberSeriesSeason } from "@/lib/season-memory";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { openUrl } from "@/lib/window";
import { AnimeEpisodes } from "@/views/detail/anime-episodes";
import { CastCard } from "@/views/detail/cast-card";
import { PlayOnMacButton } from "@/views/detail/play-on-mac-button";
import { PreviewIcon } from "@/views/detail/preview-icon";
import { Synopsis } from "@/views/detail/synopsis";
import { EpisodeDownloadButton } from "@/views/detail/episode-download-button";
import { useWatchedSets } from "@/views/detail/series-episodes/use-watched-sets";
import { MobileCinemetaEpisodes } from "./cinemeta-episodes";
import { MobileEpisodeItem } from "./episode-item";
import { haptic } from "./haptics";

// Mobile-first Detail (streaming-app model: artwork, full-width Play, round
// actions, then Episodes / Similar titles / Cast list tabs). Rendered from
// `DetailView` in src/views/detail.tsx when isMobileTauri(); every data hook /
// effect / memo still runs in the original component and its already-computed
// values arrive here as props (no re-fetching). Single column: backdrop hero →
// action row → synopsis → episodes (series) → cast + related rails.
//
// Usage (inside DetailView, right before the desktop return):
//   if (isMobileTauri())
//     return (
//       <MobileDetail
//         meta={meta}
//         playMeta={playMeta}
//         title={title}
//         logo={logo}
//         backdrop={backdrop}
//         year={year}
//         rating={rating}
//         runtime={runtime}
//         overview={overview}
//         isSeries={isSeries}
//         isAnime={isAnime}
//         detail={detail}
//         recommendations={recommendations}
//         similar={similar}
//         cinemetaVideos={cinemetaFull?.videos}
//         stremioWatched={stremioWatched}
//         animeEpisodes={animeEpisodes}
//         franchise={franchise}
//         animeCanonicalId={animeCanonicalId}
//         inWatchlist={inWatchlist}
//         onToggleWatchlist={() => toggleWatchlist({ ... })}
//         onPlay={() => smartPlay(false)}
//         playLabel={smartPlayLabel}
//         trailerCandidate={trailerCandidate}
//       />
//     );
export function MobileDetail({
  meta,
  playMeta,
  title,
  logo,
  backdrop,
  year,
  rating,
  runtime,
  overview,
  isSeries,
  isAnime,
  detail,
  recommendations,
  similar,
  cinemetaVideos,
  stremioWatched,
  imdbId = null,
  traktConnected = false,
  simklConnected = false,
  resumeSeason,
  resumeEpisode,
  animeEpisodes,
  franchise,
  animeCanonicalId,
  inWatchlist,
  onToggleWatchlist,
  onPlay,
  playLabel,
  trailerCandidate,
}: {
  meta: Meta;
  playMeta: Meta;
  title: string;
  logo?: string;
  backdrop?: string;
  year?: string;
  rating?: string;
  runtime?: string;
  overview: string;
  isSeries: boolean;
  isAnime: boolean;
  detail: TmdbDetail | null;
  recommendations: Meta[];
  similar: Meta[];
  cinemetaVideos?: NonNullable<Meta["videos"]>;
  stremioWatched: Set<string>;
  imdbId?: string | null;
  traktConnected?: boolean;
  simklConnected?: boolean;
  resumeSeason?: number;
  resumeEpisode?: number;
  animeEpisodes: KitsuEpisode[];
  franchise: FranchiseEntry[];
  animeCanonicalId: string | null;
  inWatchlist: boolean;
  onToggleWatchlist: () => void;
  onPlay: () => void;
  playLabel: string;
  trailerCandidate: string | null;
}) {
  const t = useT();
  const { openPicker } = useView();
  const scrollRef = useRef<HTMLElement>(null);
  const favoritesStore = useOptionalMediaFavorites();
  const isFavorite = favoritesStore?.items.has(meta.id) ?? false;
  useDownloads();
  const canDownloadMovie = !isSeries && currentPlatformCapabilities().nativeDownloads;
  const movieDownload = canDownloadMovie ? activeDownloadFor(meta.id, null, null) : null;
  const movieDlStatus = movieDownload?.status;
  const movieDownloading = movieDlStatus === "downloading" || movieDlStatus === "queued";
  const moviePaused = movieDlStatus === "paused" || movieDlStatus === "interrupted";
  const movieDone = movieDlStatus === "done";
  const movieFailed = movieDlStatus === "error";
  const moviePct = Math.round((movieDownload?.ratio ?? 0) * 100);

  const metaBits = [year, rating ? `★ ${rating}` : null, runtime].filter(Boolean) as string[];

  const showAnime = isAnime && (animeEpisodes.length > 1 || franchise.length > 1);
  const showTmdbSeries =
    !isAnime && isSeries && detail != null && detail.seasons.length > 0;
  const cinemetaHasEpisodes =
    !!cinemetaVideos &&
    cinemetaVideos.some((v) => v.season != null && v.season > 0 && v.episode != null);
  const showCinemetaSeries =
    !isAnime && isSeries && !showTmdbSeries && cinemetaHasEpisodes;

  const related = dedupeById([...recommendations, ...similar]);
  const cast = detail?.cast ?? [];
  const tabs = ([
    (showTmdbSeries || showAnime || showCinemetaSeries) && "episodes",
    related.length > 0 && "related",
    cast.length > 0 && "cast",
  ].filter(Boolean) as DetailTab[]);
  const [picked, setPicked] = useState<DetailTab | null>(null);
  const tab = picked && tabs.includes(picked) ? picked : tabs[0] ?? null;

  return (
    <main ref={scrollRef} className="absolute inset-0 z-30 overflow-y-auto bg-canvas">
      <div className="pb-[calc(2rem+var(--harbor-tabbar,var(--vayra-safe-bottom)))]">
        {/* The artwork across the top, as streaming apps open a title; it dims
            under the status bar and the Back button, and fades into the page. */}
        <div className="relative aspect-video w-full overflow-hidden bg-elevated">
          {backdrop && (
            <img
              src={backdrop}
              alt=""
              decoding="async"
              fetchPriority="high"
              className="absolute inset-0 h-full w-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-canvas/60 via-transparent to-canvas" />
        </div>

        <div className="flex flex-col gap-4 px-4 pt-2">
          <div className="flex flex-col gap-2">
            {logo ? (
              <img
                src={logo}
                alt={title}
                decoding="async"
                className="max-h-16 w-auto max-w-[70%] object-contain object-left drop-shadow-[0_4px_18px_rgba(0,0,0,0.5)]"
              />
            ) : (
              <h1 className="type-title-1 font-semibold text-ink" dir="auto">{title}</h1>
            )}
            {metaBits.length > 0 && (
              <p className="flex flex-wrap items-center gap-2 type-footnote font-medium text-ink-muted">
                {metaBits.map((b, i) => (
                  <span key={i} className="flex items-center gap-2">
                    {i > 0 && <span aria-hidden className="h-1 w-1 rounded-full bg-ink-subtle" />}
                    {b}
                  </span>
                ))}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={onPlay}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink type-callout font-semibold text-canvas transition-transform active:scale-[0.98]"
            >
              <Play size={18} fill="currentColor" />
              {playLabel}
            </button>
            <div className="flex justify-center empty:hidden">
              <PlayOnMacButton
                meta={playMeta}
                episode={
                  resumeSeason != null && resumeEpisode != null
                    ? { season: resumeSeason, episode: resumeEpisode }
                    : undefined
                }
              />
            </div>
          </div>

          {overview && <Synopsis text={overview} />}

          {cast.length > 0 && (
            <p className="line-clamp-1 type-footnote text-ink-subtle">
              {t("With: {names}", { names: cast.slice(0, 3).map((c) => c.name).join(", ") })}
            </p>
          )}

          <div className="flex flex-wrap gap-5 px-1">
            <RoundAction
              label={t("To watch")}
              ariaLabel={inWatchlist ? t("In Watchlist") : t("Add to Watchlist")}
              pressed={inWatchlist}
              onClick={() => {
                haptic(inWatchlist ? "tick" : "confirm");
                onToggleWatchlist();
              }}
            >
              {inWatchlist ? <Check size={20} strokeWidth={2.4} /> : <Plus size={20} strokeWidth={2.2} />}
            </RoundAction>
            {favoritesStore && (
              <RoundAction
                label={t("Favorite")}
                ariaLabel={isFavorite ? t("Remove from Favorites") : t("Add to Favorites")}
                pressed={isFavorite}
                onClick={() => {
                  haptic(isFavorite ? "tick" : "confirm");
                  favoritesStore.toggle({
                    id: meta.id,
                    type: meta.type,
                    name: title || meta.name,
                    poster: meta.poster ?? detail?.poster,
                  });
                }}
              >
                <Heart size={20} strokeWidth={2.1} fill={isFavorite ? "currentColor" : "none"} />
              </RoundAction>
            )}
            {canDownloadMovie && (
              <RoundAction
                label={
                  movieDownloading
                    ? `${moviePct}%`
                    : movieDone
                      ? t("Offline")
                      : moviePaused
                        ? t("Resume")
                        : movieFailed
                          ? t("Retry")
                          : t("Download")
                }
                ariaLabel={
                  movieDownloading
                    ? t("Downloading {pct} percent, click to pause", { pct: moviePct })
                    : moviePaused
                      ? t("Paused at {pct} percent, click to resume", { pct: moviePct })
                      : movieDone
                        ? t("Saved offline")
                        : movieFailed
                          ? t("Download failed, click to retry")
                          : t("Download")
                }
                pressed={movieDone || movieDownloading}
                onClick={() => {
                  haptic("tick");
                  if (movieDownloading && movieDownload) pauseDownload(movieDownload.id);
                  else if ((moviePaused || movieFailed) && movieDownload) resumeDownload(movieDownload.id);
                  else openPicker(playMeta, undefined, { intent: "download" });
                }}
              >
                {movieDownloading ? (
                  <Pause size={20} strokeWidth={2.2} />
                ) : movieDone ? (
                  <Check size={20} strokeWidth={2.4} />
                ) : moviePaused ? (
                  <Play size={18} fill="currentColor" />
                ) : movieFailed ? (
                  <RotateCw size={18} strokeWidth={2.2} />
                ) : (
                  <Download size={20} strokeWidth={2.1} />
                )}
              </RoundAction>
            )}
            {trailerCandidate && (
              <RoundAction
                label={t("Trailer")}
                onClick={() => openUrl(`https://www.youtube.com/watch?v=${trailerCandidate}`)}
              >
                <PreviewIcon size={20} />
              </RoundAction>
            )}
          </div>
        </div>

        {tab && (
          <>
            <div role="tablist" className="mt-6 flex gap-6 overflow-x-auto border-b border-white/8 px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {tabs.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => {
                    haptic("tick");
                    setPicked(id);
                  }}
                  className={`relative shrink-0 py-3 type-callout font-semibold transition-colors ${tab === id ? "text-ink" : "text-ink-subtle"}`}
                >
                  {/* Like streaming apps, the active tab is marked along its top edge. */}
                  {tab === id && <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] rounded-b-full bg-accent" />}
                  {t(TAB_LABELS[id])}
                </button>
              ))}
            </div>

            <div className="px-4 pt-4">
              {tab === "episodes" && (
                <>
                  {showTmdbSeries && detail && (
                    <MobileEpisodes
                      meta={playMeta}
                      tvId={detail.id}
                      imdbId={imdbId ?? detail.imdbId ?? (playMeta.id.startsWith("tt") ? playMeta.id : null)}
                      seasons={detail.seasons}
                      stremioWatched={stremioWatched}
                      traktConnected={traktConnected}
                      simklConnected={simklConnected}
                      resumeSeason={resumeSeason}
                      cinemetaVideos={cinemetaVideos}
                    />
                  )}
                  {showAnime && (
                    <AnimeEpisodes
                      meta={playMeta}
                      episodes={animeEpisodes}
                      franchise={franchise}
                      currentId={animeCanonicalId ?? meta.id}
                      scrollRef={scrollRef}
                      trackId={animeCanonicalId ?? undefined}
                    />
                  )}
                  {showCinemetaSeries && cinemetaVideos && (
                    <MobileCinemetaEpisodes meta={playMeta} videos={cinemetaVideos} />
                  )}
                </>
              )}
              {tab === "related" && (
                <div className="grid grid-cols-3 gap-x-3 gap-y-5">
                  {related.map((r) => (
                    <PickCard key={r.id} meta={r} />
                  ))}
                </div>
              )}
              {tab === "cast" && (
                <div className="grid grid-cols-3 gap-x-3 gap-y-5">
                  {cast.map((c, i) => (
                    <CastCard key={`${c.id}-${i}`} cast={c} />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

type DetailTab = "episodes" | "related" | "cast";

const TAB_LABELS: Record<DetailTab, string> = {
  episodes: "Episodes",
  related: "Similar titles",
  cast: "Cast list",
};

function dedupeById(metas: Meta[]): Meta[] {
  const seen = new Set<string>();
  return metas.filter((m) => typeof m.id === "string" && !seen.has(m.id) && (seen.add(m.id), true));
}

function RoundAction({
  label,
  ariaLabel,
  pressed,
  onClick,
  children,
}: {
  label: string;
  ariaLabel?: string;
  pressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      className="group flex w-16 flex-col items-center gap-1.5 type-caption font-medium text-ink-muted"
    >
      <span
        className={`flex h-11 w-11 items-center justify-center rounded-full transition-transform duration-150 ease-out group-active:scale-90 ${
          pressed ? "bg-accent/18 text-accent ring-1 ring-inset ring-accent/40" : "bg-ink/[0.10] text-ink"
        }`}
      >
        {children}
      </span>
      {label}
    </button>
  );
}

// Mobile series episodes: season chips + full-width touch rows. Reuses the same
// per-season fetch (tmdbSeasonEpisodes), default-season logic (resumeDefaultSeason),
// watched/progress data (getEpisodeProgress) and play handler (openPicker) the
// desktop SeriesEpisodes uses — no new backend calls.
function MobileEpisodes({
  meta,
  tvId,
  imdbId = null,
  seasons,
  stremioWatched,
  traktConnected = false,
  simklConnected = false,
  resumeSeason,
  cinemetaVideos,
}: {
  meta: Meta;
  tvId: number;
  imdbId?: string | null;
  seasons: Season[];
  stremioWatched: Set<string>;
  traktConnected?: boolean;
  simklConnected?: boolean;
  resumeSeason?: number;
  cinemetaVideos?: NonNullable<Meta["videos"]>;
}) {
  const t = useT();
  const { settings } = useSettings();
  const mwVersion = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const realSeasons = seasons.filter((s) => s.seasonNumber >= 1 && s.episodeCount > 0);
  const remembered = recallSeriesSeason(meta.id);
  const initialRemembered =
    resumeSeason == null && remembered != null && seasons.some((s) => s.seasonNumber === remembered)
      ? remembered
      : null;
  const userPickedRef = useRef(initialRemembered != null);
  const { traktWatched, simklWatched } = useWatchedSets({
    traktConnected,
    simklConnected,
    imdbId,
    metaId: meta.id,
  });
  const combinedWatched = useMemo(() => {
    const s = new Set<string>(stremioWatched);
    for (const k of simklWatched) s.add(k);
    for (const k of traktWatched) {
      const e = k.lastIndexOf(":");
      const se = e > 0 ? k.lastIndexOf(":", e - 1) : -1;
      if (se >= 0) s.add(k.slice(se + 1));
    }
    return s;
  }, [stremioWatched, simklWatched, traktWatched]);
  const traktKey = imdbId ?? meta.id;
  const [active, setActive] = useState(() =>
    initialRemembered ?? resumeDefaultSeason(meta.id, seasons, combinedWatched, resumeSeason),
  );
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const rec = recallSeriesSeason(meta.id);
    const hasRec = resumeSeason == null && rec != null && seasons.some((s) => s.seasonNumber === rec);
    userPickedRef.current = hasRec;
    if (hasRec && rec != null) {
      setActive(rec);
    }
  }, [meta.id, resumeSeason, seasons]);

  useEffect(() => {
    if (userPickedRef.current) return;
    const def = resumeDefaultSeason(meta.id, seasons, combinedWatched, resumeSeason);
    setActive(def);
  }, [meta.id, seasons, combinedWatched, resumeSeason, mwVersion]);

  useEffect(() => {
    if (userPickedRef.current && seasons.some((s) => s.seasonNumber === active)) {
      rememberSeriesSeason(meta.id, active);
    }
  }, [meta.id, active, seasons]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    tmdbSeasonEpisodes(settings.tmdbKey, tvId, active).then((eps) => {
      if (cancelled) return;
      if (eps.length > 0) {
        const mapped = eps.map((e) => ({
          season: e.seasonNumber,
          episode: e.episodeNumber,
          name: e.name || undefined,
          overview: e.overview || undefined,
          rating: e.voteAverage != null && e.voteAverage > 0 ? e.voteAverage : undefined,
          airDate: e.airDate || undefined,
          runtime: e.runtime ?? undefined,
        }));
        mergeCachedSeasonEpisodes(meta.id, active, mapped);
        const tmdbIdStr = `tmdb:tv:${tvId}`;
        if (meta.id !== tmdbIdStr) mergeCachedSeasonEpisodes(tmdbIdStr, active, mapped);
      }
      setEpisodes(eps);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [tvId, active, settings.tmdbKey, meta.id]);

  return (
    <section data-episodes className="flex scroll-mt-24 flex-col gap-4">
      <h3 className="type-title-3 font-semibold tracking-tight text-ink">{t("Episodes")}</h3>
      {realSeasons.length > 1 && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {realSeasons.map((s) => {
            const on = s.seasonNumber === active;
            return (
              <button
                key={s.seasonNumber}
                type="button"
                onClick={() => {
                  haptic("tick");
                  userPickedRef.current = true;
                  setActive(s.seasonNumber);
                  rememberSeriesSeason(meta.id, s.seasonNumber);
                }}
                aria-pressed={on}
                className={`flex h-11 shrink-0 items-center rounded-full px-4 type-footnote font-medium transition-colors active:scale-95 ${
                  on
                    ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                    : "bg-ink/[0.08] text-ink-muted"
                }`}
              >
                {t("Season {n}", { n: s.seasonNumber })}
              </button>
            );
          })}
        </div>
      )}
      {loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 p-2">
              <div className="aspect-video w-32 shrink-0 animate-pulse rounded-xl bg-elevated/40" />
              <div className="flex flex-1 flex-col gap-2">
                <div className="h-3.5 w-3/5 animate-pulse rounded bg-elevated/40" />
                <div className="h-3 w-2/5 animate-pulse rounded bg-elevated/30" />
              </div>
            </div>
          ))}
        </div>
      ) : episodes.length === 0 ? (
        <p className="type-callout text-ink-subtle">
          {t("No episodes available for this season.")}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-white/6">
          {(() => {
            void mwVersion;
            const firstUnwatched = episodes.find(
              (ep) =>
                !getEpisodeProgress(
                  meta.id,
                  ep.seasonNumber,
                  ep.episodeNumber,
                  ep.runtime,
                  traktKey,
                  traktWatched,
                  stremioWatched,
                  undefined,
                  simklWatched,
                ).watched,
            )?.episodeNumber;
            return episodes.map((ep) => (
              <MobileEpisodeRow
                key={ep.id}
                meta={meta}
                ep={ep}
                isNextUp={ep.episodeNumber === firstUnwatched}
                traktKey={traktKey}
                traktWatched={traktWatched}
                stremioWatched={stremioWatched}
                simklWatched={simklWatched}
                cinemetaVideos={cinemetaVideos}
              />
            ));
          })()}
        </ul>
      )}
    </section>
  );
}

function MobileEpisodeRow({
  meta,
  ep,
  isNextUp = false,
  traktKey,
  traktWatched,
  stremioWatched,
  simklWatched,
  cinemetaVideos,
}: {
  meta: Meta;
  ep: Episode;
  isNextUp?: boolean;
  traktKey: string | null;
  traktWatched: Set<string>;
  stremioWatched: Set<string>;
  simklWatched: Set<string>;
  cinemetaVideos?: NonNullable<Meta["videos"]>;
}) {
  const t = useT();
  const { openPicker } = useView();
  const { settings } = useSettings();
  const [imgIdx, setImgIdx] = useState(0);
  const tmdbStill = ep.stillPath ? `https://image.tmdb.org/t/p/w300${ep.stillPath}` : undefined;
  const cine = cinemetaVideos?.find(
    (v) => v.season === ep.seasonNumber && v.episode === ep.episodeNumber,
  )?.thumbnail;
  const candidates = [tmdbStill, cine].filter((u): u is string => !!u);
  const still = candidates[imgIdx];
  const progress = getEpisodeProgress(
    meta.id,
    ep.seasonNumber,
    ep.episodeNumber,
    ep.runtime,
    traktKey,
    traktWatched,
    stremioWatched,
    undefined,
    simklWatched,
  );
  const mask = spoilerMaskFor(settings, { watched: progress.watched, isNextUp });
  const play = () =>
    openPicker(
      meta,
      {
        season: ep.seasonNumber,
        episode: ep.episodeNumber,
        name: ep.name || undefined,
        still,
        overview: ep.overview || undefined,
      },
      { autoPlay: settings.instantPlay },
    );

  const toggleWatched = () => {
    haptic("tick");
    const next = !progress.watched;
    if (next) {
      recordManualWatchedMeta(meta.id, {
        type: "series",
        name: meta.name,
        poster: meta.poster,
        background: meta.background,
      });
    }
    setManualWatched(meta.id, ep.seasonNumber, ep.episodeNumber, next);
  };

  return (
    <MobileEpisodeItem
      number={ep.episodeNumber}
      title={ep.name || t("Episode {n}", { n: ep.episodeNumber })}
      facts={[ep.runtime ? t("{n} min", { n: ep.runtime }) : null, formatAirDate(ep.airDate)].filter((f): f is string => !!f)}
      synopsis={ep.overview || undefined}
      still={still}
      seed={String(ep.id)}
      progress={progress.ratio}
      watched={progress.watched}
      spoiler={mask}
      onPlay={play}
      onStillError={() => setImgIdx((i) => i + 1)}
      trailing={
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleWatched}
            aria-label={progress.watched ? t("Mark as unwatched") : t("Mark as watched")}
            aria-pressed={progress.watched}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors active:scale-95 ${
              progress.watched ? "bg-accent/18 text-accent" : "text-ink-subtle hover:bg-elevated hover:text-ink"
            }`}
          >
            {progress.watched ? <EyeOff size={15} strokeWidth={2.1} /> : <Eye size={15} strokeWidth={2.1} />}
          </button>
          <EpisodeDownloadButton
            meta={meta}
            episode={{ season: ep.seasonNumber, episode: ep.episodeNumber, name: ep.name || undefined, still }}
            size={36}
          />
        </div>
      }
    />
  );
}

function formatAirDate(date?: string | null): string | null {
  if (!date) return null;
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
