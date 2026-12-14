import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Poster, usePosterChain } from "@/components/poster";
import type { CalendarItem } from "@/lib/calendar";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { formatDateLong, splitCalendarTitle } from "./utils";

export function CalendarChip({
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
  const [hovered, setHovered] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const { title, episodeTag } = splitCalendarTitle(item.name);
  const tag = item.isAnime ? t("Anime") : item.type === "movie" ? t("Movie") : t("TV");
  const tagClass = item.isAnime
    ? "bg-rose-500/15 text-rose-400"
    : item.type === "movie"
      ? "bg-ink/[0.08] text-ink-muted"
      : "bg-accent/16 text-accent";
  return (
    <button
      ref={ref}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(item);
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="group relative flex min-w-0 items-center gap-2 rounded-lg border border-ink/[0.07] bg-ink/[0.045] p-1 pe-2 text-start transition-colors hover:border-ink/[0.18] hover:bg-ink/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <div className="h-8 w-[22px] shrink-0 overflow-hidden rounded-[4px] bg-ink/[0.06] ring-1 ring-ink/[0.08]">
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
      <span className="flex-1 truncate text-[11.5px] font-medium text-ink">{title}</span>
      {episodeTag ? (
        <span className="shrink-0 rounded bg-accent/16 px-1.5 py-px font-mono text-[9.5px] font-semibold tabular-nums text-accent">
          {episodeTag}
        </span>
      ) : (
        <span
          className={`hidden shrink-0 rounded px-1.5 py-px text-[9px] font-bold uppercase tracking-[0.11em] xl:inline ${tagClass}`}
        >
          {tag}
        </span>
      )}
      {hovered && <ChipTooltip item={item} anchorRef={ref} />}
    </button>
  );
}

function ChipTooltip({
  item,
  anchorRef,
}: {
  item: CalendarItem;
  anchorRef: React.RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const { settings } = useSettings();
  const poster = usePosterChain(
    settings.rpdbKey,
    item.id,
    item.poster ?? undefined,
    item.type === "tv" ? "series" : "movie",
  );
  const tipRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: 0,
    top: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const tip = tipRef.current;
    if (!anchor || !tip) return;
    const rect = anchor.getBoundingClientRect();
    const tw = tip.offsetWidth || 320;
    const th = tip.offsetHeight || 220;
    const margin = 8;
    let left = rect.right + margin;
    if (left + tw > window.innerWidth - 16) left = rect.left - tw - margin;
    if (left < 16) left = 16;
    let top = rect.top + rect.height / 2 - th / 2;
    top = Math.max(16, Math.min(top, window.innerHeight - th - 16));
    setPos({ left, top, ready: true });
  }, [anchorRef, item.id]);

  const { title, episodeTag } = splitCalendarTitle(item.name);
  const tag = item.isAnime ? t("Anime") : item.type === "movie" ? t("Movie") : t("TV");
  const dateLabel = formatDateLong(item.releaseDate);

  return createPortal(
    <div
      ref={tipRef}
      onClick={(e) => e.stopPropagation()}
      style={{ left: pos.left, top: pos.top, opacity: pos.ready ? 1 : 0 }}
      className="pointer-events-none fixed z-[200] flex w-[320px] flex-col gap-3 rounded-2xl border border-ink/[0.12] bg-elevated/95 p-4 shadow-[0_24px_60px_-18px_rgba(0,0,0,0.75)] backdrop-blur-2xl transition-opacity duration-100"
    >
      <div className="flex items-start gap-3">
        <div className="h-[120px] w-[80px] shrink-0 overflow-hidden rounded-lg bg-surface ring-1 ring-ink/[0.1]">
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
          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.18em] text-ink-subtle">
              {tag}
            </span>
            {episodeTag && (
              <span className="rounded bg-accent/16 px-1.5 py-px font-mono text-[10px] font-semibold tabular-nums text-accent">
                {episodeTag}
              </span>
            )}
          </div>
          <p className="text-[14px] font-semibold leading-tight text-ink">{title}</p>
          <p className="text-[12px] text-ink-muted">{dateLabel}</p>
          {item.voteAverage > 0 && (
            <p className="text-[11.5px] text-ink-muted">
              <span className="text-accent">★</span> {item.voteAverage.toFixed(1)}
            </p>
          )}
        </div>
      </div>
      {item.overview && (
        <p className="line-clamp-4 text-[12px] leading-relaxed text-ink-muted">{item.overview}</p>
      )}
    </div>,
    document.body,
  );
}
