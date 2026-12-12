import type { CalendarItem } from "@/lib/calendar";
import { useT } from "@/lib/i18n";
import { CalendarChip } from "./calendar-chip";
import type { Cell } from "./types";
import { orderedWeekdayNames } from "./utils";

export function MonthGrid({
  cells,
  grouped,
  todayISO,
  weekStartsMonday,
  onOpenItem,
  onOpenDay,
}: {
  cells: Cell[];
  grouped: Map<string, CalendarItem[]>;
  todayISO: string;
  weekStartsMonday: boolean;
  onOpenItem: (item: CalendarItem) => void;
  onOpenDay: (iso: string) => void;
}) {
  const t = useT();
  const weekdays = orderedWeekdayNames(weekStartsMonday);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-7 gap-2">
        {weekdays.map((d) => (
          <div
            key={d}
            className="px-2 text-[11px] font-bold uppercase tracking-[0.16em] text-ink-subtle"
          >
            {t(d)}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-2">
        {cells.map((cell) => {
          const events = grouped.get(cell.iso) ?? [];
          const isToday = cell.iso === todayISO;
          return (
            <div
              key={cell.iso}
              className={`flex min-h-[112px] flex-col gap-1.5 rounded-xl border p-2 transition-colors ${
                cell.inMonth
                  ? isToday
                    ? "border-accent/60 bg-accent/10"
                    : "border-edge/60 bg-surface/75"
                  : "border-edge-soft/40 bg-surface/30 opacity-55"
              }`}
            >
              <div className="flex items-baseline justify-between">
                <span
                  className={`text-[12.5px] font-semibold tabular-nums ${
                    isToday ? "font-bold text-accent" : cell.inMonth ? "text-ink-muted" : "text-ink-subtle"
                  }`}
                >
                  {cell.date.getDate()}
                </span>
                {events.length > 0 && (
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                    {events.length}
                  </span>
                )}
              </div>
              <div className="flex min-h-0 flex-col gap-1.5">
                {events.slice(0, 3).map((item) => (
                  <CalendarChip key={item.id} item={item} onOpen={onOpenItem} />
                ))}
                {events.length > 3 && (
                  <button
                    type="button"
                    onClick={() => onOpenDay(cell.iso)}
                    className="self-start rounded px-1 text-start text-[11px] font-medium text-accent transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    {t("+{n} more", { n: events.length - 3 })}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
