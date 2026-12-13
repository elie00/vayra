import type { CastDeviceInfo } from "@/lib/cast";
import { useT } from "@/lib/i18n";

function CastStageEmblem({
  audioOnly,
  connecting,
  playing,
}: {
  audioOnly: boolean;
  connecting: boolean;
  playing: boolean;
}) {
  const waveClass = connecting ? "harbor-cast-wave" : "";
  const iconTone = !connecting && !playing ? "text-white/75" : "text-white";

  if (audioOnly) {
    return (
      <svg
        width="64"
        height="64"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        data-cast-emblem="audio"
        className={iconTone}
      >
        <defs>
          <linearGradient id="vayra-speaker-body" x1="18" y1="12" x2="46" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#182b3e" stopOpacity="0.45" />
          </linearGradient>
        </defs>
        <rect
          x="19"
          y="10"
          width="26"
          height="44"
          rx="8"
          fill="url(#vayra-speaker-body)"
          stroke="currentColor"
          strokeWidth="2.4"
        />
        <circle cx="32" cy="21" r="3" fill="#cfe3f5" fillOpacity="0.9" />
        <circle cx="32" cy="38" r="8" stroke="currentColor" strokeWidth="2.2" />
        <circle cx="32" cy="38" r="3" fill="currentColor" />
        <path
          d="M11.5 23.5c-3.3 5-3.3 12 0 17"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          className={waveClass}
          style={connecting ? { animationDelay: "0s" } : { opacity: playing ? 0.9 : 0.45 }}
        />
        <path
          d="M52.5 23.5c3.3 5 3.3 12 0 17"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          className={waveClass}
          style={connecting ? { animationDelay: "0.24s" } : { opacity: playing ? 0.9 : 0.45 }}
        />
      </svg>
    );
  }

  return (
    <svg
      width="68"
      height="68"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      data-cast-emblem="display"
      className={iconTone}
    >
      <defs>
        <linearGradient id="vayra-oled-sheen" x1="8" y1="12" x2="54" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
          <stop offset="48%" stopColor="#cfe3f5" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#182b3e" stopOpacity="0.12" />
        </linearGradient>
      </defs>
      {/* Sleek frameless OLED panel with translucent marine glass sheen */}
      <rect
        x="7"
        y="12"
        width="50"
        height="34"
        rx="6"
        fill="url(#vayra-oled-sheen)"
      />
      <path
        d="M8 29V18a6 6 0 0 1 6-6h36a6 6 0 0 1 6 6v22a6 6 0 0 1-6 6H31"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Refined inner bezel highlight */}
      <path
        d="M14 16.5h36"
        stroke="#cfe3f5"
        strokeOpacity="0.35"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Minimalist floating stand bar */}
      <path
        d="M27 52h16"
        stroke="currentColor"
        strokeOpacity="0.7"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Concentric cast broadcast waves radiating from bottom-left */}
      <circle cx="10.5" cy="44.5" r="2.6" fill="currentColor" />
      <path
        d="M10.5 37.5a7 7 0 0 1 7 7"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        className={waveClass}
        style={connecting ? { animationDelay: "0s" } : { opacity: playing ? 0.95 : 0.45 }}
      />
      <path
        d="M10.5 31a13.5 13.5 0 0 1 13.5 13.5"
        stroke="#cfe3f5"
        strokeWidth="2.4"
        strokeLinecap="round"
        className={waveClass}
        style={connecting ? { animationDelay: "0.22s" } : { opacity: playing ? 0.85 : 0.35 }}
      />
      <path
        d="M10.5 24.5a20 20 0 0 1 20 20"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        className={waveClass}
        style={connecting ? { animationDelay: "0.44s" } : { opacity: playing ? 0.72 : 0.25 }}
      />
    </svg>
  );
}

