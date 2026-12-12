import type { CastDeviceInfo } from "@/lib/cast";
import { useT } from "@/lib/i18n";
import { CastSubStyleMenu } from "./cast-sub-style-menu";

export function CastSessionBar({
  device,
  playing,
  positionSec,
  durationSec,
  onTogglePlay,
  onStop,
  onSeek,
  transcoding,
  subtitles,
}: {
  device: CastDeviceInfo;
  playing: boolean;
  positionSec: number;
  durationSec: number;
  onTogglePlay: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
  onSeek: (sec: number) => void | Promise<void>;
  transcoding?: boolean;
  /** Set while subtitles are burned into the cast. */
  subtitles?: { applying: boolean; pending: boolean };
}) {
  const t = useT();
  return (
    <div className="pointer-events-auto absolute left-1/2 top-6 z-30 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/12 bg-[#0e1a26]/90 px-4 py-2.5 text-white shadow-[0_18px_40px_-14px_rgba(0,0,0,0.75)] backdrop-blur-xl">
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 text-white">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
          <path d="M2 12a8 8 0 0 1 8 8" />
          <path d="M2 16a4 4 0 0 1 4 4" />
          <line x1="2" y1="20" x2="2" y2="20" />
        </svg>
      </span>
      <div className="flex flex-col">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-white/55">
          {t("Casting to")}
        </span>
        <span className="text-[12.5px] font-semibold text-white">{device.name}</span>
      </div>
      {transcoding && (
        <span className="rounded-full bg-white/14 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-white ring-1 ring-white/30">
          {t("Transcoding")}
        </span>
      )}
      <div className="ms-2 flex items-center gap-1.5">
        <button
          onClick={() => void onTogglePlay()}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/18"
          aria-label={playing ? t("Pause") : t("Play")}
        >
          {playing ? (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 5v14l12-7z" />
            </svg>
          )}
        </button>
        <button
          onClick={() => void onSeek(Math.max(0, positionSec - 15))}
          className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/18"
        >
          −15s
        </button>
        <button
          onClick={() => void onSeek(Math.min(durationSec || Number.POSITIVE_INFINITY, positionSec + 15))}
          className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/18"
        >
          +15s
        </button>
        {subtitles && <CastSubStyleMenu applying={subtitles.applying} pending={subtitles.pending} />}
        <button
          onClick={() => void onStop()}
          className="rounded-full bg-rose-400/20 px-3 py-1 text-[11px] font-semibold text-rose-100 transition-colors hover:bg-rose-400/30"
        >
          {t("Stop")}
        </button>
      </div>
    </div>
  );
}
