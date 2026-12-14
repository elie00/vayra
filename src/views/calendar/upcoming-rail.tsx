import { Poster, usePosterChain } from "@/components/poster";
import type { CalendarItem } from "@/lib/calendar";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { formatRelativeReleaseDate, splitCalendarTitle } from "./utils";

export function UpcomingRail({
  items,
  todayISO,
  onOpen,
}: {
  items: CalendarItem[];
  todayISO: string;
  onOpen: (item: CalendarItem) => void;
}) {
  const t = useT();
  if (items.length === 0) return null;
  return (
    <section aria-label={t("Upcoming releases")} className="flex flex-col gap-3">
      <span className="vayra-kicker">{t("Upcoming releases")}</span>
      <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((item) => (
          <UpcomingCard
            key={`${item.id}:${item.releaseDate}`}
            item={item}
            todayISO={todayISO}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  );
}

function UpcomingCard({
  item,
  todayISO,
  onOpen,
}: {
  item: CalendarItem;
  todayISO: string;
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
  const isToday = item.releaseDate === todayISO;
  const relDate = formatRelativeReleaseDate(item.releaseDate, todayISO, t);
  const kindLabel = item.isAnime ? t("Anime") : item.type === "movie" ? t("Movie") : t("TV");

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className="group flex w-[236px] shrink-0 items-center gap-3 rounded-2xl border border-ink/[0.08] bg-ink/[0.04] p-2.5 text-start transition-colors hover:border-ink/[0.18] hover:bg-ink/[0.085] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <div className="h-[68px] w-[46px] shrink-0 overflow-hidden rounded-lg bg-ink/[0.06] ring-1 ring-ink/[0.1]">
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
          <span
            className={`truncate rounded-full px-2 py-0.5 text-[10px] leading-none ${
              isToday
                ? "bg-ink font-bold text-canvas"
                : "bg-ink/[0.08] font-semibold text-ink-muted"
            }`}
          >
            {relDate}
          </span>
          {episodeTag && (
            <span className="shrink-0 rounded bg-accent/16 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold leading-none tabular-nums text-accent">
              {episodeTag}
            </span>
          )}
        </div>
        <p className="truncate text-[13px] font-semibold leading-tight text-ink">{title}</p>
        <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <span className="truncate">{kindLabel}</span>
          {item.voteAverage > 0 && (
            <span className="shrink-0 tabular-nums">
              <span className="text-accent">★</span> {item.voteAverage.toFixed(1)}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
