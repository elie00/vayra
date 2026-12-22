import { GitCompareArrows } from "lucide-react";
import { lumaStore, useLuma, type LumaResumeEntry, type LumaSyncConflict } from "@/lib/luma";
import { saveLocalCw } from "@/lib/local-cw";
import { saveResumeMs } from "@/lib/resume";
import { useT } from "@/lib/i18n";

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function episodeTag(entry: LumaResumeEntry): string {
  const ep = entry.ref.episode;
  return ep ? `S${ep.season} E${ep.episode} · ` : "";
}

function syncWinnerToLocalStores(chosen: LumaResumeEntry): void {
  if (chosen.ref.kind !== "catalog") return;
  const ep = chosen.ref.episode;
  saveResumeMs(
    chosen.ref.metaId,
    chosen.positionMs,
    ep?.season,
    ep?.episode,
    chosen.durationMs > 0 ? chosen.durationMs : undefined,
  );
  saveLocalCw({
    id: chosen.ref.metaId,
    type: chosen.ref.mediaType,
    name: chosen.presentation.title || chosen.ref.metaId,
    poster: chosen.presentation.artwork,
    season: ep?.season,
    episode: ep?.episode,
    positionMs: chosen.positionMs,
    durationMs: chosen.durationMs,
    t: Date.now(),
  });
}

export function SyncConflictBanner() {
  const t = useT();
  const luma = useLuma();
  const conflicts: LumaSyncConflict[] = luma.conflicts ?? [];
  if (conflicts.length === 0) return null;

  const choose = (conflict: LumaSyncConflict, side: "local" | "remote") => {
    const chosen = side === "local" ? conflict.local : conflict.remote;
    lumaStore().resolveSyncConflict(conflict.titleKey, side);
    syncWinnerToLocalStores(chosen);
  };

  return (
    <section
      role="region"
      aria-label={t("Two playback positions detected")}
      data-sync-conflicts={conflicts.length}
      className="vayra-surface flex flex-col gap-3 border-accent/35 bg-elevated/80 p-4"
    >
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/18 text-accent">
          <GitCompareArrows size={16} strokeWidth={2} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[13.5px] font-semibold text-ink">
            {t("Two playback positions detected")}
          </h2>
          <p className="text-[12px] text-ink-muted">
            {t("Where would you like to resume?")}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {conflicts.map((conflict) => {
          const title = conflict.local.presentation.title || conflict.remote.presentation.title || conflict.titleKey;
          return (
            <div
              key={conflict.titleKey}
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-edge/60 bg-canvas/55 px-3.5 py-2.5"
            >
              <span className="min-w-0 truncate text-[13.5px] font-semibold text-ink">{title}</span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => choose(conflict, "local")}
                  className="rounded-lg border border-edge/70 bg-elevated px-3 py-1.5 text-[12px] font-semibold text-ink transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  {t("This device · {pos}", {
                    pos: `${episodeTag(conflict.local)}${formatClock(conflict.local.positionMs)}`,
                  })}
                </button>
                <button
                  type="button"
                  onClick={() => choose(conflict, "remote")}
                  className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  {t("Other device · {pos}", {
                    pos: `${episodeTag(conflict.remote)}${formatClock(conflict.remote.positionMs)}`,
                  })}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
