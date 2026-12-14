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
    <div className="overflow-hidden rounded-2xl border border-ink/[0.09] bg-ink/[0.02] shadow-[0_24px_60px_-32px_rgba(0,0,0,0.65)] backdrop-blur-sm">
      <div className="grid grid-cols-7 border-b border-ink/[0.08] bg-ink/[0.03]">
        {weekdays.map((d) => (
          <div
            key={d}
            className="px-3 py-2.5 text-[10.5px] font-bold uppercase tracking-[0.18em] text-ink-subtle"
          >
            {t(d)}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-px bg-ink/[0.06]">
        {cells.map((cell) => {
          const events = grouped.get(cell.iso) ?? [];
          const isToday = cell.iso === todayISO;
          return (
            <div
              key={cell.iso}
              className={`flex min-h-[120px] flex-col gap-1.5 p-2.5 transition-colors ${
                cell.inMonth
                  ? isToday
                    ? "bg-accent/[0.08] shadow-[inset_0_2px_0_0_var(--color-ink)]"
                    : "bg-canvas/[0.78] hover:bg-surface/65"
                  : "bg-canvas/45 opacity-45"
              }`}
            >
              <div className="flex items-center justify-between">
                {isToday ? (
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-ink px-1.5 text-[11.5px] font-bold tabular-nums text-canvas">
                    {cell.date.getDate()}
                  </span>
                ) : (
                  <span
                    className={`text-[12.5px] font-semibold tabular-nums ${
                      cell.inMonth ? "text-ink-muted" : "text-ink-subtle"
                    }`}
                  >
                    {cell.date.getDate()}
                  </span>
                )}
                {events.length > 0 && (
                  <span className="rounded-full bg-ink/[0.07] px-1.5 py-px text-[10px] font-semibold tabular-nums text-ink-subtle">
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
                    className="self-start rounded-md px-1.5 py-0.5 text-start text-[11px] font-medium text-accent transition-colors hover:bg-accent/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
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
