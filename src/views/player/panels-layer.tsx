import { lumaStore } from "@/lib/luma";
import { readResumeEntry } from "@/lib/resume";
import { Suspense, lazy } from "react";
import { ResumePrompt } from "@/components/player/resume-prompt";
import type { Meta } from "@/lib/cinemeta";
import type { PanelCorner } from "@/lib/player-chrome";
import type { PlayEpisode } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { HeaderWarning, NoAudioWarning } from "./header-warning";

const EpisodePanel = lazy(() => import("@/components/player/episode-panel").then((m) => ({ default: m.EpisodePanel })));

export function PanelsLayer({
  isSeriesPlayback,
  meta,
  currentEpisode,
  episodePanelOpen,
  onOpenEpisodePanel,
  onCloseEpisodePanel,
  upNextButtonVisible,
  episodesCorner,
  episodesHidden,
  roomGuest,
  onHostAdvance,
  watchedFor,
  nextEp,
  onRestart,
  pendingResumeSec,
  durationSec,
  resumeTitle,
  onResume,
  onRecap,
  onStartOver,
  showHeaderWarning,
  showNoAudioWarning,
  onUseMpv,
  onDismissNoAudio,
  onPickAnother,
}: {
  isSeriesPlayback: boolean;
  meta: Meta;
  currentEpisode: PlayEpisode | undefined;
  episodePanelOpen: boolean;
  onOpenEpisodePanel: () => void;
  onCloseEpisodePanel: () => void;
  upNextButtonVisible: boolean;
  episodesCorner: PanelCorner;
  episodesHidden: boolean;
  roomGuest: boolean;
  onHostAdvance: (ep: PlayEpisode) => void;
  watchedFor: (ep: PlayEpisode) => boolean;
  nextEp: PlayEpisode | null;
  onRestart: () => void;
  pendingResumeSec: number | null;
  durationSec: number;
  resumeTitle: string;
  onResume: () => void;
  onRecap: (seconds: number) => void;
  onStartOver: () => void;
  showHeaderWarning: boolean;
  showNoAudioWarning: boolean;
  onUseMpv: () => void;
  onDismissNoAudio: () => void;
  onPickAnother: () => void;
}) {
  const t = useT();
  return (
    <>
      {upNextButtonVisible && (
        <button
          onClick={onOpenEpisodePanel}
          aria-label={t("Up next")}
          className={`group absolute top-1/2 z-20 flex h-32 -translate-y-1/2 flex-col items-center justify-center gap-2.5 bg-[#0e1a26]/88 text-white shadow-[0_10px_32px_-10px_rgba(0,0,0,0.7)] backdrop-blur-xl transition-[padding,background-color,border-color] duration-200 hover:bg-[#182b3e] ${
            episodesCorner === "top-left" || episodesCorner === "bottom-left"
              ? "left-0 rounded-r-2xl border-y border-r border-white/12 pl-2 pr-2.5 hover:pr-3"
              : "right-0 rounded-l-2xl border-y border-l border-white/12 pl-2.5 pr-2 hover:pl-3"
          }`}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M3 6h13M3 12h13M3 18h9M18 8l4 4-4 4"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className="text-[11px] font-semibold uppercase tracking-[0.28em]"
            style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
          >
            {t("Up Next")}
          </span>
        </button>
      )}

      {isSeriesPlayback && (
        <Suspense fallback={null}>
          <EpisodePanel
            open={episodePanelOpen && !episodesHidden}
            onClose={onCloseEpisodePanel}
            meta={meta}
            currentEpisode={currentEpisode}
            corner={episodesCorner}
            roomGuest={roomGuest}
            onHostAdvance={onHostAdvance}
            watchedFor={watchedFor}
            nextEp={nextEp}
            onRestart={onRestart}
          />
        </Suspense>
      )}

      {pendingResumeSec != null && (
        <ResumePrompt
          resumeSec={pendingResumeSec}
          totalSec={durationSec}
          title={currentEpisode ? `${resumeTitle} · S${currentEpisode.season} E${currentEpisode.episode}` : resumeTitle}
          savedAt={
            readResumeEntry(meta.id, currentEpisode?.season, currentEpisode?.episode)?.t ??
            lumaStore()
              .getSnapshot?.()
              ?.document.resumes.find(
                (entry) =>
                  ((entry.ref.kind === "catalog" && entry.ref.metaId === meta.id) ||
                    (entry.ref.kind === "local-library" &&
                      meta.id === `local:${entry.ref.entryId}`)) &&
                  (currentEpisode
                    ? entry.ref.episode?.season === currentEpisode.season &&
                      entry.ref.episode?.episode === currentEpisode.episode
                    : !entry.ref.episode),
              )?.updatedAt
          }
          onRecap={onRecap}
          onResume={onResume}
          onStartOver={onStartOver}
        />
      )}

      {showHeaderWarning && <HeaderWarning onPickAnother={onPickAnother} />}
      {showNoAudioWarning && (
        <NoAudioWarning onUseMpv={onUseMpv} onDismiss={onDismissNoAudio} />
      )}
    </>
  );
}
