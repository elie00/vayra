import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronRight, Info, Play, Plus, X } from "lucide-react";
import { meta as fetchMeta, type Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { useSearch } from "@/lib/search-context";
import { useSettings } from "@/lib/settings";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useView } from "@/lib/view";
import { toggleWatchlist, useInWatchlist } from "@/lib/watchlist";
import { haptic } from "./haptics";
import { closeMetaPreview, useMetaPreview } from "./meta-preview";
import { useSheetPresence } from "./sheet-presence";
import { useSheetDrag } from "./use-sheet-drag";

/**
 * A quick look at a title from a mobile row or grid, as streaming apps do it:
 * poster, facts and synopsis, round Play and watchlist actions, then a row to
 * the full details — instead of leaving the list at the first tap. Mounted
 * once from MobileIntegration.
 */
export function MetaPreviewSheet() {
  const current = useMetaPreview();
  // The title stays on the sheet while it slides away.
  const { shown, closing } = useSheetPresence(current);
  const meta = useFilledMeta(shown);
  const t = useT();
  const { settings } = useSettings();
  const { openMeta, openPicker } = useView();
  // Opened from search, the sheet sits over it; leaving for the title closes both.
  const { setOpen: setSearchOpen } = useSearch();
  const inWatchlist = useInWatchlist(meta?.id ?? "");
  const sheetRef = useRef<HTMLElement>(null);
  useSheetDrag(sheetRef, closeMetaPreview, current !== null);
  useFocusTrap(sheetRef, current !== null);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMetaPreview();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current]);

  if (!meta) return null;
  const facts = [meta.releaseInfo, meta.runtime, meta.imdbRating && `IMDb ${meta.imdbRating}`].filter(Boolean);
  const genres = (meta.genres ?? []).slice(0, 3).map((g) => t(g));
  const leave = () => {
    closeMetaPreview();
    setSearchOpen(false);
  };
  const details = () => {
    leave();
    openMeta(meta);
  };

  return (
    <div data-closing={closing ? "" : undefined} className="fixed inset-0 z-[210]">
      <button
        type="button"
        aria-label={t("common.close")}
        onClick={closeMetaPreview}
        className="vayra-scrim absolute inset-0 bg-black/60"
      />
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={meta.name}
        className="vayra-sheet absolute inset-x-0 bottom-0 flex max-h-[80dvh] flex-col rounded-t-[1.75rem] bg-elevated/95 ring-1 ring-[var(--cinema-rule)] shadow-[0_-16px_48px_-12px_rgba(0,0,0,0.7)] backdrop-blur-2xl"
      >
        <div aria-hidden className="flex shrink-0 justify-center pb-1 pt-2.5">
          <span className="h-1 w-8 rounded-full bg-ink-subtle/40" />
        </div>
        {/* min-h-0, not flex-1: the Android rule that pads `.flex-1.overflow-y-auto`
            scrollers for the tab bar would otherwise pad this sheet too. */}
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-[calc(1rem+var(--vayra-safe-bottom))] pt-2">
          <div className="flex gap-4">
            {meta.poster && (
              <img
                src={meta.poster}
                alt=""
                className="aspect-[2/3] w-[5.5rem] shrink-0 rounded-lg object-cover ring-1 ring-[var(--cinema-rule)]"
              />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
              <h2 className="pe-9 type-title-3 font-semibold leading-tight tracking-[-0.01em] text-ink" dir="auto">
                {meta.name}
              </h2>
              {facts.length > 0 && <p className="type-footnote text-ink-subtle">{facts.join(" · ")}</p>}
              {genres.length > 0 && <p className="type-footnote text-ink-muted">{genres.join(" • ")}</p>}
            </div>
            {/* A 48 px touch target around the 32 px disc, which stays where it was. */}
            <button
              type="button"
              onClick={closeMetaPreview}
              aria-label={t("common.close")}
              className="group absolute end-2 top-3 flex h-12 w-12 items-center justify-center"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink/[0.10] text-ink-muted transition-transform duration-150 group-active:scale-90">
                <X size={16} strokeWidth={2.4} />
              </span>
            </button>
          </div>
          {meta.description && (
            <p className="mt-4 line-clamp-4 type-callout leading-relaxed text-ink-muted" dir="auto">
              {meta.description}
            </p>
          )}
          <div className="mt-5 flex gap-6 px-1">
            {meta.type === "movie" && (
              <RoundAction
                label={t("Play")}
                primary
                onClick={() => {
                  leave();
                  openPicker(meta, undefined, { autoPlay: settings.instantPlay, resume: true });
                }}
              >
                <Play size={20} fill="currentColor" className="ms-0.5" />
              </RoundAction>
            )}
            <RoundAction
              label={t("To watch")}
              ariaLabel={inWatchlist ? t("In Watchlist") : t("Add to Watchlist")}
              pressed={inWatchlist}
              onClick={() => {
                haptic(inWatchlist ? "tick" : "confirm");
                toggleWatchlist({ id: meta.id, type: meta.type, name: meta.name, poster: meta.poster });
              }}
            >
              {inWatchlist ? <Check size={20} strokeWidth={2.4} /> : <Plus size={20} strokeWidth={2.2} />}
            </RoundAction>
          </div>
          <button
            type="button"
            onClick={details}
            className="mt-5 flex min-h-11 w-full items-center gap-3 border-t border-[var(--cinema-rule)] py-3.5 text-start type-callout font-medium text-ink transition-opacity active:opacity-60"
          >
            <Info size={18} strokeWidth={2} className="text-ink-muted" />
            <span className="flex-1">{t("Details & more")}</span>
            <ChevronRight size={18} strokeWidth={2} className="dir-icon text-ink-subtle" />
          </button>
        </div>
      </section>
    </div>
  );
}

// A search result carries little more than a name and a year. Fetch the rest
// so the sheet has a synopsis, a runtime and genres to show, not an empty card.
function useFilledMeta(meta: Meta | null): Meta | null {
  const [full, setFull] = useState<Meta | null>(null);
  const id = meta?.id;
  const type = meta?.type;
  const thin = !!meta && !meta.description;
  useEffect(() => {
    if (!thin || !id || !/^tt\d/.test(id) || (type !== "movie" && type !== "series")) return;
    let cancelled = false;
    fetchMeta(type, id)
      .then((m) => {
        if (!cancelled && m) setFull(m);
      })
      .catch(() => { /* The sheet keeps what the list knew. */ });
    return () => {
      cancelled = true;
    };
  }, [thin, id, type]);
  if (!meta || !full || full.id !== meta.id) return meta;
  return {
    ...meta,
    description: meta.description ?? full.description,
    runtime: meta.runtime ?? full.runtime,
    genres: meta.genres?.length ? meta.genres : full.genres,
    imdbRating: meta.imdbRating ?? full.imdbRating,
    releaseInfo: meta.releaseInfo ?? full.releaseInfo,
  };
}

function RoundAction({
  label,
  ariaLabel,
  primary = false,
  pressed,
  onClick,
  children,
}: {
  label: string;
  ariaLabel?: string;
  primary?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      className="group flex w-14 flex-col items-center gap-2 type-caption font-medium text-ink-muted"
    >
      <span
        className={`flex h-12 w-12 items-center justify-center rounded-full transition-transform duration-150 ease-out group-active:scale-90 ${
          primary
            ? "bg-ink text-canvas"
            : pressed
              ? "bg-accent/18 text-accent ring-1 ring-inset ring-accent/40"
              : "bg-ink/[0.10] text-ink"
        }`}
      >
        {children}
      </span>
      {label}
    </button>
  );
}
