import { lazy, Suspense, useRef, useState } from "react";
import { Check, Download, Play, Plus, X } from "lucide-react";
import type { Slide } from "@/components/hero-carousel";
import { HarborMark } from "@/components/icons/harbor-mark";
import { PickCard } from "@/components/pick-card";
import { NewEpisodeBadge } from "@/components/new-episode-badge";
import { TopRankCard } from "@/components/top-rank-card";
import { MOBILE_POSTER_MIN, Row } from "@/components/row";
import { TmdbNudge } from "@/components/nudge";
import { isHiddenByLifecycle, useSeriesLifecycleVersion } from "@/lib/continuity";
import { dismissCwById, isCwDismissedId, useCwDismissVersion } from "@/lib/cw-dismiss";
import { emitAppFeedback } from "@/lib/app-feedback";
import type { Meta } from "@/lib/cinemeta";
import { validatedDownloadSource } from "@/lib/download/offline-playback";
import { useT } from "@/lib/i18n";
import { useHasNewEpisode, useHasNewEpisodeForMeta } from "@/lib/new-episodes";
import { useSettings } from "@/lib/settings";
import {
  episodeFromVideoId,
  isAnimeCwItem,
  libraryMetaType,
  type LibraryItem,
} from "@/lib/stremio";
import { useView } from "@/lib/view";
import { toggleWatchlist, useInWatchlist } from "@/lib/watchlist";
import type { HomeRow } from "@/views/home/home-types";
import { RowSkeleton } from "@/views/home/row-skeleton";
import { useWatchlistData } from "@/views/library/use-watchlist-data";
import { lumaStore, useLuma, type LumaResumeEntry } from "@/lib/luma";
import { OfflineMark, useOfflineIds } from "@/mobile/offline-mark";
import { useDownloads, type DownloadItem } from "@/lib/download/downloads-store";
import { haptic } from "@/mobile/haptics";
import { lumaResumeEpisode, resolveLumaResumeTarget } from "@/lib/luma/resume-target";
import { unifiedResumes } from "@/lib/unified-resumes";

const SyncConflictBanner = lazy(() =>
  import("@/components/sync-conflict-banner").then((m) => ({ default: m.SyncConflictBanner })),
);
const SessionHandoffBanner = lazy(() =>
  import("@/components/session-handoff-banner").then((m) => ({ default: m.SessionHandoffBanner })),
);

// Mobile-first Home (streaming-app model: hero, Continue Watching, poster rails). Rendered from `Home` in
// src/views/home.tsx when isMobileTauri(); every data hook still runs in the
// original component and its already-computed values are passed as props here.
//
// Usage (inside Home, right before the desktop return):
//   if (isMobileTauri())
//     return (
//       <MobileHome
//         nudgeSuppress={tmdbProvidedByAddon || settings.homeMode === "classic"}
//         heroSlides={heroSlides}
//         signedIn={!!authKey}
//         cwItems={cwItems}
//         onDismissCw={onDismissCw}
//         top10={top10}
//         top10Title={displayed.top10Title}
//         rows={visibleRows}
//         loadMore={loadMore}
//       />
//     );
export function MobileHome({
  nudgeSuppress,
  heroSlides,
  signedIn,
  cwItems,
  onDismissCw,
  top10,
  top10Title,
  rows,
  loadMore,
}: {
  nudgeSuppress: boolean;
  heroSlides: Slide[];
  signedIn: boolean;
  cwItems: LibraryItem[];
  onDismissCw: (item: LibraryItem) => void;
  top10: Meta[];
  top10Title: string;
  rows: HomeRow[];
  loadMore: (rowKey: string) => void;
}) {
  const t = useT();
  const luma = useLuma();
  const lifecycleVer = useSeriesLifecycleVersion();
  void lifecycleVer;
  const visibleCwItems = cwItems.filter((item) => !isHiddenByLifecycle(item._id));
  const top10RailTitle = top10Title
    ? top10Title.toLowerCase().includes("top")
      ? t(top10Title)
      : t("Top 10 {name}", { name: t(top10Title) })
    : t("Top 10");

  return (
    <main className="flex-1 overflow-y-auto px-4 pt-[calc(5rem+var(--harbor-status-bar,1.75rem))]">
      <div className="flex flex-col gap-8 pt-2">
        {heroSlides.length > 0 && <MobileHeroRow slides={heroSlides} />}

        <Suspense fallback={null}>
          <SessionHandoffBanner />
        </Suspense>

        {(luma.conflicts?.length ?? 0) > 0 && (
          <Suspense fallback={null}>
            <SyncConflictBanner />
          </Suspense>
        )}

        <MobileContinueWatching items={visibleCwItems} signedIn={signedIn} onDismiss={onDismissCw} withLuma />

        {top10.length >= 10 && (
          <Row title={top10RailTitle} min={132} shape="rank" scrollKey="home:mobile:top10">
            {top10.map((m, i) => (
              <TopRankCard key={m.id} meta={m} rank={i + 1} />
            ))}
          </Row>
        )}

        <MobileOfflineRail />
        <MobileWatchlistRail />
        <TmdbNudge suppress={nudgeSuppress} />

        {rows.length === 0
          ? Array.from({ length: 5 }).map((_, i) => <RowSkeleton key={`skel-${i}`} />)
          : rows.map((row) => <MobileRail key={row.key} row={row} onLoadMore={loadMore} />)}
      </div>
    </main>
  );
}

