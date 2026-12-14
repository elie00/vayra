import { Check, Star } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useCollectionProgress } from "@/lib/collections-progress";
import { useT } from "@/lib/i18n";
import {
  cleanCollectionTitle,
  collectionNameMatches,
  peekCollectionArtwork,
  peekTmdbCollection,
  tmdbCollection,
  tmdbCollectionImages,
  tmdbSearchCollectionId,
  type TmdbCollection,
} from "@/lib/providers/tmdb";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";

export function CollectionCard({
  id,
  name,
  knownBackdrop,
  knownCount,
  knownPosters,
  knownYearRange,
  knownRating,
  eager = false,
  onResolved,
}: {
  id: number;
  name: string;
  knownBackdrop?: string | null;
  knownCount?: number | null;
  knownPosters?: string[];
  knownYearRange?: string | null;
  knownRating?: string | null;
  eager?: boolean;
  onResolved?: (col: TmdbCollection) => void;
}) {
  const { settings } = useSettings();
  const { openCollection } = useView();
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const initialCol = id > 0 ? peekTmdbCollection(id) : null;
  const initialArt = id > 0 ? peekCollectionArtwork(id) : null;

  const [inView, setInView] = useState(Boolean(initialCol) || Boolean(eager));
  const [col, setCol] = useState<TmdbCollection | null>(initialCol);
  const [curatedBackdrop, setCuratedBackdrop] = useState<string | null>(
    initialArt?.cardBackdrop ?? null,
  );
  const [resolvedId, setResolvedId] = useState<number>(initialCol?.id ?? id);
  const [failedBackdrops, setFailedBackdrops] = useState<Set<string>>(() => new Set());
  const [displayedBackdrop, setDisplayedBackdrop] = useState<string | null>(null);
  const [activeLoaded, setActiveLoaded] = useState(false);

  useEffect(() => {
    if (inView) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: "420px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [inView]);

  useEffect(() => {
    setFailedBackdrops(new Set());
  }, [id]);

  useEffect(() => {
    if (!inView || !settings.tmdbKey) return;
    let cancelled = false;
    const colPromise = id > 0 ? tmdbCollection(settings.tmdbKey, id).catch(() => null) : Promise.resolve(null);
    const artPromise = id > 0 ? tmdbCollectionImages(settings.tmdbKey, id).catch(() => null) : Promise.resolve(null);

    void artPromise.then((art) => {
      if (!cancelled && art?.cardBackdrop) {
        setCuratedBackdrop(art.cardBackdrop);
      }
    });

    void (async () => {
      let fetched: TmdbCollection | null = await colPromise;
      if (!fetched || (id <= 0 && !collectionNameMatches(fetched.name, name))) {
        const healedId = await tmdbSearchCollectionId(settings.tmdbKey, name).catch(() => null);
        if (healedId != null && healedId !== id) {
          fetched = await tmdbCollection(settings.tmdbKey, healedId).catch(() => null);
        }
      }
      if (cancelled || !fetched) return;
      setCol(fetched);
      setResolvedId(fetched.id);
      onResolved?.(fetched);

      if (fetched.id !== id) {
        const art = await tmdbCollectionImages(settings.tmdbKey, fetched.id).catch(() => null);
        if (!cancelled && art?.cardBackdrop) {
          setCuratedBackdrop(art.cardBackdrop);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inView, id, name, settings.tmdbKey, onResolved]);

  const parts: Meta[] = useMemo(() => col?.parts ?? [], [col]);
  const progress = useCollectionProgress(parts);

  const displayTitle = col?.displayName || cleanCollectionTitle(name);
  const backdropCandidates = useMemo(() => {
    const out: string[] = [];
    for (const url of [curatedBackdrop, col?.cardBackdrop, knownBackdrop]) {
      if (url && !out.includes(url)) out.push(url);
    }
    return out;
  }, [curatedBackdrop, col?.cardBackdrop, knownBackdrop]);
  const activeBackdrop = useMemo(
    () => backdropCandidates.find((u) => !failedBackdrops.has(u)) ?? null,
    [backdropCandidates, failedBackdrops],
  );
  const posterStack =
    col && col.posterStack.length > 0 ? col.posterStack : (knownPosters ?? []);
  const count = col?.parts.length ?? knownCount ?? null;
  const yearRange = col?.yearRange ?? knownYearRange ?? null;
  const rating = col?.averageRating ?? knownRating ?? null;
  const playable = resolvedId > 0;

  const activeBackdropRef = useRef(activeBackdrop);
  activeBackdropRef.current = activeBackdrop;
  const backdropImgRef = useRef<HTMLImageElement | null>(null);
  const handleBackdropRef = useCallback((el: HTMLImageElement | null) => {
    backdropImgRef.current = el;
    const url = activeBackdropRef.current;
    if (!el || !url) return;
    if (el.complete && el.naturalWidth > 0) {
      setActiveLoaded(true);
      setDisplayedBackdrop(url);
    }
  }, []);

  useEffect(() => {
    if (!activeBackdrop) {
      setActiveLoaded(false);
      return;
    }
    const el = backdropImgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setActiveLoaded(true);
      setDisplayedBackdrop(activeBackdrop);
    } else {
      setActiveLoaded(false);
    }
  }, [activeBackdrop]);

  const failBackdrop = useCallback((url: string) => {
    setFailedBackdrops((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
    setActiveLoaded(false);
  }, []);

  const countLabel =
    count == null
      ? t("Collection")
      : count === 1
        ? t("{n} film", { n: count })
        : t("{count} films", { count });

  return (
    <button
      ref={ref}
      type="button"
      aria-disabled={!playable || undefined}
      onClick={() => {
        if (playable) openCollection(resolvedId);
      }}
      className={`group/card relative flex w-full flex-col rounded-2xl text-start transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas motion-reduce:transition-none ${
        playable
          ? "cursor-pointer hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
          : "cursor-default opacity-80"
      }`}
    >
      <div className="relative w-full pt-2.5">
        <div
          data-collection-deck="back"
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-3 rounded-t-xl bg-white/[0.045] ring-1 ring-inset ring-white/[0.05] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/card:-translate-y-1 motion-reduce:transition-none motion-reduce:group-hover/card:translate-y-0"
        />
        <div
          data-collection-deck="mid"
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-1 h-3 rounded-t-xl bg-white/[0.085] ring-1 ring-inset ring-white/[0.08] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/card:-translate-y-0.5 motion-reduce:transition-none motion-reduce:group-hover/card:translate-y-0"
        />

        <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl bg-elevated shadow-[0_14px_32px_-18px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.08)] ring-1 ring-inset ring-white/[0.08] transition-[box-shadow,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/card:ring-white/[0.18] group-hover/card:shadow-[0_22px_44px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.14)] motion-reduce:transition-none">
          {/* Ambient studio base when backdrop is absent or still decoding */}
          {posterStack[0] ? (
            <img
              src={posterStack[0]}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-2xl saturate-125"
            />
          ) : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-br from-raised/90 via-elevated to-canvas"
            />
          )}

          {/* Curated widescreen cover artwork (double-buffered so upgrades never flash blank) */}
          {displayedBackdrop && displayedBackdrop !== activeBackdrop && (
            <img
              src={displayedBackdrop}
              alt=""
              aria-hidden="true"
              decoding="async"
              draggable={false}
              className="absolute inset-0 h-full w-full object-cover object-center opacity-100 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/card:scale-[1.035] motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
            />
          )}
          {activeBackdrop && (
            <img
              key={activeBackdrop}
              ref={handleBackdropRef}
              src={activeBackdrop}
              alt=""
              loading={eager ? "eager" : "lazy"}
              fetchPriority={eager ? "high" : undefined}
              decoding="async"
              draggable={false}
              data-loaded={activeLoaded ? "true" : "false"}
              onLoad={() => {
                setActiveLoaded(true);
                setDisplayedBackdrop(activeBackdrop);
              }}
              onError={() => failBackdrop(activeBackdrop)}
              className="absolute inset-0 h-full w-full object-cover object-center opacity-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/card:scale-[1.035] data-[loaded=true]:opacity-100 motion-reduce:transition-none motion-reduce:group-hover/card:scale-100"
            />
          )}

          {/* Clean bottom VAYRA navy atmospheric fade so upper artwork breathes vividly */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[66%] bg-gradient-to-t from-[#0c141b]/95 via-[#0c141b]/48 to-transparent"
          />

          {/* Bottom editorial footer: title + frosted count pill + metadata */}
          <div className="absolute inset-x-4 bottom-3.5 z-10 flex flex-col gap-1.5 max-sm:inset-x-3 max-sm:bottom-2.5">
            <div className="flex items-end justify-between gap-2.5">
              <h3 className="min-w-0 flex-1 line-clamp-2 font-display text-[19px] font-semibold leading-[1.15] tracking-[-0.022em] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.75)] max-sm:text-[15.5px] max-sm:leading-[1.2]">
                {displayTitle}
              </h3>
              <span className="inline-flex shrink-0 items-center rounded-full bg-white/[0.12] px-2.5 py-0.5 text-[11.5px] font-medium leading-snug tabular-nums text-white/92 ring-1 ring-inset ring-white/[0.1] backdrop-blur-md max-sm:px-2 max-sm:text-[10.5px]">
                {countLabel}
              </span>
            </div>
            {(yearRange || rating || progress.watchedCount > 0) && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-medium tabular-nums text-white/72 max-sm:text-[11px]">
                {yearRange && <span>{yearRange}</span>}
                {yearRange && rating && (
                  <span aria-hidden="true" className="h-0.5 w-0.5 rounded-full bg-white/40" />
                )}
                {rating && (
                  <span className="inline-flex items-center gap-1 text-white/88">
                    <Star size={10.5} className="fill-amber-400/90 text-amber-400/90" />
                    {rating}
                  </span>
                )}
                {(yearRange || rating) && progress.watchedCount > 0 && (
                  <span aria-hidden="true" className="h-0.5 w-0.5 rounded-full bg-white/40" />
                )}
                {progress.watchedCount > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 ${
                      progress.complete ? "font-semibold text-white" : "text-accent"
                    }`}
                  >
                    <Check size={10.5} strokeWidth={2.5} />
                    {t("{watched}/{total} seen", {
                      watched: progress.watchedCount,
                      total: progress.releasedCount,
                    })}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Personal saga progress bar */}
          {progress.watchedCount > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] bg-white/15"
            >
              <div
                className="h-full rounded-e-full bg-accent transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${Math.round(progress.ratio * 100)}%` }}
              />
            </div>
          )}
        </div>
      </div>
    </button>
  );
}
