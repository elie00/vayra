import {
  Camera,
  ChevronLeft,
  Info,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Replace,
  SkipBack,
  SkipForward,
  Tv,
} from "lucide-react";
import { realQualityLabel } from "@/lib/player/resolution-label";
import { getCustomIcon, type PlayerControlId } from "@/lib/player-chrome";
import { useT } from "@/lib/i18n";
import {
  getControlState,
  renderSharedControl,
  type SharedControlContext,
} from "./shared-controls";
import { Tooltip } from "./tooltip";
import { HdrToggleStremioBtn } from "./hdr-toggle-btn";
import { TimeStart } from "./time-display";
import { StremioBtn } from "./stremio-btn";
import { StremioVolume } from "./stremio-volume";
import { renderCustomIconControlStremio } from "./custom-icon-renderer";

function qualityInfoOn(): boolean {
  try {
    return (JSON.parse(localStorage.getItem("harbor.settings") ?? "{}") as { showQualityInfo?: boolean })
      .showQualityInfo === true;
  } catch {
    return false;
  }
}

export type StremioRenderCtx = SharedControlContext & {
  showRemaining: boolean;
  resolution?: string | null;
  quality?: string | null;
  setShowRemaining: (fn: (r: boolean) => boolean) => void;
};

export function RenderedStremioControl({
  id,
  ctx,
}: {
  id: PlayerControlId;
  ctx: StremioRenderCtx;
}) {
  const tr = useT();
  const state = getControlState(id, ctx);
  const iconUrl = getCustomIcon(ctx.customIcons, id, state);
  if (iconUrl) {
    const custom = renderCustomIconControlStremio(id, ctx, iconUrl);
    if (custom !== undefined) return <>{custom}</>;
  }
  switch (id) {
    case "back":
      if (!ctx.onBack) return null;
      return (
        <Tooltip label={tr("Back")} side="bottom">
          <StremioBtn onClick={ctx.onBack} ariaLabel={tr("Back")}>
            <ChevronLeft size={30} strokeWidth={2} />
          </StremioBtn>
        </Tooltip>
      );
    case "title-info": {
      if (!ctx.title) return null;
      const showQuality = qualityInfoOn() && !!ctx.quality;
      const res = realQualityLabel(ctx.snap.videoWidth, ctx.snap.videoHeight) ?? ctx.resolution;
      if (ctx.titleClickable && ctx.onTitleClick) {
        return (
          <button
            type="button"
            onClick={ctx.onTitleClick}
            className="pointer-events-auto group flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-start text-white/90 transition-colors hover:bg-white/[0.05]"
          >
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-2 truncate">
                <h1 className="truncate text-[19px] font-medium leading-tight">{ctx.title}</h1>
                {ctx.subtitle && (
                  <span className="shrink-0 text-[13px] font-normal text-white/55">{ctx.subtitle}</span>
                )}
                {!showQuality && res && (
                  <span className="shrink-0 rounded-md bg-white/15 px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white/80">
                    {res}
                  </span>
                )}
              </span>
              {showQuality && (
                <span className="truncate text-[12px] font-normal tabular-nums text-white/55">{ctx.quality}</span>
              )}
            </span>
            <Info size={13} strokeWidth={2.1} className="shrink-0 opacity-40 transition-opacity group-hover:opacity-90" />
          </button>
        );
      }
      return (
        <div className="pointer-events-none min-w-0 truncate text-white/90">
          <h1 className="truncate text-[19px] font-medium leading-tight">{ctx.title}</h1>
          {showQuality ? (
            <>
              {ctx.subtitle && <p className="truncate text-[13px] text-white/55">{ctx.subtitle}</p>}
              <p className="truncate text-[12px] tabular-nums text-white/50">{ctx.quality}</p>
            </>
          ) : (
            (ctx.subtitle || res) && (
              <p className="flex items-center gap-1.5 text-[13px] text-white/55">
                {ctx.subtitle && <span className="truncate">{ctx.subtitle}</span>}
                {res && (
                  <span className="shrink-0 rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white/80">
                    {res}
                  </span>
                )}
              </p>
            )
          )}
        </div>
      );
    }
    case "play-pause":
      return (
        <Tooltip label={ctx.playing ? tr("Pause") : tr("Play")}>
          <StremioBtn onClick={ctx.onPlayPause} ariaLabel={ctx.playing ? tr("Pause") : tr("Play")}>
            {ctx.playing ? (
              <Pause size={32} strokeWidth={2} fill="currentColor" />
            ) : (
              <Play size={32} strokeWidth={2} fill="currentColor" />
            )}
          </StremioBtn>
        </Tooltip>
      );
    case "prev-episode":
      if (!ctx.showEpisodeNav) return null;
      return (
        <Tooltip label={tr("Previous episode")}>
          <StremioBtn onClick={ctx.onPrevEp} ariaLabel={tr("Previous episode")} disabled={!ctx.hasPrevEp}>
            <SkipBack size={26} strokeWidth={2} fill="currentColor" />
          </StremioBtn>
        </Tooltip>
      );
    case "next-episode":
      if (!ctx.showEpisodeNav) return null;
      return (
        <Tooltip label={tr("Next episode")}>
          <StremioBtn onClick={ctx.onNextEp} ariaLabel={tr("Next episode")} disabled={!ctx.hasNextEp}>
            <SkipForward size={26} strokeWidth={2} fill="currentColor" />
          </StremioBtn>
        </Tooltip>
      );
    case "seek-back":
    case "seek-forward":
      return null;
    case "volume":
      return (
        <StremioVolume
          snap={ctx.snap}
          onMute={ctx.onMute}
          onVolume={ctx.onVolume}
          capabilities={ctx.capabilities}
          style={ctx.volumeStyle ?? "slider"}
        />
      );
    case "time-start": {
      return (
        <TimeStart
          stremio
          durationSec={ctx.snap.durationSec}
          rate={ctx.snap.rate}
          timeFormat={ctx.timeFormat}
          isLiveChannel={ctx.isLiveChannel}
          active={ctx.active}
          onCycle={ctx.editing ? undefined : ctx.onCycleTimeFormat}
        />
      );
    }
    case "time-end":
      return null;
    case "pick-another":
      if (!ctx.canPickAnother) return null;
      return (
        <Tooltip label={ctx.isLiveChannel ? tr("TV Guide") : tr("Switch stream")}>
          <StremioBtn
            onClick={ctx.onPickAnother}
            ariaLabel={ctx.isLiveChannel ? tr("TV Guide") : tr("Switch stream")}
          >
            {ctx.isLiveChannel ? <Tv size={26} strokeWidth={1.9} /> : <Replace size={26} strokeWidth={1.9} />}
          </StremioBtn>
        </Tooltip>
      );
    case "hdr-toggle":
      if (ctx.engine !== "mpv") return null;
      return <HdrToggleStremioBtn />;
    case "luma":
      if (!ctx.onLuma) return null;
      return (
        <Tooltip label={`${tr("Open LUMA")} · Q`} side="top">
          <StremioBtn onClick={ctx.onLuma} ariaLabel="LUMA">
            <ListVideo size={24} strokeWidth={1.9} />
          </StremioBtn>
        </Tooltip>
      );
    case "screenshot":
      return (
        <Tooltip label={tr("Screenshot")}>
          <StremioBtn onClick={ctx.onScreenshot} ariaLabel={tr("Screenshot")}>
            <Camera size={26} strokeWidth={1.9} />
          </StremioBtn>
        </Tooltip>
      );
    case "pip":
      if (!ctx.capabilities.pictureInPicture) return null;
      return (
        <Tooltip label={tr("Picture in Picture")}>
          <StremioBtn onClick={ctx.onPiP} ariaLabel={tr("Picture in Picture")}>
            <PictureInPicture2 size={26} strokeWidth={1.9} />
          </StremioBtn>
        </Tooltip>
      );
    case "fullscreen":
      if (!ctx.onFullscreen) return null;
      return (
        <Tooltip label={ctx.fullscreen ? tr("Exit fullscreen") : tr("Fullscreen")} side="bottom">
          <StremioBtn onClick={ctx.onFullscreen} ariaLabel={tr("Fullscreen")}>
            {ctx.fullscreen ? <Minimize size={28} strokeWidth={2} /> : <Maximize size={28} strokeWidth={2} />}
          </StremioBtn>
        </Tooltip>
      );
    default: {
      const shared = renderSharedControl(id, ctx, tr);
      return shared.handled ? shared.node : null;
    }
  }
}
