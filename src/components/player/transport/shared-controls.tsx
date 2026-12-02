import type { ReactNode } from "react";
import { IdentifySongButton } from "@/components/identify-song-button";
import type { Meta } from "@/lib/cinemeta";
import type { PlayerCapabilities, PlayerSnapshot } from "@/lib/player/bridge";
import type {
  CustomIconMap,
  PlayerControlId,
  TimeFormat,
  VolumeStyle,
} from "@/lib/player-chrome";
import type { Anime4kChoice } from "@/views/player/hooks/use-anime4k";
import type { DownloadStatus } from "@/views/player/hooks/use-video-download";
import { AudioMenu } from "../audio-menu";
import { SubtitleMenu } from "../subtitle-menu";
import { Anime4kMenu } from "./anime4k-menu";
import { AspectMenu } from "./aspect-menu";
import { CastButton } from "./cast-button";
import { DownloadButton } from "./download-button";
import { DrawToggle } from "./draw-toggle";
import { DvrButton } from "./dvr-button";
import { SpeedMenu } from "./speed-menu";
import { WindowControlButtons } from "./window-control-buttons";

export type SharedControlContext = {
  snap: PlayerSnapshot;
  capabilities: PlayerCapabilities;
  fullscreen?: boolean;
  drawMode: boolean;
  hideOthersDrawings: boolean;
  showDraw: boolean;
  isWatchTogether?: boolean;
  playing: boolean;
  mid?: boolean;
  compact?: boolean;
  tight?: boolean;
  active: boolean;
  isLiveChannel: boolean;
  showEpisodeNav: boolean;
  hasPrevEp: boolean;
  hasNextEp: boolean;
  canPickAnother: boolean;
  engine: "html5" | "mpv" | "exo";
  useOverlayPopups?: boolean;
  editing?: boolean;
  customIcons?: CustomIconMap;
  previewStates?: Partial<Record<PlayerControlId, string>>;
  timeFormat?: TimeFormat;
  onCycleTimeFormat?: () => void;
  volumeStyle?: VolumeStyle;
  title?: string;
  subtitle?: string;
  titleClickable?: boolean;
  onBack?: () => void;
  onFullscreen?: () => void;
  onTitleClick?: () => void;
  meta?: Meta;
  metaImdbId?: string | null;
  metaTitle?: string | null;
  metaReleaseDate?: string | null;
  season?: number | null;
  episode?: number | null;
  download?: DownloadStatus;
  sleep?: import("@/views/player/hooks/use-sleep-timer").SleepTimerState;
  onPlayPause: () => void;
  onMute: () => void;
  onVolume: (v: number) => void;
  onAudio: (id: string) => void;
  onSubtitle: (id: string | null) => void;
  onSubDelay: (sec: number) => void;
  onAudioDelay: (sec: number) => void;
  onEnterSync?: () => void;
  onTranslate?: (targetLangCode: string) => Promise<{ ok: boolean; error?: string }>;
  onAddSubtitle: (url: string, lang?: string, title?: string) => void;
  onRate: (r: number) => void;
  onPiP: () => void;
  onCast: () => void;
  onLuma?: () => void;
  onToggleDraw: () => void;
  onToggleHideOthers: () => void;
  onClearDraw: () => void;
  onScreenshot: () => void;
  onPickAnother: () => void;
  onPrevEp: () => void;
  onNextEp: () => void;
  onDownloadStart?: () => void;
  onDownloadPause?: () => void;
  onDownloadResume?: () => void;
  onDownloadReveal?: () => void;
  onDownloadReset?: () => void;
  onOpenDvr?: () => void;
  setAudioMenuOpen: (v: boolean) => void;
  setSubtitleMenuOpen: (v: boolean) => void;
  setSpeedMenuOpen: (v: boolean) => void;
  setAspectMenuOpen: (v: boolean) => void;
  cropMode?: string;
  onCropMode?: (id: string) => void;
  setAnime4kMenuOpen: (v: boolean) => void;
  anime4kMode?: string;
  onAnime4kMode?: (id: string) => void;
  anime4kAvailable?: boolean;
};

export function getControlState(id: PlayerControlId, ctx: SharedControlContext): string | undefined {
  const preview = ctx.previewStates?.[id];
  if (preview) return preview;
  switch (id) {
    case "play-pause":
      return ctx.playing ? "playing" : "paused";
    case "fullscreen":
      return ctx.fullscreen ? "fullscreen" : "windowed";
    case "draw-toggle":
      return ctx.drawMode ? "active" : "inactive";
    case "dvr":
      return ctx.isLiveChannel ? "recording" : "idle";
    case "cast":
      return ctx.capabilities.chromecast ? "connected" : "idle";
    case "pip":
      return "inactive";
    case "download":
      return ctx.download?.kind ?? "idle";
  }
  return undefined;
}

