import { SlidersHorizontal } from "lucide-react";
import { useMemo } from "react";
import { useT } from "@/lib/i18n";
import type { ScoredStream } from "@/lib/streams/types";
import { anyStreamCached } from "./picker-utils";
import { extractTrackSummary } from "./stream-presentation";

export type QuickFilterKey = "all" | "4k" | "1080p" | "fr" | "instant";

export function matchesQuickFilter(stream: ScoredStream, key: QuickFilterKey): boolean {
  switch (key) {
    case "all":
      return true;
    case "4k":
      return stream.resolution === "4K";
    case "1080p":
      return stream.resolution === "1080p";
    case "fr":
      return extractTrackSummary(stream).hasFrench;
    case "instant":
      return anyStreamCached(stream);
  }
}

export function QuickFilterBar({
  streams,
  quickFilter,
  onQuickFilter,
  advancedOpen,
  onToggleAdvanced,
  advancedActiveCount = 0,
}: {
  streams: ScoredStream[];
  quickFilter: QuickFilterKey;
  onQuickFilter: (key: QuickFilterKey) => void;
  advancedOpen?: boolean;
  onToggleAdvanced?: () => void;
  advancedActiveCount?: number;
}) {
  const t = useT();
  const counts = useMemo(() => {
    let c4k = 0;
    let c1080 = 0;
    let cFr = 0;
    let cInst = 0;
    for (const s of streams) {
      if (s.resolution === "4K") c4k += 1;
      else if (s.resolution === "1080p") c1080 += 1;
      if (extractTrackSummary(s).hasFrench) cFr += 1;
      if (anyStreamCached(s)) cInst += 1;
    }
    return { c4k, c1080, cFr, cInst };
  }, [streams]);

  const allPills: Array<{ key: QuickFilterKey; label: string; count: number }> = [
    { key: "all", label: t("All"), count: streams.length },
    { key: "4k", label: "4K", count: counts.c4k },
    { key: "1080p", label: "1080p", count: counts.c1080 },
    { key: "fr", label: "FR", count: counts.cFr },
    { key: "instant", label: t("Instant"), count: counts.cInst },
  ];
  const pills = allPills.filter((p) => p.key === "all" || p.count > 0 || quickFilter === p.key);

  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {pills.map((p) => {
          const active = quickFilter === p.key;
          return (
            <button
              key={p.key}
              type="button"
              aria-pressed={active}
              onClick={() => onQuickFilter(active && p.key !== "all" ? "all" : p.key)}
              className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
                active
                  ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                  : "bg-elevated/60 text-ink-muted ring-1 ring-[var(--cinema-rule,var(--color-edge-soft))] hover:bg-elevated hover:text-ink"
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      {onToggleAdvanced && (
        <button
          type="button"
          onClick={onToggleAdvanced}
          aria-expanded={advancedOpen}
          aria-label={t("Filters & addons")}
          title={t("Filters & addons")}
          className={`relative flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
            advancedOpen || advancedActiveCount > 0
              ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
              : "bg-elevated/55 text-ink-muted ring-1 ring-[var(--cinema-rule,var(--color-edge-soft))] hover:bg-elevated hover:text-ink"
          }`}
        >
          <SlidersHorizontal size={12} strokeWidth={2.2} className={advancedOpen || advancedActiveCount > 0 ? "text-accent" : undefined} aria-hidden />
          {advancedActiveCount > 0 && (
            <span className="rounded-full bg-accent px-1.5 text-[10px] font-bold leading-tight text-canvas tabular-nums">
              {advancedActiveCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
}
