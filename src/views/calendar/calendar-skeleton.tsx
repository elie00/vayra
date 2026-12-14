import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { orderedWeekdayNames } from "./utils";

const CHIPS_PER_CELL = [
  2, 0, 1, 3, 0, 1, 0,
  2, 1, 0, 0, 2, 1, 3,
  0, 1, 0, 2, 0, 1, 2,
  0, 1, 0, 3, 1, 0, 2,
  0, 1, 0, 2, 1, 0, 1,
  0, 2, 0, 1, 3, 0, 1,
];

export function CalendarSkeleton() {
  const t = useT();
  const { settings } = useSettings();
  return (
    <div className="overflow-hidden rounded-2xl border border-ink/[0.09] bg-ink/[0.02] backdrop-blur-sm">
      <div className="grid grid-cols-7 border-b border-ink/[0.08] bg-ink/[0.03]">
        {orderedWeekdayNames(settings.weekStartsMonday).map((d) => (
          <div
            key={d}
            className="px-3 py-2.5 text-[10.5px] font-bold uppercase tracking-[0.18em] text-ink-subtle"
          >
            {t(d)}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-px bg-ink/[0.06]">
        {CHIPS_PER_CELL.map((chips, i) => (
          <div
            key={i}
            className="flex min-h-[120px] flex-col gap-1.5 bg-canvas/75 p-2.5"
          >
            <span className="h-3.5 w-5 animate-pulse rounded bg-ink/[0.08]" />
            <div className="flex flex-col gap-1.5">
              {Array.from({ length: chips }).map((_, j) => (
                <span key={j} className="h-7 w-full animate-pulse rounded-lg bg-ink/[0.055]" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
