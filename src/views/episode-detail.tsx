import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Download, Eye, Images, Play } from "lucide-react";
import type { Meta } from "@/lib/cinemeta";
import type { EpisodeDetail, EpisodeDetailSeed } from "@/lib/providers/tmdb/tmdb-episode-types";
import type { CastEntry } from "@/lib/providers/tmdb";
import { fetchEpisodeData, seedToEpisodeDetail } from "@/lib/episode-data-fetcher";
import { meta as fetchCinemetaMeta } from "@/lib/cinemeta";
import { useSettings, type Settings } from "@/lib/settings";
import { useScrollMemory, useView, type PlayEpisode } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { openUrl } from "@/lib/window";
import { useOmdbScores, omdbScores as fetchOmdbScores } from "@/lib/providers/omdb";
import { harborImdbEpisodes } from "@/lib/providers/harbor-imdb";
import { useTmdbImdbId } from "@/lib/providers/tmdb";
import { HeroRatings } from "@/views/detail/hero-ratings";
import { CastCard } from "@/views/detail/cast-card";
import { EpisodeDownloadButton } from "@/views/detail/episode-download-button";
import { MediaLightbox } from "@/views/detail/media-lightbox";
import { saveImageToDisk } from "@/lib/download/save-binary";
import { Row } from "@/components/row";
import { BackToTop } from "@/components/back-to-top";
import { Synopsis } from "@/views/detail/synopsis";
import { TitlePlate } from "@/views/detail/title-plate";
import { Pill } from "@/views/detail/pill";
import { PlayModeHint } from "@/views/detail/play-mode-hint";
import { TraktComments } from "@/views/detail/trakt-comments";
import { stremioIdToTraktTarget } from "@/lib/trakt/ids";
import { episodePageBlurred } from "@/lib/spoilers";
import { getEpisodeProgress } from "@/lib/episode-progress";
import { manualWatchedVersion, subscribeManualWatched } from "@/lib/manual-watched";

export interface EpisodeDetailViewProps {
  seriesId: string;
  season: number;
  episode: number;
  seriesMeta?: Meta;
  seed?: EpisodeDetailSeed;
}

