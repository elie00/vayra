import { useRef } from "react";
import { SubtitleMenuBody } from "@/components/player/subtitle-menu";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useT } from "@/lib/i18n";
import type { TrackInfo } from "@/lib/player/bridge";

export type SubtitleModalState = {
  tracks: TrackInfo[];
  selectedId: string | null;
  delaySec: number;
  metaImdbId: string | null;
  metaTitle: string | null;
  metaReleaseDate: string | null;
  season: number | null;
  episode: number | null;
};

type Props = {
  state: SubtitleModalState;
  onSelect: (id: string | null) => void;
  onDelay: (sec: number) => void;
  onAddSubtitle: (url: string, lang?: string, title?: string) => void;
  onClose: () => void;
};

export function SubtitleModal({ state, onSelect, onDelay, onAddSubtitle, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const t = useT();
  useFocusTrap(dialogRef, true);
  return (
    <div className="fixed inset-0 flex items-end justify-end" style={{ background: "transparent" }}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("common.close")}
        onClick={onClose}
        className="absolute inset-0"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("Subtitles")}
        className="relative z-10 m-3 mb-[110px] me-[120px] flex max-h-[520px] w-[400px] flex-col overflow-hidden rounded-2xl border border-edge/70 bg-elevated/95 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] backdrop-blur-2xl max-sm:me-3 max-sm:mb-24 max-sm:max-h-[65vh] max-sm:w-[calc(100vw-1.5rem)]"
      >
        <SubtitleMenuBody
          tracks={state.tracks}
          selectedId={state.selectedId}
          delaySec={state.delaySec}
          onSelect={onSelect}
          onDelay={onDelay}
          onAddSubtitle={onAddSubtitle}
          metaImdbId={state.metaImdbId}
          metaTitle={state.metaTitle}
          metaReleaseDate={state.metaReleaseDate}
          season={state.season}
          episode={state.episode}
          onClose={onClose}
        />
      </div>
    </div>
  );
}
