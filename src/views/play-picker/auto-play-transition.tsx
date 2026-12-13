import { useEffect, useState } from "react";
import { HarborLoader } from "@/components/harbor-loader";
import type { Meta } from "@/lib/cinemeta";
import { consumeRecentStubEvent } from "@/lib/dead-streams";
import { useT } from "@/lib/i18n";
import { useActiveKid } from "@/lib/profiles";
import type { PipelineProgress } from "@/lib/streams/pipeline";
import { type PlayEpisode } from "@/lib/view";
import { LogoOrText } from "./logo-or-text";

export function AutoPlayTransition({
  meta,
  episode,
  resolving,
  attemptIdx,
  progress,
  onCancel,
  download = false,
}: {
  meta: Meta;
  episode?: PlayEpisode;
  resolving: boolean;
  attemptIdx?: number;
  progress?: PipelineProgress | null;
  onCancel: () => void;
  download?: boolean;
}) {
  const t = useT();
  const kid = useActiveKid();
  const backdrop = episode?.still || meta.background || meta.poster;
  const [stubNotice, setStubNotice] = useState<string | null>(null);
  useEffect(() => {
    const ev = consumeRecentStubEvent(8000);
    if (!ev) return;
    setStubNotice(t("Last source wasn't actually cached on your debrid yet. Trying another."));
    const timer = window.setTimeout(() => setStubNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [t]);
  return (
    <main className={`fixed inset-0 z-[120] overflow-hidden ${kid ? "bg-[#0c4a6e]" : "[background:var(--vayra-canvas-bg,linear-gradient(180deg,#182b3e_0%,#152636_24%,#111f2c_54%,#0e1823_78%,#0c141b_100%))]"}`}>
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 z-20 h-16" />
      {backdrop && (
        <img
          src={backdrop}
          alt=""
          aria-hidden
          className={`absolute inset-0 h-full w-full object-cover saturate-150 ${
            kid ? "opacity-20 blur-[36px]" : "opacity-40 blur-[28px]"
          }`}
        />
      )}
      <div
        className={`absolute inset-0 ${
          kid
            ? "bg-gradient-to-b from-[#3aa6c4]/85 via-[#1c789f]/88 to-[#0a3d5c]/94"
            : "bg-[linear-gradient(180deg,rgba(24,43,62,0.72)_0%,rgba(21,38,54,0.72)_24%,rgba(17,31,44,0.74)_54%,rgba(14,24,35,0.82)_78%,rgba(12,20,27,0.90)_100%)]"
        }`}
      />
      {kid && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {[8, 22, 38, 55, 70, 84, 93].map((left, i) => (
            <span
              key={i}
              className="curfew-bubble absolute bottom-0 rounded-full bg-white/25"
              style={{
                left: `${left}%`,
                width: 12 + (i % 3) * 6,
                height: 12 + (i % 3) * 6,
                animationDelay: `-${(1 + ((i * 1.7) % 6)).toFixed(1)}s`,
                animationDuration: `${6 + (i % 4)}s`,
              }}
            />
          ))}
          <div className="curfew-bob absolute bottom-[14%] left-[10%]">
            <img
              src="/kids/doodles/liloctored.png"
              alt=""
              draggable={false}
              className="h-24 w-auto opacity-85"
            />
          </div>
          <img
            src="/kids/doodles/lilpurpocto.png"
            alt=""
            draggable={false}
            className="absolute bottom-[12%] right-[12%] h-20 w-auto opacity-75"
          />
          <img
            src="/kids/doodles/lilwhitestar2.png"
            alt=""
            draggable={false}
            className="absolute right-[18%] top-[18%] h-10 w-auto opacity-90"
          />
        </div>
      )}
      <div className="relative flex h-full flex-col items-center justify-center gap-7 px-8 text-center">
        <LogoOrText
          logo={meta.logo ?? null}
          fallbackText={meta.name}
          imgClass="max-h-44 w-auto max-w-[72%] animate-loader-pulse object-contain drop-shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
          textClass="animate-loader-pulse font-display text-[64px] font-medium leading-[0.96] tracking-tight text-white drop-shadow-[0_18px_45px_rgba(0,0,0,0.7)]"
        />
        {episode && (
          <p className="text-[12.5px] font-semibold uppercase tracking-[0.32em] text-white/70">
            S{episode.imdbSeason ?? episode.season} · E
            {String(episode.imdbEpisode ?? episode.episode).padStart(2, "0")}
            {episode.name ? ` · ${episode.name}` : ""}
          </p>
        )}
        <HarborLoader
          size="md"
          caption={
            download
              ? t("Preparing download")
              : resolving
                ? attemptIdx && attemptIdx > 0
                  ? t("Trying source {n}", { n: attemptIdx + 1 })
                  : t("Opening source…")
                : progress && progress.total > 0
                  ? t("Searching streams ({done}/{total})", {
                      done: progress.responded,
                      total: progress.total,
                    })
                  : t("Connecting")
          }
        />
        {stubNotice && (
          <p className="max-w-md text-[13px] leading-relaxed text-info/80">
            {stubNotice}
          </p>
        )}
      </div>
      <button
        onClick={onCancel}
        className="absolute bottom-10 left-1/2 z-10 flex h-11 -translate-x-1/2 cursor-pointer items-center gap-2 rounded-full border border-white/12 bg-[#0e1a26]/88 px-6 text-[13.5px] font-medium text-white/85 backdrop-blur-md transition-colors hover:border-white/25 hover:bg-[#182b3e] hover:text-white focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path
            d="M3.5 3.5l7 7M10.5 3.5l-7 7"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
        {t("Cancel")}
      </button>
    </main>
  );
}