export function renderSharedControl(
  id: PlayerControlId,
  ctx: SharedControlContext,
  t: (key: string, vars?: Record<string, string | number>) => string,
): { handled: true; node: ReactNode } | { handled: false } {
  const wrap = (node: ReactNode) => ({ handled: true as const, node });

  switch (id) {
    case "dvr": {
      if (ctx.tight || !ctx.isLiveChannel || !ctx.onOpenDvr) return wrap(null);
      return wrap(<DvrButton channelName={ctx.meta?.name ?? t("Live")} onClick={ctx.onOpenDvr} />);
    }
    case "download": {
      if (ctx.mid || ctx.isLiveChannel) return wrap(null);
      if (
        !ctx.download ||
        !ctx.onDownloadStart ||
        !ctx.onDownloadPause ||
        !ctx.onDownloadResume ||
        !ctx.onDownloadReveal ||
        !ctx.onDownloadReset
      ) {
        return wrap(null);
      }
      return wrap(
        <DownloadButton
          status={ctx.download}
          onStart={ctx.onDownloadStart}
          onPause={ctx.onDownloadPause}
          onResume={ctx.onDownloadResume}
          onReveal={ctx.onDownloadReveal}
          onReset={ctx.onDownloadReset}
        />,
      );
    }
    case "audio-menu": {
      if (ctx.tight || ctx.engine === "html5") return wrap(null);
      return wrap(
        <AudioMenu
          tracks={ctx.snap.audioTracks}
          selectedId={ctx.snap.audioTracks.find((tr) => tr.selected)?.id ?? null}
          delaySec={ctx.snap.audioDelaySec}
          engine={ctx.engine}
          onSelect={ctx.onAudio}
          onDelay={ctx.onAudioDelay}
          onOpenChange={ctx.setAudioMenuOpen}
          useOverlayPopup={ctx.useOverlayPopups}
        />,
      );
    }
    case "subtitle-menu": {
      if (ctx.isLiveChannel && ctx.snap.subtitleTracks.length === 0) return wrap(null);
      return wrap(
        <SubtitleMenu
          tracks={ctx.snap.subtitleTracks}
          selectedId={ctx.snap.subtitleTracks.find((tr) => tr.selected)?.id ?? null}
          delaySec={ctx.snap.subDelaySec}
          onSelect={ctx.onSubtitle}
          onDelay={ctx.onSubDelay}
          onEnterSync={ctx.onEnterSync}
          onTranslate={ctx.onTranslate}
          onAddSubtitle={ctx.onAddSubtitle}
          metaImdbId={ctx.metaImdbId}
          metaTitle={ctx.metaTitle}
          metaReleaseDate={ctx.metaReleaseDate}
          season={ctx.season}
          episode={ctx.episode}
          useOverlayPopup={ctx.useOverlayPopups}
          onOpenChange={ctx.setSubtitleMenuOpen}
        />,
      );
    }
    case "speed-menu": {
      if (ctx.compact || ctx.isLiveChannel) return wrap(null);
      return wrap(
        <SpeedMenu
          rate={ctx.snap.rate}
          onRate={ctx.onRate}
          sleep={ctx.sleep}
          onOpenChange={ctx.setSpeedMenuOpen}
        />,
      );
    }
    case "aspect-menu": {
      if (ctx.tight || (ctx.engine !== "mpv" && ctx.engine !== "exo") || !ctx.onCropMode) {
        return wrap(null);
      }
      return wrap(
        <AspectMenu
          mode={ctx.cropMode ?? "fit"}
          onMode={ctx.onCropMode}
          onOpenChange={ctx.setAspectMenuOpen}
        />,
      );
    }
    case "anime4k-menu": {
      if (ctx.tight || ctx.engine !== "mpv" || !ctx.onAnime4kMode || !ctx.anime4kAvailable) {
        return wrap(null);
      }
      return wrap(
        <Anime4kMenu
          mode={(ctx.anime4kMode as Anime4kChoice) ?? "auto"}
          onMode={ctx.onAnime4kMode}
          onOpenChange={ctx.setAnime4kMenuOpen}
        />,
      );
    }
    case "draw-toggle": {
      if (ctx.compact || !ctx.showDraw) return wrap(null);
      return wrap(
        <DrawToggle
          active={ctx.drawMode}
          hideOthers={ctx.hideOthersDrawings}
          onToggle={ctx.onToggleDraw}
          onToggleHideOthers={ctx.onToggleHideOthers}
          onClear={ctx.onClearDraw}
        />,
      );
    }
    case "song-id": {
      if (ctx.tight) return wrap(null);
      return wrap(<IdentifySongButton editing={ctx.editing} />);
    }
    case "cast": {
      if (ctx.tight) return wrap(null);
      return wrap(<CastButton onClick={ctx.onCast} capabilities={ctx.capabilities} />);
    }
    case "window-controls":
      return wrap(<WindowControlButtons t={t} />);
    default:
      return { handled: false };
  }
}
