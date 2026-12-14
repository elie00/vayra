import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Star } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyCalendarFilter,
  groupByDate,
  todayLocalISO,
  type CalendarFilter,
  type CalendarItem,
} from "@/lib/calendar";
import { CalendarSkeleton } from "./calendar/calendar-skeleton";
import { CustomCalendarBar } from "./calendar/custom-bar";
import { useCalendarData } from "./calendar/use-calendar-data";
import { useAuth } from "@/lib/auth";
import { library, type LibraryItem } from "@/lib/stremio";
import { useSettings } from "@/lib/settings";
import { useTrakt } from "@/lib/trakt/provider";
import { useSimkl } from "@/lib/simkl/provider";
import { useScrollMemory, useView } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { hasNativeDesktopUx } from "@/lib/platform";
import { DayModal } from "./calendar/day-modal";
import { EmptyState, ErrorState, NoKeyState, NotSignedInState } from "./calendar/empty-states";
import { MonthGrid } from "./calendar/month-grid";
import { SourceSwitcher } from "./calendar/source-switcher";
import {
  buildLibraryNameSet,
  buildMonthCells,
  calendarEpisodeHint,
  calendarToMeta,
  FILTERS,
  MONTH_NAMES,
  normalizeName,
} from "./calendar/utils";

export function CalendarView() {
  const t = useT();
  const { settings, update } = useSettings();
  const { authKey } = useAuth();
  const { openSettings, openMeta } = useView();
  const today = useMemo(() => new Date(), []);
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [filter, setFilter] = useState<CalendarFilter>("all");
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollMemory("calendar", scrollRef);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [dayModal, setDayModal] = useState<string | null>(null);

  const source = settings.calendarSource;
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: simklConnected } = useSimkl();

  const { items, loading, error } = useCalendarData({
    source,
    authKey,
    traktConnected,
    simklConnected,
    settings,
    year,
    month,
  });

  useEffect(() => {
    if (!authKey || source !== "all") {
      setLibraryItems([]);
      return;
    }
    let cancelled = false;
    library(authKey)
      .then((rows) => {
        if (!cancelled) setLibraryItems(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authKey, source]);

  const libraryNames = useMemo(() => buildLibraryNameSet(libraryItems), [libraryItems]);

  const filtered = useMemo(() => {
    if (source !== "all" && source !== "simkl-anticipated") return items;
    let out = applyCalendarFilter(items, filter);
    if (source === "all" && watchlistOnly) {
      out = out.filter((i) => {
        const t = i.type === "tv" ? "tv" : "movie";
        return libraryNames.has(`${normalizeName(i.name)}::${t}`);
      });
    }
    return out;
  }, [source, items, filter, watchlistOnly, libraryNames]);

  const grouped = useMemo(() => groupByDate(filtered), [filtered]);
  const cells = useMemo(
    () => buildMonthCells(year, month, settings.weekStartsMonday),
    [year, month, settings.weekStartsMonday],
  );

  const openItem = useCallback(
    (item: CalendarItem) => {
      openMeta(calendarToMeta(item), { episodeHint: calendarEpisodeHint(item) ?? undefined });
    },
    [openMeta],
  );

  const goPrev = () => {
    if (month === 0) {
      setMonth(11);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  };
  const goNext = () => {
    if (month === 11) {
      setMonth(0);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  };
  const goToday = () => {
    setYear(today.getFullYear());
    setMonth(today.getMonth());
  };

  const todayISO = todayLocalISO();
  const dayModalItems = dayModal ? grouped.get(dayModal) ?? [] : [];

  const showAllControls = source === "all";
  const showPremiereFilters = source === "simkl-anticipated";

  let body: React.ReactNode;
  if (source === "library" && !authKey) {
    body = <NotSignedInState onSignIn={() => openSettings("account")} />;
  } else if (source === "all" && !settings.tmdbKey) {
    body = <NoKeyState onSetup={() => openSettings("library")} />;
  } else if (error) {
    body = <ErrorState message={error} />;
  } else if (loading && filtered.length === 0) {
    body = <CalendarSkeleton />;
  } else if (filtered.length === 0) {
    body = <EmptyState source={source} filter={filter} watchlistOnly={watchlistOnly} />;
  } else {
    body = (
      <MonthGrid
        cells={cells}
        grouped={grouped}
        todayISO={todayISO}
        weekStartsMonday={settings.weekStartsMonday}
        onOpenItem={openItem}
        onOpenDay={(iso) => setDayModal(iso)}
      />
    );
  }

  return (
    <main className="flex h-full flex-col overflow-hidden">
      <header
        className={`shrink-0 border-b border-edge-soft/65 px-8 pb-5 sm:px-12 max-sm:px-4 max-sm:pb-3 max-sm:pt-[calc(4.5rem+var(--harbor-status-bar,1.75rem))] ${
          hasNativeDesktopUx() ? "pt-16 lg:pt-20" : "pt-24"
        }`}
      >
        <div className="flex items-end justify-between gap-6 max-sm:flex-col max-sm:items-stretch max-sm:gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="vayra-kicker">
              {t("Releases")}
            </span>
            <h1 className="mac-page-title max-sm:type-title-1">
              {t("Calendar")}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2 max-sm:w-full">
            <button
              type="button"
              onClick={goPrev}
              className="vayra-chrome-pill h-9 w-9"
              aria-label={t("Previous month")}
            >
              <ChevronLeft size={15} strokeWidth={2.2} className="dir-icon" />
            </button>
            <button
              type="button"
              onClick={goToday}
              className="vayra-chrome-pill h-9 px-3.5 text-[12.5px] font-semibold"
            >
              {t("Today")}
            </button>
            <div className="flex h-9 min-w-[148px] items-center justify-center gap-2 rounded-full border border-edge/70 bg-surface/90 px-4 text-[13.5px] font-semibold text-ink max-sm:min-w-0 max-sm:flex-1 max-sm:px-3">
              <CalendarIcon size={13} strokeWidth={2} className="text-accent" />
              {t(MONTH_NAMES[month])} {year}
            </div>
            <button
              type="button"
              onClick={goNext}
              className="vayra-chrome-pill h-9 w-9"
              aria-label={t("Next month")}
            >
              <ChevronRight size={15} strokeWidth={2.2} className="dir-icon" />
            </button>
          </div>
        </div>
        <nav className="mt-5 flex flex-wrap items-center gap-2.5 max-sm:-mx-4 max-sm:mt-3 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-4 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden max-sm:[&_button]:whitespace-nowrap max-sm:[&>*]:shrink-0">
          <SourceSwitcher
            value={source}
            onChange={(s) => update({ calendarSource: s })}
            traktConnected={traktConnected}
            simklConnected={simklConnected}
          />
          <button
            type="button"
            aria-pressed={settings.weekStartsMonday}
            onClick={() => update({ weekStartsMonday: !settings.weekStartsMonday })}
            className={`h-8.5 rounded-xl px-3.5 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
              settings.weekStartsMonday
                ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                : "border border-edge/70 bg-surface/85 font-medium text-ink-muted hover:border-edge hover:bg-elevated hover:text-ink"
            }`}
          >
            {t("Start week on Monday")}
          </button>
          {source === "custom" && (
            <CustomCalendarBar
              tmdbKey={settings.tmdbKey}
              traktConnected={traktConnected}
              value={settings.customCalendar}
              onChange={(next) => update({ customCalendar: next })}
            />
          )}
          {showAllControls && (
            <>
              <span className="mx-0.5 h-5 w-px bg-edge-soft/75" />
              <div className="vayra-pill-track flex-wrap max-sm:flex-nowrap">
                {FILTERS.map((f) => {
                  const active = filter === f.id;
                  const count =
                    f.id === "all"
                      ? filtered.length
                      : applyCalendarFilter(items, f.id).length;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(f.id)}
                      className={`flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                        active
                          ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                          : "font-medium text-ink-muted hover:bg-elevated hover:text-ink"
                      }`}
                    >
                      {t(f.label)}
                      <span
                        className={`text-[11px] tabular-nums ${
                          active ? "text-accent" : "text-ink-subtle"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={watchlistOnly}
                  onClick={() => authKey && setWatchlistOnly((v) => !v)}
                  disabled={!authKey}
                  title={!authKey ? t("Sign in to filter by your library") : undefined}
                  className={`flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-50 ${
                    watchlistOnly
                      ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                      : "font-medium text-ink-muted hover:bg-elevated hover:text-ink"
                  }`}
                >
                  <Star
                    size={11}
                    strokeWidth={2.4}
                    className={watchlistOnly ? "fill-accent text-accent" : ""}
                  />
                  {t("Watchlist only")}
                </button>
              </div>
            </>
          )}
          {showPremiereFilters && (
            <>
              <span className="mx-0.5 h-5 w-px bg-edge-soft/75" />
              <div className="vayra-pill-track flex-wrap max-sm:flex-nowrap">
                {FILTERS.map((f) => {
                  const active = filter === f.id;
                  const count =
                    f.id === "all" ? items.length : applyCalendarFilter(items, f.id).length;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(f.id)}
                      className={`flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                        active
                          ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                          : "font-medium text-ink-muted hover:bg-elevated hover:text-ink"
                      }`}
                    >
                      {t(f.label)}
                      <span
                        className={`text-[11px] tabular-nums ${
                          active ? "text-accent" : "text-ink-subtle"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </nav>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-8 py-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-12 max-sm:px-4 max-sm:py-4">{body}</div>

      {dayModal && dayModalItems.length > 0 && (
        <DayModal
          dateISO={dayModal}
          items={dayModalItems}
          onClose={() => setDayModal(null)}
          onOpenItem={(it) => {
            setDayModal(null);
            openItem(it);
          }}
        />
      )}

    </main>
  );
}