export function CastingOverlay({
  device,
  title,
  poster,
  playing,
  connecting,
}: {
  device: CastDeviceInfo;
  title?: string;
  poster?: string | null;
  playing: boolean;
  connecting?: boolean;
}) {
  const t = useT();
  const label = connecting ? t("Connecting to") : playing ? t("Casting to") : t("Paused on");
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex animate-[harbor-cast-in_240ms_ease-out] items-center justify-center [background:var(--vayra-canvas-bg,linear-gradient(180deg,#182b3e_0%,#152636_24%,#111f2c_54%,#0e1823_78%,#0c141b_100%))]">
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#182b3e]/80 via-[#111f2c]/88 to-[#0c141b]/95" />
      {poster && (
        <div
          className="pointer-events-none absolute inset-0 opacity-25"
          style={{
            backgroundImage: `url(${poster})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            filter: "blur(60px) saturate(1.4)",
          }}
        />
      )}
      <div className="relative z-10 flex flex-col items-center gap-9 px-10 text-center">
        <div className="relative flex h-32 w-32 items-center justify-center">
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-[30px] bg-white/15 blur-2xl"
            style={{ animation: "harbor-cast-pulse 2.6s ease-in-out infinite" }}
          />
          {connecting && (
            <>
              <span
                aria-hidden="true"
                className="harbor-cast-ripple-ring absolute -inset-3 rounded-[38px] border border-white/20"
                style={{ animationDelay: "0s" }}
              />
              <span
                aria-hidden="true"
                className="harbor-cast-ripple-ring absolute -inset-3 rounded-[38px] border border-white/15"
                style={{ animationDelay: "1.1s" }}
              />
            </>
          )}
          <span className="relative flex h-32 w-32 items-center justify-center rounded-[30px] border border-white/15 bg-[linear-gradient(155deg,rgba(30,53,77,0.82)_0%,rgba(14,26,38,0.94)_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_30px_80px_-28px_rgba(0,0,0,0.85)] backdrop-blur-xl">
            <CastStageEmblem
              audioOnly={device.audio_only}
              connecting={Boolean(connecting)}
              playing={playing}
            />
          </span>
          {connecting && (
            <span
              data-cast-progress
              aria-hidden="true"
              className="absolute -bottom-5 left-1/2 h-1 w-24 -translate-x-1/2 overflow-hidden rounded-full bg-white/12 ring-1 ring-white/10"
            >
              <span className="harbor-cast-bar block h-full w-1/2 rounded-full bg-gradient-to-r from-white/40 via-white to-white/40" />
            </span>
          )}
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-[0.24em] text-white/55">
            {label}
          </span>
          <span
            className="text-[28px] font-semibold leading-tight text-white"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {device.name}
          </span>
          {title && (
            <span
              className={`mt-2 max-w-[28rem] truncate text-[14px] font-medium ${
                connecting ? "text-white/55" : "text-white/75"
              }`}
            >
              {title}
            </span>
          )}
        </div>
      </div>
      <style>{`
        @keyframes harbor-cast-pulse {
          0%, 100% { opacity: 0.5; transform: scale(1); }
          50% { opacity: 0.88; transform: scale(1.08); }
        }
        @keyframes harbor-cast-ripple {
          0% { opacity: 0.55; transform: scale(0.96); }
          100% { opacity: 0; transform: scale(1.32); }
        }
        @keyframes harbor-cast-wave {
          0%, 100% { opacity: 0.25; }
          45% { opacity: 1; }
        }
        @keyframes harbor-cast-bar {
          0% { transform: translateX(-110%); }
          100% { transform: translateX(220%); }
        }
        @keyframes harbor-cast-in {
          from { opacity: 0; transform: scale(0.985); }
          to { opacity: 1; transform: scale(1); }
        }
        .harbor-cast-ripple-ring {
          animation: harbor-cast-ripple 2.2s cubic-bezier(0.22, 0.61, 0.36, 1) infinite;
        }
        .harbor-cast-wave {
          animation: harbor-cast-wave 1.5s ease-in-out infinite;
        }
        .harbor-cast-bar {
          animation: harbor-cast-bar 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .harbor-cast-ripple-ring,
          .harbor-cast-wave,
          .harbor-cast-bar {
            animation: none !important;
          }
        }
      `}</style>
    </div>
  );
}
