import { useEffect, useRef } from "react";
import { BookOpen, Play, RotateCcw, ShieldCheck, Users, X } from "lucide-react";
import type { SpoilerFreeRecap } from "@/lib/continuity/narrative-recap";
import { useT } from "@/lib/i18n";
import { useFocusTrap } from "@/lib/use-focus-trap";

export function NarrativeRecapModal({
  recap,
  loading = false,
  onClose,
  onResume,
}: {
  recap: SpoilerFreeRecap | null;
  loading?: boolean;
  onClose: () => void;
  onResume?: (rewindSec?: number) => void;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("Recap so far")}
      className="fixed inset-0 z-[220] flex items-center justify-center p-4"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-md"
      />
      <div className="modal-panel relative z-10 flex max-h-[85vh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-edge/70 bg-elevated shadow-[0_32px_90px_-24px_rgba(0,0,0,0.88)]">
        <div className="flex items-start justify-between gap-3 border-b border-edge/60 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">
              <ShieldCheck size={13} strokeWidth={2.2} aria-hidden />
              <span>{t("Spoiler-free recap")}</span>
            </div>
            <h2 className="mt-1 truncate text-[18px] font-semibold text-ink">
              {recap?.seriesName || t("Recap so far")}
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-muted">
              {t("Limited strictly to episodes you have already watched.")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <X size={17} strokeWidth={2.2} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <p className="py-6 text-center text-[13.5px] text-ink-muted">{t("Loading…")}</p>
          ) : !recap || recap.episodes.length === 0 ? (
            <p className="py-6 text-center text-[13.5px] text-ink-muted">
              {t("No watched episodes to recap yet.")}
            </p>
          ) : (
            <div className="flex flex-col gap-5">
              <section className="flex flex-col gap-2.5">
                <h3 className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                  <BookOpen size={12} strokeWidth={2.2} aria-hidden />
                  {t("Last watched episodes")}
                </h3>
                {recap.episodes.map((ep) => (
                  <article
                    key={ep.code}
                    data-recap-episode={ep.code}
                    className="rounded-xl border border-edge/60 bg-canvas/55 p-3.5"
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="rounded bg-accent/18 px-1.5 py-0.5 text-[11px] font-semibold text-accent">
                        {ep.code}
                      </span>
                      <span className="truncate text-[14px] font-semibold text-ink">{ep.name}</span>
                    </div>
                    {ep.overview && (
                      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">
                        {ep.overview}
                      </p>
                    )}
                  </article>
                ))}
              </section>

              {recap.characters.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h3 className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                    <Users size={12} strokeWidth={2.2} aria-hidden />
                    {t("Key characters")}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {recap.characters.map((c) => (
                      <span
                        key={c.name}
                        className="rounded-xl border border-edge/60 bg-canvas/55 px-3 py-1.5 text-[12px] text-ink"
                      >
                        <span className="font-semibold">{c.character || c.name}</span>
                        {c.character && c.name && (
                          <span className="ms-1.5 text-ink-subtle">({c.name})</span>
                        )}
                      </span>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        {onResume && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-edge/60 px-5 py-3.5">
            {recap?.resumeHint && (
              <button
                type="button"
                onClick={() => {
                  onResume(45);
                  onClose();
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-edge/70 bg-surface px-4 text-[13px] font-semibold text-ink transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <RotateCcw size={13} strokeWidth={2.2} />
                {t("Rewind {n}s", { n: 45 })}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onResume();
                onClose();
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-ink px-4.5 text-[13px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <Play size={13} className="fill-current" strokeWidth={0} />
              {t("Resume")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