/** Hero slides for a catalog page, where the page already says what they are. */
export function heroSlides(metas: Meta[]): Slide[] {
  return metas.map((meta, i) => ({ meta, rank: { label: "", position: i + 1 } }));
}

// A single full-width hero card, as streaming apps open their home: the title
// centred over the artwork, a line of genres, then Play and the watchlist side
// by side. Exported so MobileDiscover can reuse it for its featured item. Play
// starts a movie (like the preview sheet) and opens a series to pick an episode.
export function MobileHeroCard({ meta, label }: { meta: Meta; label?: string }) {
  const t = useT();
  const { settings } = useSettings();
  const { openMeta, openPicker } = useView();
  const inWatchlist = useInWatchlist(meta.id);
  const bg = meta.background || meta.poster;
  const tags = [meta.releaseInfo, ...(meta.genres ?? []).slice(0, 3).map((g) => t(g))].filter(Boolean);

  return (
    <div
      className="relative aspect-[4/5] w-full overflow-hidden rounded-3xl bg-[#0e1a26] ring-1 ring-white/12 shadow-[0_24px_48px_-24px_rgba(0,0,0,0.8)]"
    >
      <button
        type="button"
        aria-label={meta.name}
        onClick={() => openMeta(meta)}
        className="absolute inset-0 z-0 cursor-pointer"
      />
      {bg && (
        <img src={bg} alt="" decoding="async" className="pointer-events-none absolute inset-0 h-full w-full object-cover" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0c141b] via-[#0c141b]/45 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 px-5 pb-5 text-center [&_button]:pointer-events-auto">
        {label && (
          <span className="flex items-center gap-1.5 type-micro font-semibold uppercase tracking-[0.28em] text-[#bfd0df]">
            <HarborMark className="h-3.5 w-3.5 text-white" />
            {t(label)}
          </span>
        )}
        {meta.logo ? (
          <img
            src={meta.logo}
            alt={meta.name}
            decoding="async"
            className="max-h-20 w-auto max-w-[78%] object-contain drop-shadow-[0_4px_18px_rgba(0,0,0,0.45)]"
          />
        ) : (
          <h2 className="font-display type-display font-semibold leading-[1.05] tracking-tight text-white" dir="auto">
            {meta.name}
          </h2>
        )}
        {tags.length > 0 && (
          <p className="flex flex-wrap items-center justify-center gap-x-2 type-footnote text-[#bfd0df]">
            {tags.map((tag, i) => (
              <span key={`${tag}-${i}`} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden className="h-1 w-1 rounded-full bg-[#a4b8ca]" />}
                {tag}
              </span>
            ))}
          </p>
        )}
        <div className="mt-1 flex w-full gap-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (meta.type === "movie") openPicker(meta, undefined, { autoPlay: settings.instantPlay, resume: true });
              else openMeta(meta);
            }}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-white type-callout font-semibold text-[#0c141b] shadow-sm transition-transform active:scale-95"
          >
            <Play size={18} fill="currentColor" />
            {t("Play")}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              haptic(inWatchlist ? "tick" : "confirm");
              toggleWatchlist({
                id: meta.id,
                type: meta.type,
                name: meta.name,
                poster: meta.poster,
              });
            }}
            aria-label={inWatchlist ? t("In Watchlist") : t("Add to Watchlist")}
            aria-pressed={inWatchlist}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.12] type-callout font-semibold text-white backdrop-blur-md transition-transform active:scale-95"
          >
            {inWatchlist ? <Check size={18} strokeWidth={2.4} /> : <Plus size={18} strokeWidth={2.2} />}
            {t("To watch")}
          </button>
        </div>
      </div>
    </div>
  );
}

