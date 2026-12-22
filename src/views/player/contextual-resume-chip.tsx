import { useEffect, useState } from "react";
import { History, RotateCcw, X } from "lucide-react";
import type { ContextualResumeAdvice } from "@/lib/continuity/contextual-resume";
import { useT } from "@/lib/i18n";

const AUTO_DISMISS_MS = 12_000;

export function ContextualResumeChip({
  advice,
  currentUrl,
  casting,
  switcherOpen,
  onRewind,
  onRestart,
}: {
  advice: Extract<ContextualResumeAdvice, { kind: "rewind_offer" | "long_break" }>;
  currentUrl: string;
  casting: boolean;
  switcherOpen: boolean;
  onRewind: (targetSec: number) => void;
  onRestart: () => void;
}) {
  const t = useT();
  const [dismissedUrl, setDismissedUrl] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setDismissedUrl(currentUrl), AUTO_DISMISS_MS);
    return () => window.clearTimeout(id);
  }, [currentUrl]);

  if (casting || switcherOpen || dismissedUrl === currentUrl) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-contextual-resume={advice.kind}
      className="pointer-events-auto absolute bottom-28 start-1/2 z-30 flex max-w-[min(92vw,520px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-white/14 bg-[#0e1a26]/92 px-3.5 py-2.5 text-[12.5px] text-white shadow-[0_18px_50px_-15px_rgba(0,0,0,0.85)] backdrop-blur-xl"
    >
      <History size={15} className="shrink-0 text-accent" aria-hidden />
      <span className="font-medium text-white/90">
        {t("Paused {days} days ago", { days: advice.gapDays })}
      </span>
      <button
        type="button"
        onClick={() => {
          onRewind(advice.targetSec);
          setDismissedUrl(currentUrl);
        }}
        className="inline-flex items-center gap-1 rounded-lg bg-white/14 px-2.5 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-white/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        <RotateCcw size={12} strokeWidth={2.2} />
        {t("Rewind {n}s", { n: advice.rewindSec })}
      </button>
      {advice.kind === "long_break" && (
        <button
          type="button"
          onClick={() => {
            onRestart();
            setDismissedUrl(currentUrl);
          }}
          className="rounded-lg border border-white/16 px-2.5 py-1 text-[12px] font-medium text-white/85 transition-colors hover:bg-white/12 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        >
          {t("Start over")}
        </button>
      )}
      <button
        type="button"
        aria-label={t("Dismiss")}
        onClick={() => setDismissedUrl(currentUrl)}
        className="ms-auto flex h-7 w-7 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/12 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        <X size={13} strokeWidth={2.2} />
      </button>
    </div>
  );
}
