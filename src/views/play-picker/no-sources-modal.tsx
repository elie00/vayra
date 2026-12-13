import { useRef } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useView } from "@/lib/view";

export function NoSourcesConfiguredModal({ meta }: { meta: Meta }) {
  const t = useT();
  const { goBack, setView, openSettings } = useView();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  const title = meta.name ?? t("this title");
  return (
    <main className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-[linear-gradient(180deg,rgba(24,43,62,0.92)_0%,rgba(21,38,54,0.93)_24%,rgba(17,31,44,0.94)_54%,rgba(14,24,35,0.96)_78%,rgba(12,20,27,0.97)_100%)] px-6 backdrop-blur-xl">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="no-sources-title"
        className="w-full max-w-md rounded-2xl bg-surface/96 p-8 ring-1 ring-[var(--cinema-rule,var(--color-edge-soft))] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.65)] backdrop-blur-2xl"
      >
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-ink-subtle">
          VAYRA
        </p>
        <h2 id="no-sources-title" className="mt-3 text-[24px] font-semibold leading-tight text-ink">
          {t("No streaming sources yet")}
        </h2>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-muted">
          {t("VAYRA needs at least one streaming source before it can play {title}. Pick one of the options below to get set up.", { title })}
        </p>
        <ul className="mt-3 space-y-1.5 text-[13.5px] leading-relaxed text-ink-muted">
          <li>{t("· Install a stream addon (Torrentio, Comet, MediaFusion).")}</li>
          <li>{t("· Add a debrid key (TorBox, Real-Debrid, AllDebrid, Premiumize, Debrid-Link).")}</li>
        </ul>
        <div className="mt-7 flex flex-col gap-2.5">
          <button
            onClick={() => setView("addons")}
            className="flex h-11 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
          >
            {t("Browse addons")}
          </button>
          <button
            onClick={() => openSettings("streaming")}
            className="flex h-11 items-center justify-center rounded-full bg-elevated text-[13.5px] font-medium text-ink ring-1 ring-edge-soft transition-colors hover:bg-raised"
          >
            {t("Open settings")}
          </button>
          <button
            onClick={goBack}
            className="mt-1 text-[12.5px] text-ink-subtle transition-colors hover:text-ink-muted"
          >
            {t("Back")}
          </button>
        </div>
      </div>
    </main>
  );
}