function MobileOfflineRail() {
  const { openPlayer, setView } = useView();
  const t = useT();
  const downloads = useDownloads();
  const ready = downloads.filter((item) => item.status === "done");
  if (!ready.length) return null;

  const playOffline = (item: DownloadItem) => {
    haptic("tick");
    void validatedDownloadSource(item).then((src) => {
      if (src) {
        openPlayer(src);
      } else {
        emitAppFeedback({
          kind: "error",
          text: t("This file is missing or incomplete. Download it again from the title page."),
        });
      }
    });
  };

  return (
    <Row
      title={t("Available offline")}
      min={MOBILE_POSTER_MIN}
      scrollKey="home:mobile:offline"
      onViewAll={() => setView("downloads")}
    >
      {ready.slice(0, 12).map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => playOffline(item)}
          aria-label={item.subtitle ? `${item.title} · ${item.subtitle}` : item.title}
          className="group flex w-full min-w-0 flex-col gap-2 text-start transition-transform active:scale-[0.97]"
        >
          <span className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-elevated ring-1 ring-white/10">
            {item.poster ? (
              <img
                src={downscaleTmdb(item.poster)}
                alt=""
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <span aria-hidden className="absolute inset-0 flex items-center justify-center text-ink-subtle">
                <Download size={22} />
              </span>
            )}
            <OfflineMark />
            <span
              aria-hidden
              className="absolute bottom-2 end-2 flex h-9 w-9 items-center justify-center rounded-full bg-canvas/85 text-ink backdrop-blur-sm ring-1 ring-white/15"
            >
              <Play size={14} fill="currentColor" className="ms-0.5" />
            </span>
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate type-footnote font-semibold text-ink">{item.title}</span>
            {item.subtitle && <span className="truncate type-caption text-ink-subtle">{item.subtitle}</span>}
          </span>
        </button>
      ))}
    </Row>
  );
}

function MobileWatchlistRail() {
  const t = useT();
  const { setView } = useView();
  const { merged } = useWatchlistData();
  const items = [...merged]
    .sort((a, b) => (b.date ?? 0) - (a.date ?? 0))
    .slice(0, 18);
  if (items.length === 0) return null;
  return (
    <Row
      title={t("My Watchlist")}
      min={MOBILE_POSTER_MIN}
      scrollKey="home:mobile:watchlist"
      onViewAll={() => setView("library")}
    >
      {items.map((item) => (
        <PickCard key={item.key} meta={item.meta} />
      ))}
    </Row>
  );
}

