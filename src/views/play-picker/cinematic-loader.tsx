import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import type { PipelineProgress } from "@/lib/streams/pipeline";
import { LogoOrText } from "./logo-or-text";

export function CinematicLoader({
  meta,
  progress,
}: {
  meta: Meta;
  progress?: PipelineProgress | null;
}) {
  const t = useT();
  const statusText =
    progress && progress.total > 0
      ? t("Searching streams ({done}/{total})", {
          done: progress.responded,
          total: progress.total,
        })
      : t("Searching streams");
  return (
    <div className="flex flex-col items-center gap-8 py-24">
      <LogoOrText
        logo={meta.logo ?? null}
        fallbackText={meta.name}
        imgClass="max-h-40 w-auto max-w-[70%] animate-loader-pulse object-contain drop-shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
        textClass="animate-loader-pulse font-display text-[72px] font-medium leading-[0.96] tracking-tight text-ink drop-shadow-[0_18px_45px_rgba(0,0,0,0.55)]"
      />
      <div className="flex flex-col items-center gap-3">
        <div className="h-0.5 w-20 overflow-hidden rounded-full bg-edge-soft/60" aria-hidden="true">
          <div className="h-full w-1/2 rounded-full bg-accent animate-[stremio-progress_1.4s_ease-in-out_infinite]" />
        </div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.42em] text-ink-subtle tabular-nums">
          {statusText}
        </p>
      </div>
    </div>
  );
}
