import { useRef } from "react";
import { AudioMenuBody } from "@/components/player/audio-menu";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useT } from "@/lib/i18n";
import type { TrackInfo } from "@/lib/player/bridge";

export type AudioModalState = {
  tracks: TrackInfo[];
  selectedId: string | null;
  delaySec: number;
  engine: "html5" | "mpv" | "exo";
};

type Props = {
  state: AudioModalState;
  onSelect: (id: string) => void;
  onDelay: (sec: number) => void;
  onClose: () => void;
};

export function AudioModal({ state, onSelect, onDelay, onClose }: Props) {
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
        aria-label={t("Audio tracks")}
        className="relative z-10 m-3 mb-[110px] me-[160px] flex max-h-[480px] w-[340px] flex-col overflow-hidden rounded-2xl border border-edge/70 bg-elevated/95 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] backdrop-blur-2xl max-sm:me-3 max-sm:mb-24 max-sm:max-h-[65vh] max-sm:w-[calc(100vw-1.5rem)]"
      >
        <AudioMenuBody
          tracks={state.tracks}
          selectedId={state.selectedId}
          delaySec={state.delaySec}
          engine={state.engine}
          onSelect={onSelect}
          onDelay={onDelay}
          onClose={onClose}
        />
      </div>
    </div>
  );
}