export function MobileHeroRow({ slides }: { slides: Slide[] }) {
  const t = useT();
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const per = el.scrollWidth / slides.length;
    if (per <= 0) return;
    setActive(Math.max(0, Math.min(slides.length - 1, Math.round(Math.abs(el.scrollLeft) / per))));
  };

  return (
    <div className="mobile-feature -mx-4 -mt-[calc(5.5rem+var(--harbor-status-bar,1.75rem))] flex flex-col gap-1">
      <div
        ref={ref}
        role="region" aria-label={t("Discoveries")}
        onScroll={onScroll}
        className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((s, i) => (
          <div key={s.meta.id} inert={i !== Math.min(active, slides.length - 1) || undefined} className="w-full shrink-0 snap-center overflow-hidden [&[inert]_.mobile-actions]:invisible">
            <HeroSlide meta={s.meta} label={s.rank.label} />
          </div>
        ))}
      </div>
      {slides.length > 1 && (
        <div className="mobile-pages" role="group" aria-label={t("Discoveries")}>
          {slides.map(({ meta }, i) => (
            <button type="button" key={meta.id} aria-label={meta.name} aria-pressed={i === Math.min(active, slides.length - 1)}
              onClick={() => {
                const rail = ref.current;
                if (!rail) return;
                const rtl = getComputedStyle(rail).direction === "rtl";
                rail.scrollTo({ left: (rtl ? -1 : 1) * rail.clientWidth * i,
                  behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
              }}>
              <span aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HeroSlide({ meta, label }: { meta: Meta; label?: string }) {
  const t = useT();
  const { settings } = useSettings();
  const { openMeta, openPicker } = useView();
  const inWatchlist = useInWatchlist(meta.id);
  const bg = meta.background || meta.poster;
  const tags = [meta.releaseInfo, ...(meta.genres ?? []).slice(0, 2).map((g) => t(g))].filter(Boolean);

  return (
    <div className="relative">
      <button type="button" onClick={() => openMeta(meta)} aria-label={meta.name} className="mobile-artwork relative block w-full overflow-hidden bg-elevated">
        {bg && <img src={bg} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" />}
        <span aria-hidden className="absolute inset-0 bg-gradient-to-b from-canvas/50 via-transparent via-40% to-canvas" />
      </button>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-2 px-4">
        {label && (
          <span className="flex items-center gap-1.5 type-caption font-semibold uppercase tracking-[0.24em] text-ink-muted">
            <HarborMark className="h-3.5 w-3.5 text-accent" />
            {t(label)}
          </span>
        )}
        {meta.logo ? (
          <img src={meta.logo} alt={meta.name} decoding="async" className="max-h-20 w-auto max-w-[75%] object-contain object-left drop-shadow-[0_4px_18px_rgba(0,0,0,0.45)]" />
        ) : (
          <h2 className="line-clamp-2 font-display text-[34px] font-medium leading-[1.02] tracking-tight text-ink" dir="auto">
            {meta.name}
          </h2>
        )}
        {tags.length > 0 && <p className="type-footnote text-ink-muted">{tags.join("  ·  ")}</p>}
        <div className="mobile-actions pointer-events-auto mt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={() => (meta.type === "movie" ? openPicker(meta, undefined, { autoPlay: settings.instantPlay, resume: true }) : openMeta(meta))}
            className="flex h-12 items-center gap-2.5 rounded-full ps-1 pe-4 text-[20px] leading-7 font-semibold text-ink transition-transform active:scale-95"
          >
            <Play size={24} fill="currentColor" />
            {t("Play")}
          </button>
          <button
            type="button"
            onClick={() => {
              haptic(inWatchlist ? "tick" : "confirm");
              toggleWatchlist({ id: meta.id, type: meta.type, name: meta.name, poster: meta.poster });
            }}
            aria-label={inWatchlist ? t("In Watchlist") : t("Add to Watchlist")}
            aria-pressed={inWatchlist}
            className="flex h-12 w-12 items-center justify-center rounded-full text-ink transition-transform active:scale-90"
          >
            {inWatchlist ? <Check size={28} strokeWidth={2.2} /> : <Plus size={30} strokeWidth={1.8} />}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * One Continue Watching rail. With `withLuma` (Home), titles LUMA resumes on this
 * device come first, at their exact position, then library items it does not
 * already hold; the separate "Resume with LUMA" rail made them look doubled.
 */
export function MobileContinueWatching({
  items,
  signedIn,
  onDismiss,
  withLuma = false,
}: {
  items: LibraryItem[];
  signedIn: boolean;
  onDismiss: (item: LibraryItem) => void;
  withLuma?: boolean;
}) {
  const t = useT();
  const luma = useLuma();
  const dismissVer = useCwDismissVersion();
  void dismissVer;
  const offline = useOfflineIds();
  const { settings } = useSettings();
  const { openPicker, openPlayer } = useView();
  void signedIn;
  const resumes =
    withLuma && luma.document.preferences.rememberActivity
      ? [...luma.document.resumes]
          .filter((entry) => {
            const id =
              entry.ref.kind === "catalog"
                ? entry.ref.metaId
                : `local:${entry.ref.entryId}`;
            return !isCwDismissedId(id) && !isHiddenByLifecycle(id);
          })
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 12)
      : [];
  const merged = unifiedResumes(resumes, items).slice(0, 12);
  if (merged.length === 0) return null;

  const resumeLuma = (entry: LumaResumeEntry) => {
    const target = resolveLumaResumeTarget(entry);
    if (target.kind === "missing-local") lumaStore().clearResume(entry.id);
    else if (target.kind === "local") openPlayer(target.player);
    else openPicker(target.meta, target.episode, { autoPlay: settings.instantPlay || (typeof navigator !== "undefined" && navigator.onLine === false), resume: true });
  };

  return (
    <Row title={t("Continue Watching")} min={150} shape="landscape" scrollKey="mobile:cw">
      {merged.map((entry) =>
        entry.kind === "local" ? (
          <MobileLumaResumeCard
            key={`luma-${entry.entry.id}`}
            entry={entry.entry}
            tmdbKey={settings.tmdbKey}
            offline={entry.entry.ref.kind === "local-library" || offline.has(entry.entry.ref.metaId)}
            onOpen={() => resumeLuma(entry.entry)}
            onDismiss={() =>
              dismissCwById(
                entry.entry.ref.kind === "catalog"
                  ? entry.entry.ref.metaId
                  : `local:${entry.entry.ref.entryId}`,
              )
            }
          />
        ) : (
          <MobileCwCard
            key={entry.item._id}
            item={entry.item}
            onDismiss={onDismiss}
            offline={offline.has(entry.item._id)}
          />
        ),
      )}
    </Row>
  );
}

function MobileLumaResumeCard({
  entry,
  tmdbKey,
  offline,
  onOpen,
  onDismiss,
}: {
  entry: LumaResumeEntry;
  tmdbKey: string;
  offline: boolean;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const ep = lumaResumeEpisode(entry);
  const catalogRef = entry.ref.kind === "catalog" ? entry.ref : null;
  const newEpisode = useHasNewEpisodeForMeta(
    catalogRef?.mediaType === "series" ? catalogRef.metaId : null,
    catalogRef?.mediaType,
    entry.updatedAt,
    tmdbKey,
  );
  return (
    <ResumeCard
      still={downscaleTmdb(entry.presentation.artwork)}
      title={entry.presentation.title}
      label={ep ? `S${ep.season}E${ep.episode}` : ""}
      progress={entry.durationMs > 0 ? Math.min(1, entry.positionMs / entry.durationMs) : 0}
      onOpen={onOpen}
      onDismiss={onDismiss}
      offline={offline}
      newEpisode={newEpisode}
    />
  );
}

// A library item's resume card. Like the desktop card, a tap opens the title at
// that episode.
function MobileCwCard({
  item,
  onDismiss,
  offline,
}: {
  item: LibraryItem;
  onDismiss: (item: LibraryItem) => void;
  offline: boolean;
}) {
  const t = useT();
  const { settings } = useSettings();
  const { openMeta } = useView();
  const newEpisode = useHasNewEpisode(item, settings.tmdbKey);
  const dur = item.state?.duration ?? 0;
  const off = item.state?.timeOffset ?? 0;
  const kitsuThreeSeg =
    /^(kitsu|mal|anilist|anidb):/.test(item._id) &&
    (item.state?.video_id ?? "").split(":").length === 3;
  const kitsuEp = kitsuThreeSeg ? Number((item.state?.video_id ?? "").split(":")[2]) : NaN;
  const ep =
    item.state?.season && item.state?.episode
      ? { season: item.state.season, episode: item.state.episode }
      : kitsuThreeSeg && Number.isFinite(kitsuEp) && kitsuEp > 0
        ? { season: 1, episode: kitsuEp }
        : episodeFromVideoId(item.state?.video_id);
  const baseLabel =
    isAnimeCwItem(item) && ep ? `Ep ${ep.episode}` : ep ? `S${ep.season}E${ep.episode}` : "";
  const label = item.upNext ? (baseLabel ? `${baseLabel} · ${t("Up Next")}` : t("Up Next")) : baseLabel;
  const meta: Meta = {
    id: item._id,
    type: libraryMetaType(item.type),
    name: item.name,
    poster: item.poster,
    background: item.background,
  };
  return (
    <ResumeCard
      still={downscaleTmdb(item.background || item.poster)}
      title={item.name}
      label={label}
      progress={dur > 0 ? Math.min(1, off / dur) : 0}
      onOpen={() => openMeta(meta, ep ? { episodeHint: ep } : undefined)}
      onDismiss={() => onDismiss(item)}
      offline={offline}
      newEpisode={newEpisode}
    />
  );
}

// A landscape still with the progress along its bottom edge, then the title and
// episode, and a button to drop it from the rail.
function ResumeCard({
  still,
  title,
  label,
  progress,
  onOpen,
  onDismiss,
  offline,
  newEpisode = 0,
}: {
  still?: string;
  title: string;
  label: string;
  progress: number;
  onOpen: () => void;
  onDismiss: () => void;
  /** Downloaded or in the local library: a small mark, not a label. */
  offline: boolean;
  newEpisode?: number;
}) {
  const t = useT();
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <button
        type="button"
        onClick={onOpen}
        aria-label={label ? `${title} · ${label}` : title}
        className="relative aspect-[16/9] w-full overflow-hidden rounded-xl bg-elevated ring-1 ring-white/10 transition-transform active:scale-[0.97]"
      >
        {still ? (
          <img src={still} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span aria-hidden className="absolute inset-0 flex items-center justify-center text-ink-subtle">
            <Play size={22} fill="currentColor" />
          </span>
        )}
        {newEpisode > 0 && (
          <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 z-[2] flex justify-center">
            <NewEpisodeBadge count={newEpisode} compact />
          </div>
        )}
        {offline && <OfflineMark />}
      </button>
      <div className="mx-auto h-[3px] w-[68%] overflow-hidden rounded-full bg-ink/20" aria-hidden="true">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${progress * 100}%` }}
        />
      </div>
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-1">
          <p className="truncate type-footnote font-semibold text-ink">{title}</p>
          {label && <p className="type-caption tabular-nums text-ink-subtle">{label}</p>}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("Remove from Continue Watching")}
          className="-me-3 -mt-3 flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors active:bg-elevated active:text-ink"
        >
          <X size={16} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}

export function MobileRail({
  row,
  onLoadMore,
  scrollPrefix = "home:mobile",
}: {
  row: HomeRow;
  onLoadMore: (rowKey: string) => void;
  scrollPrefix?: string;
}) {
  const t = useT();
  const { openGrid } = useView();
  const metas = row.metas.filter((m) => typeof m.id === "string");
  if (metas.length === 0) return null;
  const viewAll = row.fetcher
    ? () => openGrid({ title: t(row.name), fetcher: row.fetcher!, initial: row.metas })
    : undefined;
  return (
    <Row
      title={t(row.name)}
      min={MOBILE_POSTER_MIN}
      scrollKey={`${scrollPrefix}:${row.key}`}
      onViewAll={viewAll}
      onEndReached={row.hasMore ? () => onLoadMore(row.key) : undefined}
    >
      {metas.map((m, i) => (
        <PickCard key={`${m.id}-${i}`} meta={m} />
      ))}
    </Row>
  );
}

function downscaleTmdb(url?: string): string | undefined {
  if (!url) return url;
  return url.replace(/\/t\/p\/(original|w1280|w780|w500)\//, "/t/p/w300/");
}
