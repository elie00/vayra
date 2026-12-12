import { useEffect, useRef } from "react";
import { Tv } from "lucide-react";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useView } from "@/lib/view";
import { useT } from "@/lib/i18n";

export function TogetherLeaveForLiveModal() {
  const t = useT();
  const { pendingLiveSrc, confirmLeavePartyForLive, cancelLeavePartyForLive } = useView();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, Boolean(pendingLiveSrc));

  useEffect(() => {
    if (!pendingLiveSrc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelLeavePartyForLive();
      if (e.key === "Enter") confirmLeavePartyForLive();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingLiveSrc, cancelLeavePartyForLive, confirmLeavePartyForLive]);

  if (!pendingLiveSrc) return null;
  const name = pendingLiveSrc.title || t("this channel");

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center px-6 animate-fade-in">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("common.close")}
        onClick={cancelLeavePartyForLive}
        className="absolute inset-0 bg-black/60"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-for-live-title"
        className="relative z-10 w-full max-w-md rounded-2xl border border-edge/70 bg-surface/95 p-6 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl animate-modal-in"
      >
        <div className="flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-elevated text-ink ring-1 ring-edge/60">
            <Tv size={20} strokeWidth={2} />
          </span>
          <div className="flex flex-col gap-1.5">
            <h2 id="leave-for-live-title" className="text-[17px] font-semibold text-ink">{t("Watch Live TV?")}</h2>
            <p className="text-[14px] leading-relaxed text-ink-muted">
              {t("Live TV can't be synced in a watch party, so playing {name} will leave your party. Everyone else can keep watching together.", { name })}
            </p>
          </div>
        </div>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={cancelLeavePartyForLive}
            className="inline-flex h-11 items-center rounded-xl border border-edge/70 px-5 text-[14px] font-semibold text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            {t("Stay in party")}
          </button>
          <button
            type="button"
            onClick={confirmLeavePartyForLive}
            className="inline-flex h-11 items-center rounded-xl bg-ink px-5 text-[14px] font-semibold text-canvas transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98]"
          >
            {t("Leave & watch live")}
          </button>
        </div>
      </div>
    </div>
  );
}
