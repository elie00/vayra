import { useEffect, useRef } from "react";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useT } from "@/lib/i18n";

export type CastErrorInfo = {
  title: string;
  message: string;
  steps?: string[];
  deviceName?: string;
};

export function CastErrorModal({
  error,
  onDismiss,
}: {
  error: CastErrorInfo | null;
  onDismiss: () => void;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, Boolean(error));
  useEffect(() => {
    if (!error) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [error, onDismiss]);

  if (!error) return null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex animate-[harbor-cast-err-in_180ms_ease-out] items-center justify-center bg-[#0c141b]/88 backdrop-blur-md">
      <button
        type="button"
        aria-label={t("Close")}
        tabIndex={-1}
        onClick={onDismiss}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cast-error-title"
        className="relative z-10 mx-6 w-full max-w-[440px] rounded-[20px] border border-white/12 bg-[#0e1a26]/94 p-7 text-white shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      >
        <div className="mb-5 flex items-start gap-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-rose-400/15 text-rose-200">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </span>
          <div className="flex-1">
            <h2
              id="cast-error-title"
              className="text-[20px] font-semibold leading-tight text-white"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {t(error.title)}
            </h2>
            {error.deviceName && (
              <p className="mt-1 text-[12px] font-medium uppercase tracking-[0.12em] text-white/55">
                {error.deviceName}
              </p>
            )}
          </div>
        </div>
        <p className="text-[14px] leading-relaxed text-white/70">{t(error.message)}</p>
        {error.steps && error.steps.length > 0 && (
          <ol className="mt-5 space-y-2.5">
            {error.steps.map((step, i) => (
              <li key={i} className="flex gap-3 text-[13.5px] leading-relaxed text-white">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 text-[11.5px] font-semibold text-white">
                  {i + 1}
                </span>
                <span className="flex-1 pt-0.5">{t(step)}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-7 flex justify-end">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-[#0c141b] transition-opacity hover:opacity-90"
          >
            {t("Got it")}
          </button>
        </div>
      </div>
      <style>{`
        @keyframes harbor-cast-err-in {
          from { opacity: 0; transform: translateY(8px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
    </div>
  );
}
