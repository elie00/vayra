import { ArrowDownToLine } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import type { ScoredStream } from "@/lib/streams/types";
import {
  extractReleaseMeta,
  extractTrackSummary,
  pickDownloadPresets,
  type DownloadPresetKind,
} from "./stream-presentation";

function presetTitle(kind: DownloadPresetKind, t: (k: string) => string): string {
  switch (kind) {
    case "quality":
      return t("Quality");
    case "balanced":
      return t("Balanced");
    case "light":
      return t("Light");
  }
}

export function DownloadPresetsStrip({
  streams,
  onPick,
}: {
  streams: ScoredStream[];
  onPick: (s: ScoredStream) => void;
}) {
  const t = useT();
  const { settings } = useSettings();
  const presets = pickDownloadPresets(streams);
  if (presets.length < 2) return null;

  return (
    <section
      aria-label={t("Quick download presets")}
      className="flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:grid sm:grid-cols-3 sm:overflow-visible"
    >
      {presets.map(({ kind, stream }) => {
        const meta = extractReleaseMeta(stream);
        const tracks = extractTrackSummary(stream, settings.preferredLanguages);
        const highlight = kind === "quality";
        return (
          <button
            key={kind}
            type="button"
            onClick={() => onPick(stream)}
            className={`group flex min-h-[48px] min-w-[144px] shrink-0 flex-col justify-between gap-1.5 rounded-xl border px-2.5 py-2.5 text-start transition-colors sm:min-w-0 sm:shrink ${
              highlight
                ? "border-accent/60 bg-accent/10 hover:bg-accent/15"
                : "border-[var(--cinema-rule,var(--color-edge-soft))] bg-elevated/35 hover:border-edge-soft hover:bg-elevated/65"
            }`}
          >
            <div className="flex w-full items-center justify-between gap-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-muted">
                {presetTitle(kind, t)}
              </span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  meta.isCached || meta.seederHealth === "good" ? "bg-success" : "bg-amber-400"
                }`}
                aria-hidden
              />
            </div>
            <div className="flex items-baseline justify-between gap-1 tabular-nums">
              <span className="truncate text-[13px] font-bold text-ink">
                {stream.resolution}
                {meta.sizeLabel ? ` · ${meta.sizeLabel}` : ""}
              </span>
              <ArrowDownToLine
                size={12}
                strokeWidth={2.3}
                className="shrink-0 text-ink-subtle transition-colors group-hover:text-ink"
                aria-hidden
              />
            </div>
            {tracks.audioDisplay && (
              <span className="truncate text-[10.5px] text-ink-subtle">
                {tracks.audioDisplay}
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}
