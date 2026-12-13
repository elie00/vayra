import { useRef } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { useFocusTrap } from "@/lib/use-focus-trap";

export function DebridDownModal({
  meta,
  onTryAgain,
  onBack,
}: {
  meta: Meta;
  onTryAgain: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  const backdrop = meta.background || meta.poster;
  return (
    <main className="fixed inset-0 z-[120] overflow-hidden [background:var(--vayra-canvas-bg,linear-gradient(180deg,#182b3e_0%,#152636_24%,#111f2c_54%,#0e1823_78%,#0c141b_100%))]">
      {backdrop && (
        <img
          src={backdrop}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full object-cover opacity-30 blur-[28px] saturate-150"
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(24,43,62,0.72)_0%,rgba(21,38,54,0.72)_24%,rgba(17,31,44,0.74)_54%,rgba(14,24,35,0.82)_78%,rgba(12,20,27,0.90)_100%)]" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="debrid-down-title"
        className="relative flex h-full flex-col items-center justify-center gap-7 px-8 text-center"
      >
        <span className="rounded-full bg-danger/20 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.24em] text-danger ring-1 ring-danger/40">
          {t("Debrid is down")}
        </span>
        <h1 id="debrid-down-title" className="max-w-2xl font-display text-[44px] font-medium leading-[1.05] text-white">
          {t("Your debrid service can't process this right now.")}
        </h1>
        <p className="max-w-xl text-[14.5px] leading-relaxed text-white/75">
          {t(
            "Stremio hits the same wall when this happens. Real-Debrid, TorBox, AllDebrid and Premiumize all have brief outages where they stop returning links. Wait a few minutes and try again, or check the service's status page.",
          )}
        </p>
        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onTryAgain}
            className="flex h-12 items-center gap-2 rounded-full bg-white px-6 text-[14px] font-semibold text-[#0c141b] transition-colors hover:bg-white/92 focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            {t("Try again")}
          </button>
          <button
            type="button"
            onClick={onBack}
            className="flex h-12 items-center gap-2 rounded-full border border-white/12 bg-white/[0.09] px-6 text-[14px] font-medium text-white/85 backdrop-blur-md transition-colors hover:border-white/25 hover:bg-white/[0.16] hover:text-white"
          >
            {t("Back")}
          </button>
        </div>
      </div>
    </main>
  );
}
