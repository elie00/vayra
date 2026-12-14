import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Poster, usePosterChain } from "@/components/poster";
import type { CalendarItem } from "@/lib/calendar";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { formatDateLong, splitCalendarTitle } from "./utils";

export function DayModal({
  dateISO,
  items,
  onClose,
  onOpenItem,
}: {
  dateISO: string;
  items: CalendarItem[];
  onClose: () => void;
  onOpenItem: (item: CalendarItem) => void;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[140] flex animate-fade-in items-center justify-center">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("common.close")}
        onClick={onClose}
        className="absolute inset-0 bg-[#0c141b]/68 backdrop-blur-md"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="day-modal-title"
        className="relative z-10 flex max-h-[80vh] w-[min(92vw,560px)] animate-modal-in flex-col overflow-hidden rounded-2xl border border-ink/[0.12] bg-elevated/95 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.75)] backdrop-blur-2xl"
      >
        <header className="flex items-center justify-between gap-4 border-b border-ink/[0.08] px-6 py-5">
          <div className="flex flex-col">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.22em] text-ink-subtle">
              {t("Releases")}
            </span>
            <h2 id="day-modal-title" className="font-display text-[22px] font-medium tracking-tight text-ink">
              {formatDateLong(dateISO)}
            </h2>
            <span className="mt-0.5 text-[12.5px] text-ink-muted">
              {items.length === 1
                ? t("{n} title", { n: items.length })
                : t("{n} titles", { n: items.length })}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="flex h-9 w-9 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <X size={16} />
          </button>
        </header>
        <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
          {items.map((item) => (
            <DayModalRow key={item.id} item={item} onOpen={onOpenItem} />
          ))}
        </div>
      </div>
    </div>
  );
}

function DayModalRow({
  item,
  onOpen,
}: {
  item: CalendarItem;
  onOpen: (item: CalendarItem) => void;
}) {
  const t = useT();
  const { settings } = useSettings();
  const poster = usePosterChain(
    settings.rpdbKey,
    item.id,
    item.poster ?? undefined,
    item.type === "tv" ? "series" : "movie",
  );
  const { title, episodeTag } = splitCalendarTitle(item.name);
  const tag = item.isAnime ? t("Anime") : item.type === "movie" ? t("Movie") : t("TV");
  const tagClass = item.isAnime
    ? "bg-rose-500/15 text-rose-400"
    : item.type === "movie"
      ? "bg-ink/[0.08] text-ink-muted"
      : "bg-accent/16 text-accent";
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className="flex items-start gap-3 rounded-xl border border-ink/[0.08] bg-ink/[0.04] p-3 text-start transition-colors hover:border-ink/[0.18] hover:bg-ink/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <div className="h-[78px] w-[52px] shrink-0 overflow-hidden rounded-md bg-elevated ring-1 ring-ink/[0.1]">
        {item.poster ? (
          <Poster
            src={poster.src}
            onError={poster.onError}
            seed={item.id}
            ratio="portrait"
            className="h-full w-full"
          />
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <span
            className={`shrink-0 rounded px-1.5 py-px text-[9.5px] font-bold uppercase tracking-[0.12em] ${tagClass}`}
          >
            {tag}
          </span>
          {episodeTag && (
            <span className="rounded bg-accent/16 px-1.5 py-px font-mono text-[10px] font-semibold tabular-nums text-accent">
              {episodeTag}
            </span>
          )}
          {item.voteAverage > 0 && (
            <span className="text-[11px] text-ink-muted">
              <span className="text-accent">★</span> {item.voteAverage.toFixed(1)}
            </span>
          )}
        </div>
        <p className="text-[14px] font-semibold leading-tight text-ink">{title}</p>
        {item.overview && (
          <p className="line-clamp-2 text-[12px] leading-relaxed text-ink-muted">{item.overview}</p>
        )}
      </div>
    </button>
  );
}