function getEpisodeImageUrl(path: string | null | undefined, size = "original"): string | undefined {
  if (!path) return undefined;
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

export function EpisodeDetailView({
  seriesId,
  season,
  episode,
  seriesMeta: initialSeriesMeta,
  seed,
}: EpisodeDetailViewProps) {
  const t = useT();
  const { settings, update } = useSettings();
  const { openPicker, openMeta, goBack } = useView();

  const [seriesMeta, setSeriesMeta] = useState<Meta | null>(initialSeriesMeta || null);
  const [episodeData, setEpisodeData] = useState<EpisodeDetail | null>(() =>
    seed ? seedToEpisodeDetail(season, episode, seed) : null,
  );
  const [loading, setLoading] = useState(!seed);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLElement>(null);

  // The hero fills the screen, so there is no hovering it to peek the way an
  // episode row allows: hold the images until the viewer asks to see them.
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    setRevealed(false);
  }, [seriesId, season, episode]);
  const resolvedImdb = useTmdbImdbId(seriesMeta?.id);
  const imdbId = resolvedImdb ?? (seriesMeta?.id.startsWith("tt") ? seriesMeta.id : seed?.imdbId ?? null);
  const mwVersion = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const { watched } = useMemo(() => {
    void mwVersion;
    return getEpisodeProgress(seriesId, season, episode, episodeData?.runtime ?? null, imdbId ?? null, new Set());
  }, [seriesId, season, episode, episodeData?.runtime, imdbId, mwVersion]);
  const blurred = episodePageBlurred(settings, { watched }) && !revealed;
  const protectedText = settings.hideSpoilers && !watched && !revealed;
  const hideTitle = protectedText && settings.spoilerHideTitles;
  const hideDescription = protectedText && settings.spoilerHideDescriptions;

  const omdbScores = useOmdbScores(imdbId ?? undefined);
  const episodeImdbId = episodeData?.imdbId ?? undefined;
  const episodeOmdbScores = useOmdbScores(episodeImdbId);
  const [harborEpisodeRating, setHarborEpisodeRating] = useState<string | undefined>();
  useEffect(() => {
    setHarborEpisodeRating(undefined);
    if (!imdbId || !imdbId.startsWith("tt")) return;
    let cancelled = false;
    void harborImdbEpisodes(imdbId)
      .then((map) => {
        if (cancelled) return;
        const r = map.get(`${season}:${episode}`);
        if (r != null) setHarborEpisodeRating(r.toFixed(1));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [imdbId, season, episode]);
  useScrollMemory(`episode:${seriesId}:${season}:${episode}`, scrollRef);

  // Trigger OMDB fetch for episode IMDb ID (useOmdbScores only watches cache, doesn't fetch)
  useEffect(() => {
    if (!settings.omdbKey || !episodeImdbId) return;
    let cancelled = false;
    void fetchOmdbScores(settings.omdbKey, episodeImdbId).then(() => {
      if (cancelled) return;
    });
    return () => { cancelled = true; };
  }, [settings.omdbKey, episodeImdbId]);

  const episodeKey = `${seriesId}:${season}:${episode}`;
  const { tmdbKey } = settings;

  const seedRef = useRef(seed);
  seedRef.current = seed;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    let cancelled = false;
    const tr = tRef.current;
    const currentSeed = seedRef.current;
    const fallbackDetail = currentSeed ? seedToEpisodeDetail(season, episode, currentSeed) : null;
    setLoading(!fallbackDetail);
    setError(null);
    setEpisodeData(fallbackDetail);

    (async () => {
      try {
        let meta: Meta | undefined = initialSeriesMeta;
        if (!meta) {
          const fetched = await fetchCinemetaMeta("series", seriesId).catch(() => null);
          if (cancelled) return;
          if (!fetched) {
            if (!fallbackDetail) {
              setError(tr("Episode information is not available"));
              return;
            }
            meta = { id: seriesId, type: "series", name: seriesId };
          } else {
            meta = fetched;
          }
          setSeriesMeta(meta);
        }

        const data = await fetchEpisodeData(
          seriesId,
          meta,
          season,
          episode,
          { tmdbKey } as Settings,
          currentSeed,
        );
        if (cancelled) return;

        if (data) {
          setEpisodeData(data);
        } else if (!fallbackDetail) {
          setError(tr("Episode information is not available"));
        }
      } catch (err) {
        if (!cancelled && !fallbackDetail) {
          setError(err instanceof Error ? err.message : tr("An unexpected error occurred"));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [episode, episodeKey, initialSeriesMeta, season, seriesId, tmdbKey]);

  const background = getEpisodeImageUrl(episodeData?.stillPath, "original") ?? seriesMeta?.background ?? undefined;

  // Episode rating: hosted IMDb → OMDB (via episode IMDb ID) → TMDB vote_average → none
  const episodeRating = harborEpisodeRating ??
    episodeOmdbScores?.imdbRating ??
    (episodeData?.voteAverage && episodeData.voteAverage > 0
      ? episodeData.voteAverage.toFixed(1) : undefined);

  const seriesRating = omdbScores?.imdbRating ?? (imdbId ? seriesMeta?.imdbRating : undefined) ?? undefined;

  const traktResolution = stremioIdToTraktTarget(seriesId, { season, episode });

  // Inject IMDB ID into target if resolution succeeded but only has TMDB ID
  // (Trakt comments API only accepts IMDB/Trakt/slug IDs, not TMDB)
  if (traktResolution.ok && traktResolution.target.kind === "episode") {
    const target = traktResolution.target;
    if (imdbId && !target.show.ids.imdb) target.show.ids.imdb = imdbId;
    // Add episode-level ids for comment posting
    const epIds: { tmdb?: number; imdb?: string } = {};
    if (episodeData?.id) epIds.tmdb = episodeData.id;
    if (imdbId) epIds.imdb = imdbId;
    (target as { ids?: { tmdb?: number; imdb?: string } }).ids = epIds;
  }

  const playEpisode = useMemo<PlayEpisode | null>(() => {
    if (!episodeData) return null;
    return {
      season: episodeData.seasonNumber,
      episode: episodeData.episodeNumber,
      runtime: episodeData.runtime ?? undefined,
      name: episodeData.name,
      still: getEpisodeImageUrl(episodeData.stillPath, "w300") || undefined,
      overview: episodeData.overview || undefined,
      kitsuStreamId: seed?.kitsuStreamId,
      imdbId: seed?.imdbId ?? undefined,
      imdbSeason: seed?.imdbSeason,
      imdbEpisode: seed?.imdbEpisode,
    };
  }, [episodeData, seed]);

  const galleryStills = useMemo(() => {
    if (!episodeData) return [];
    const seen = new Set<string>();
    const raw: Array<{ filePath: string }> = [];
    if (episodeData.stillPath && !seen.has(episodeData.stillPath)) {
      seen.add(episodeData.stillPath);
      raw.push({ filePath: episodeData.stillPath });
    }
    for (const s of episodeData.stills ?? []) {
      if (!s?.filePath || seen.has(s.filePath)) continue;
      seen.add(s.filePath);
      raw.push({ filePath: s.filePath });
    }
    const filtered = raw.filter(
      (s, _idx, arr) => arr.length > 1 || s.filePath !== seriesMeta?.background,
    );
    return filtered.slice(0, 12).flatMap((s) => {
      const thumbUrl = getEpisodeImageUrl(s.filePath, "w780");
      const fullUrl = getEpisodeImageUrl(s.filePath, "original");
      if (!thumbUrl || !fullUrl) return [];
      return [{ filePath: s.filePath, thumbUrl, fullUrl }];
    });
  }, [episodeData, seriesMeta?.background]);

  const fullStillUrls = useMemo(() => galleryStills.map((s) => s.fullUrl), [galleryStills]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setLightboxIndex(null);
  }, [seriesId, season, episode]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const flash = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((cur) => (cur === text ? null : cur));
    }, 2400);
  }, []);

  const downloadStill = useCallback(
    (url: string, idx: number) => {
      if (!episodeData) return;
      const slug =
        (seriesMeta?.name ?? "episode")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "episode";
      const fileBase = `${slug}-s${episodeData.seasonNumber}e${episodeData.episodeNumber}-still-${idx + 1}`;
      saveImageToDisk(url, fileBase)
        .then((r) => {
          if (r.saved) flash(t("Saved to disk"));
        })
        .catch(() => flash(t("Download failed")));
    },
    [episodeData, seriesMeta?.name, flash, t],
  );

  const handleSetBackdrop = useCallback(
    (url: string) => {
      update({ theme: { ...settings.theme, backgroundImage: url, backgroundDim: 0.5 } });
      flash(t("Set as theme backdrop"));
    },
    [settings.theme, update, flash, t],
  );

  const handlePlay = useCallback(() => {
    if (!seriesMeta || !playEpisode) return;
    openPicker(seriesMeta, playEpisode, { autoPlay: settings.instantPlay, resume: true });
  }, [seriesMeta, playEpisode, openPicker, settings.instantPlay]);

  const handleSeriesClick = useCallback(() => {
    if (seriesMeta) openMeta(seriesMeta);
  }, [seriesMeta, openMeta]);

  if (error) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-12">
        <div className="max-w-md text-center">
          <h2 className="mb-4 text-[24px] font-semibold text-ink">{t("Episode Not Found")}</h2>
          <p className="mb-6 text-[14px] text-ink-muted">{error}</p>
          <div className="flex justify-center gap-3">
            <button
              onClick={goBack}
              className="flex items-center gap-2 rounded-lg bg-elevated px-5 py-2.5 text-[14px] font-semibold text-ink ring-1 ring-edge transition-colors hover:bg-raised"
            >
              <ArrowLeft size={16} />
              {t("Go Back")}
            </button>
            {seriesMeta && (
              <button
                onClick={handleSeriesClick}
                className="rounded-lg bg-ink px-5 py-2.5 text-[14px] font-semibold text-canvas transition-colors hover:bg-ink/90"
              >
                {t("View Series")}
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }

  if (loading || !episodeData || !seriesMeta) {
    return (
      <main className="absolute inset-0 z-30 overflow-y-auto bg-canvas">
        <section className="relative">
          <div className="relative h-[78vh] min-h-[640px] animate-pulse overflow-hidden bg-elevated">
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex flex-col items-center gap-4">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-ink-muted border-t-transparent" />
                <p className="text-[14px] text-ink-muted">{t("Loading episode details...")}</p>
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main
      ref={scrollRef}
      className="absolute inset-0 z-30 overflow-y-auto bg-canvas"
    >
      <section className="relative">
        <div
          data-tauri-drag-region
          className="harbor-bleed-stremio relative h-[78vh] min-h-[640px] overflow-hidden"
        >
          <div className="vayra-hero-fade-bottom pointer-events-none absolute inset-0 overflow-hidden">
            {background && (
              <img
                src={background}
                alt=""
                decoding="async"
                fetchPriority="high"
                className={`absolute inset-0 h-full w-full object-cover ${
                  blurred ? "scale-[1.04] blur-[26px]" : ""
                } transition-[filter,transform] duration-300`}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0c141b]/68 via-[#0c141b]/20 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r rtl:bg-gradient-to-l from-[#0c141b]/78 via-[#0c141b]/34 to-transparent" />
          </div>

          {(blurred || hideTitle || hideDescription) && (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="absolute end-8 top-8 flex h-10 items-center gap-2 rounded-full border border-white/12 bg-[#0e1a26]/88 px-4 text-[13px] font-medium text-white backdrop-blur-md transition-colors hover:bg-[#182b3e] focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <Eye size={15} strokeWidth={2.2} />
              {hideTitle || hideDescription ? t("Reveal episode details") : t("Reveal images")}
            </button>
          )}

          <div className="absolute inset-x-0 bottom-0 px-12 pb-14">
            <div className="max-w-3xl">
              <button
                onClick={handleSeriesClick}
                className="mb-4 inline-flex items-center gap-1 text-[14px] font-semibold text-ink-muted transition-colors hover:text-ink"
              >
                <ArrowLeft size={16} />
                {seriesMeta.name}
              </button>

              <TitlePlate
                title={hideTitle ? t("Episode {n}", { n: episode }) : `S${episodeData.seasonNumber}E${episodeData.episodeNumber} — ${episodeData.name}`}
                loading={false}
              />

              <div className="mt-6 flex flex-wrap items-center gap-3 text-[13px] font-medium text-ink-muted">
                {episodeData.airDate && !Number.isNaN(Date.parse(episodeData.airDate)) && (
                  <Pill>
                    {t("Aired {date}", { date: new Date(episodeData.airDate).toLocaleDateString() })}
                  </Pill>
                )}
                {episodeData.runtime && episodeData.runtime > 0 && (
                  <Pill>{t("{n} min", { n: episodeData.runtime })}</Pill>
                )}
                <HeroRatings
                  rating={episodeRating ?? seriesRating}
                  isAnime={Boolean(
                    seed?.isAnime ||
                      /^(kitsu|mal|anilist|anidb):/.test(seriesId) ||
                      /^(kitsu|mal|anilist|anidb):/.test(seriesMeta.id),
                  )}
                  scores={episodeOmdbScores ?? omdbScores}
                  mdblist={null}
                  imdbId={episodeImdbId ?? imdbId}
                  mediaType="show"
                  onOpenUrl={openUrl}
                />
              </div>

              <div className="mt-9 flex items-center gap-3">
                <PlayModeHint>
                  <button
                    type="button"
                    onClick={handlePlay}
                    className="flex h-11 items-center gap-2.5 rounded-full bg-ink px-6 text-[14.5px] font-semibold tracking-[-0.01em] text-canvas shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)] transition-[opacity,transform] duration-150 hover:opacity-92 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98]"
                  >
                    <Play size={18} fill="currentColor" />
                    {t("Play Episode")}
                  </button>
                </PlayModeHint>
                <EpisodeDownloadButton
                  meta={seriesMeta}
                  episode={playEpisode ?? undefined}
                  variant="bar"
                />
                {!blurred && galleryStills.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setLightboxIndex(0)}
                    aria-label={t("View stills")}
                    title={t("View stills")}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#0e1a26]/78 text-white shadow-[0_14px_34px_-12px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-[color,background-color,border-color,transform] duration-150 hover:border-white/28 hover:bg-[#182b3e]/92 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.96]"
                  >
                    <Images size={18} strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-16 px-12 pb-24 pt-14">
        {!hideDescription && episodeData.overview && (
          <Synopsis text={episodeData.overview} />
        )}

        {!hideDescription && episodeData.guestStars && episodeData.guestStars.length > 0 && (
          <section>
            <Row title={t("Guest Stars · {n}", { n: episodeData.guestStars.length })} min={128}>
              {episodeData.guestStars.map((star, i) => (
                <CastCard
                  key={`${star.id}-${i}`}
                  cast={{
                    id: star.id,
                    name: star.name,
                    character: star.character,
                    profilePath: star.profilePath,
                    order: i,
                  } as CastEntry}
                />
              ))}
            </Row>
          </section>
        )}

        {galleryStills.length > 0 && (
          <section>
            <h2 className="mb-6 flex items-baseline gap-2 text-[20px] font-bold text-ink">
              <span>{t("Stills")}</span>
              <span className="text-[13.5px] font-medium tabular-nums text-ink-subtle">
                {galleryStills.length}
              </span>
            </h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
              {galleryStills.map((still, idx) => (
                <div
                  key={still.filePath}
                  className="group relative aspect-video overflow-hidden rounded-xl border border-white/[0.08] bg-[#0c141b] shadow-[0_12px_30px_-18px_rgba(0,0,0,0.75)]"
                >
                  <button
                    type="button"
                    onClick={() => (blurred ? setRevealed(true) : setLightboxIndex(idx))}
                    aria-label={
                      blurred
                        ? t("Reveal images")
                        : hideTitle ? t("Still {n}", { n: idx + 1 })
                        : `${episodeData.name} — ${t("Still {n}", { n: idx + 1 })}`
                    }
                    className={`block h-full w-full text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                      blurred ? "cursor-pointer" : "cursor-zoom-in"
                    }`}
                  >
                    <img
                      src={still.thumbUrl}
                      alt=""
                      loading="lazy"
                      className={`h-full w-full object-cover transition-[transform,filter] duration-300 ${
                        blurred ? "scale-[1.04] blur-[18px]" : "group-hover:scale-105"
                      }`}
                    />
                  </button>
                  {!blurred && (
                    <span className="absolute end-2.5 top-2.5 flex items-center gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        aria-label={t("Download")}
                        title={t("Download")}
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadStill(still.fullUrl, idx);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#0e1a26]/88 text-white shadow-[0_4px_14px_rgba(0,0,0,0.45)] backdrop-blur-md transition-transform hover:scale-105 hover:bg-[#182b3e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-95"
                      >
                        <Download size={15} strokeWidth={2.2} />
                      </button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {settings.showTraktComments === true && !hideDescription && <TraktComments resolution={traktResolution} />}
      </div>

      {lightboxIndex != null &&
        fullStillUrls.length > 0 &&
        createPortal(
          <MediaLightbox
            images={fullStillUrls}
            index={lightboxIndex}
            onClose={() => setLightboxIndex(null)}
            onDownload={(url, i) => downloadStill(url, i)}
            onSetBackdrop={handleSetBackdrop}
          />,
          document.body,
        )}

      {toast &&
        createPortal(
          <div className="pointer-events-none fixed bottom-6 left-1/2 z-[160] -translate-x-1/2 animate-popover-in">
            <div className="flex items-center gap-2.5 rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/95 py-1.5 ps-1.5 pe-4 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.7)] backdrop-blur-xl">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/15 text-accent">
                <Check size={13} strokeWidth={2.6} />
              </span>
              <span className="text-[12.5px] font-medium text-ink">{toast}</span>
            </div>
          </div>,
          document.body,
        )}

      <BackToTop scrollRef={scrollRef} />
    </main>
  );
}
