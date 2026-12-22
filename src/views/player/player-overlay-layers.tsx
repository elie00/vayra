import { lazy, Suspense, type ComponentProps, type RefObject } from "react";
import { useT } from "@/lib/i18n";
import { DrawCanvas, StrokesLayer, type Stroke } from "@/components/player/draw-canvas";
import { StreamCheckPill } from "@/components/player/stream-check-pill";
import { AdReportButton } from "@/components/player/ad-report-button";
import type { VolumeHudPosition, VolumeIndicatorState } from "@/components/player/volume-indicator";
import type { ParentalCategory } from "@/lib/providers/harbor-imdb";
import type { PlayerBridge, PlayerSnapshot } from "@/lib/player/bridge";
import { formatPlayerTitleInfo } from "@/lib/player/episode-display";
import type { PlayerSrc, PlayEpisode } from "@/lib/view";
import { CastLayer } from "./cast-layer";
import { DragClickStage } from "./drag-click-stage";
import { LiveLayer } from "./live-layer";
import { LoaderLayer } from "./loader-layer";
import { PanelsLayer } from "./panels-layer";
import { RoomLayer } from "./room-layer";
import { ShellLayer } from "./shell-layer";
import { StageOverlays } from "./stage-overlays";
import { ToolsLayer } from "./tools-layer";
import { TextSyncOverlay } from "./text-sync-overlay";
import { Toaster } from "@/views/addons/toaster";
import type { ToastInfo } from "@/views/addons/addons-types";
import type { usePlayerCast } from "./hooks/use-player-cast";
import type { useTextSync } from "./hooks/use-text-sync";
import type { ContextualResumeAdvice } from "@/lib/continuity";
import type { SoloMismatchInfo } from "./solo-mismatch";
import type { AlignedSceneTarget } from "./hooks/use-scene-continuity";

const StreamSwitcher = lazy(() =>
  import("@/components/player/stream-switcher").then((m) => ({ default: m.StreamSwitcher })),
);
const SoloDurationMismatchChip = lazy(() =>
  import("./duration-mismatch-chip").then((m) => ({ default: m.SoloDurationMismatchChip })),
);
const ContextualResumeChip = lazy(() =>
  import("./contextual-resume-chip").then((m) => ({ default: m.ContextualResumeChip })),
);

type Room = ComponentProps<typeof RoomLayer>;
type Shell = ComponentProps<typeof ShellLayer>;
type Tools = ComponentProps<typeof ToolsLayer>;
type Panels = ComponentProps<typeof PanelsLayer>;
type Live = ComponentProps<typeof LiveLayer>;
type Switcher = ComponentProps<typeof import("@/components/player/stream-switcher").StreamSwitcher>;
type Pill = ComponentProps<typeof StreamCheckPill>;
type Loader = ComponentProps<typeof LoaderLayer>;

export type PlayerOverlayLayersProps = {
  snap: PlayerSnapshot;
  engine: "html5" | "mpv" | "exo";
  src: PlayerSrc;
  adStreamRef: PlayerSrc["streamRef"];
  adUrl: string;
  subShowInPip: boolean;
  subAssNative: boolean;
  showStats: boolean;
  holdSpeedActive: boolean;
  volumeIndicator: VolumeIndicatorState;
  volumeHudPosition: VolumeHudPosition;
  videoFillPill: string | null;
  subDropToast: string | null;
  pipMode: boolean;
  drawMode: boolean;
  cast: ReturnType<typeof usePlayerCast>;
  pickAnother: () => void;
  pickAnotherOrGuide: () => void;
  playPauseToggle: () => void;
  toggleFullscreen: () => void;
  onVolumeWheel: (deltaY: number) => void;
  onVolumeFeedback: (volume: number, muted: boolean) => void;
  isLocalSrc: boolean;
  swappingEp: boolean;
  swapResolvingKey: string | null;
  swapError?: string | null;
  closePlayer: () => void;
  cancelToPicker: () => void;
  nextSource: () => void;
  engineStats: Loader["engineStats"];
  setLoaderShowing: (v: boolean) => void;
  onLoaderRetry: () => void;
  bridgeRef: RefObject<PlayerBridge | null>;
  strokes: Stroke[];
  hideOthersDrawings: boolean;
  clientId: string;
  selfName: string;
  selfColor: string;
  onDrawStart: (stroke: Stroke) => void;
  onDrawPoint: (id: string, x: number, y: number) => void;
  onDrawEnd: (id: string) => void;
  clearStrokes: () => void;
  showWaiting: boolean;
  pendingResumeSec: number | null;
  pendingSeekSec: number | null;
  skipSegments: Tools["skipSegments"];
  hasNextEpisode: boolean;
  hasNextEpDisplay: boolean;
  nextEp: PlayEpisode | null;
  nextEpMask: Tools["nextEpMask"];
  pillsVisible: boolean;
  allowAutoSkip: boolean;
  seekTo: (sec: number) => void;
  goToEpisode: (ep: PlayEpisode | null) => void;
  setAutoNextCancelled: (v: boolean) => void;
  showChrome: boolean;
  ab: Tools["ab"];
  frameGrabToast: Tools["frameGrabToast"];
  onScreenshot: () => void;
  gif: Tools["gif"];
  clip: Tools["clip"];
  loaderActive: boolean;
  playerShellId: string;
  shellSnap: PlayerSnapshot;
  snapRef: Shell["snapRef"];
  fullscreen: boolean;
  showDraw: boolean;
  metaId: string;
  setAnyMenuOpen: (v: boolean) => void;
  onSeekStep: (delta: number) => void;
  rememberSubChoice: Shell["rememberSubChoice"];
  cropMode: Shell["cropMode"];
  onCropMode: Shell["onCropMode"];
  anime4kMode: Shell["anime4kMode"];
  onAnime4kMode: Shell["onAnime4kMode"];
  anime4kAvailable: Shell["anime4kAvailable"];
  togglePipMode: () => void;
  setDrawMode: (fn: (d: boolean) => boolean) => void;
  wakeChrome: () => void;
  /** Phones only: what a tap on the picture does (show or hide the controls). */
  touchTap?: { start: () => void; end: () => void; seek?: (delta: number) => void };
  /** Phones only: the media volume a swipe on the right of the picture moves. */
  swipeVolume?: { read: () => number | null; write: (level: number) => void };
  /** Phones only: the screen brightness a swipe on the left of the picture moves. */
  swipeBrightness?: { read: () => number | null; write: (level: number) => void };
  setHideOthersDrawings: (fn: (h: boolean) => boolean) => void;
  canPickAnother: boolean;
  resolvedImdbId: string | null;
  contentAdvisory: { categories: ParentalCategory[]; playKey: string };
  tmdbKey: string | null;
  download: Shell["download"];
  liveOverlay: Live["liveOverlay"];
  setDvrOpen: (fn: (v: boolean) => boolean) => void;
  openDvr: (() => void) | undefined;
  sleep: Shell["sleep"];
  adjacentPrev: PlayEpisode | null;
  adjacentNext: PlayEpisode | null;
  currentEpisode?: PlayEpisode | null;
  canChangeEpisode: boolean;
  inRoom: boolean;
  participants: Room["participants"];
  hostClientId: Room["hostClientId"];
  syncState: Room["syncState"];
  avatarsVisible: boolean;
  presenceMap: Room["presenceMap"];
  participantLocations: Room["participantLocations"];
  now: number;
  avatarsCorner: Room["avatarsCorner"];
  avatarsHidden: boolean;
  chat: Room["chat"];
  sendChat: Room["sendChat"];
  chromeVisible: boolean;
  chatCorner: Room["chatCorner"];
  chatHidden: boolean;
  isHost: boolean;
  staleIds: Room["staleIds"];
  guestEscapeReady: boolean;
  onStart: () => void;
  onPlayWithoutSync: () => void;
  guestHostSource: Room["guestHostSource"];
  soloMismatch: SoloMismatchInfo | null;
  alignedSceneTarget?: AlignedSceneTarget | null;
  contextualResume: Extract<ContextualResumeAdvice, { kind: "rewind_offer" | "long_break" }> | null;
  liveUrl: string;
  currentInfoHash?: string | null;
  currentFileIdx?: number | null;
  currentRef?: Switcher["currentRef"];
  switcherOpen: boolean;
  foreignNotice: Room["foreignNotice"];
  onDismissForeign: () => void;
  streamPillVariant: Pill["variant"] | null;
  mpvEmbedWindowsActive: boolean;
  setStreamCheckOpen: (v: boolean) => void;
  dvrOpen: boolean;
  setSwitcherOpen: (fn: (v: boolean) => boolean) => void;
  onSwitchStream: Switcher["onPick"];
  debridSlugs: string[];
  isSeriesPlayback: boolean;
  episodePanelOpen: boolean;
  setEpisodePanelOpen: (v: boolean) => void;
  upNextButtonVisible: boolean;
  episodesCorner: Panels["episodesCorner"];
  episodesHidden: boolean;
  roomGuest: boolean;
  onHostAdvance: Panels["onHostAdvance"];
  watchedFor: Panels["watchedFor"];
  acknowledgeResume: (mode: "resume" | "start-over" | number) => void;
  showHeaderWarning: boolean;
  showNoAudioWarning: boolean;
  onUseMpv: () => void;
  onDismissNoAudio: () => void;
  // Text-sync feature
  onEnterSync?: () => void;
  syncMode: ReturnType<typeof useTextSync>["syncMode"];
  syncApi: ReturnType<typeof useTextSync>;
  syncToast: ToastInfo | null;
  onSyncPlayPause: () => void;
};

export function PlayerOverlayLayers(p: PlayerOverlayLayersProps) {
  const t = useT();
  const resolvedEpisode = p.src.episode
    ? {
        ...p.src.episode,
        name: p.src.episode.name || p.currentEpisode?.name,
        imdbSeason: p.src.episode.imdbSeason ?? p.currentEpisode?.imdbSeason,
        imdbEpisode: p.src.episode.imdbEpisode ?? p.currentEpisode?.imdbEpisode,
      }
    : undefined;
  const titleInfo = formatPlayerTitleInfo(p.src.title, p.src.subtitle, resolvedEpisode);
  return (
    <>
      {p.snap.resumeRecovery && !p.pipMode && <div className="absolute inset-x-4 top-24 z-[200] mx-auto flex w-fit max-w-lg flex-wrap items-center justify-center gap-3 rounded-2xl border border-white/12 bg-[#0e1a26]/92 px-5 py-4 text-[14px] text-white shadow-xl backdrop-blur-xl" onPointerDown={(e) => e.stopPropagation()}>
        <p role="status" aria-live="polite">{t(p.snap.resumeRecovery === "reconnecting" ? "Reconnecting to your video…" : "The video is still paused. Retry or choose another source.")}</p>
        {p.snap.resumeRecovery === "reconnecting" ? <button type="button" onClick={() => p.bridgeRef.current?.pause()} className="min-h-11 rounded-xl bg-white/15 px-4 font-medium hover:bg-white/25">{t("Cancel reconnection")}</button> : <><button type="button" onClick={() => void p.bridgeRef.current?.play()} className="min-h-11 rounded-xl bg-white px-4 font-semibold text-[#0c141b]">{t("Retry")}</button><button type="button" onClick={p.pickAnother} className="min-h-11 rounded-xl bg-white/15 px-4">{t("Choose another source")}</button></>}
      </div>}
      <StageOverlays
        snap={p.snap}
        engine={p.engine}
        pipMode={p.pipMode}
        subShowInPip={p.subShowInPip}
        subAssNative={p.subAssNative}
        showStats={p.showStats}
        holdSpeedActive={p.holdSpeedActive}
        volumeIndicator={p.volumeIndicator}
        volumeHudPosition={p.volumeHudPosition}
        videoFillPill={p.videoFillPill}
        subDropToast={p.subDropToast}
        contentAdvisory={p.contentAdvisory}
        onSubDelay={(s) => { p.bridgeRef.current?.setSubDelay(s); }}
        onEnterSync={p.onEnterSync}
        chromeVisible={p.showChrome}
      />
      <CastLayer
        cast={p.cast}
        src={p.src}
        durationSec={p.snap.durationSec}
        hasActiveSub={p.snap.subtitleTracks.some((t) => t.selected)}
        onPickAnother={p.pickAnother}
      />
      <DragClickStage
        drawMode={p.drawMode}
        pipMode={p.pipMode}
        onClick={p.playPauseToggle}
        onDoubleClick={p.toggleFullscreen}
        onWheelVolume={p.onVolumeWheel}
        touchTap={p.touchTap}
        volume={p.swipeVolume}
        brightness={p.swipeBrightness}
      />

      <LoaderLayer
        src={p.src}
        snap={p.snap}
        isLocalSrc={p.isLocalSrc}
        forceShow={p.swappingEp || p.swapResolvingKey != null}
        onCancel={p.cancelToPicker}
        onNextSource={p.nextSource}
        engineStats={p.engineStats}
        onShowingChange={p.setLoaderShowing}
        onRetry={p.onLoaderRetry}
        onBrowseChannels={p.liveOverlay.isLive ? () => p.liveOverlay.setOpen(true) : undefined}
      />

      {!p.pipMode && !p.cast.castDevice && (
        <StrokesLayer strokes={p.strokes} hideOthers={p.hideOthersDrawings} selfId={p.clientId} />
      )}
      {p.drawMode && !p.pipMode && !p.cast.castDevice && p.bridgeRef.current && (
        <DrawCanvas
          enabled={p.drawMode}
          selfId={p.clientId}
          selfName={p.selfName}
          selfColor={p.selfColor}
          hideOthers={p.hideOthersDrawings}
          strokes={p.strokes}
          onStrokeStart={p.onDrawStart}
          onStrokePoint={p.onDrawPoint}
          onStrokeEnd={p.onDrawEnd}
        />
      )}

      <ToolsLayer
        pipMode={p.pipMode}
        drawMode={p.drawMode}
        showWaiting={p.showWaiting}
        pendingResumeSec={p.pendingResumeSec}
        pendingSeekSec={p.pendingSeekSec}
        skipSegments={p.skipSegments}
        durationSec={p.snap.durationSec}
        hasNextEpisode={p.hasNextEpisode}
        hasNextEpDisplay={p.hasNextEpDisplay}
        nextEp={p.nextEp}
        nextEpMask={p.nextEpMask}
        pillsVisible={p.pillsVisible}
        allowAutoSkip={p.allowAutoSkip}
        onSkip={p.seekTo}
        onNextEpisode={() => p.goToEpisode(p.adjacentNext)}
        onCancelAutoNext={() => p.setAutoNextCancelled(true)}
        showChrome={p.showChrome}
        ab={p.ab}
        frameGrabToast={p.frameGrabToast}
        gif={p.gif}
        clip={p.clip}
      />

      {!p.pipMode && !p.drawMode && (
        <AdReportButton
          meta={p.src.meta}
          src={{ ...p.src, streamRef: p.adStreamRef, url: p.adUrl }}
          visible={p.showChrome}
          skipSegments={p.skipSegments}
          durationSec={p.snap.durationSec}
          hasNextEp={p.hasNextEpDisplay}
        />
      )}

      {!p.loaderActive && p.syncMode === "idle" && (
        <ShellLayer
          shellId={p.playerShellId}
          shellSnap={p.shellSnap}
          snapRef={p.snapRef}
          bridgeRef={p.bridgeRef}
          engine={p.engine}
          visible={p.showChrome}
          fullscreen={p.fullscreen}
          drawMode={p.drawMode}
          hideOthersDrawings={p.hideOthersDrawings}
          pipMode={p.pipMode}
          showDraw={p.showDraw}
          metaId={p.metaId}
          onMenuOpenChange={p.setAnyMenuOpen}
          onBack={p.closePlayer}
          onPlayPause={p.playPauseToggle}
          onSeek={p.seekTo}
          onSeekStep={p.onSeekStep}
          rememberSubChoice={p.rememberSubChoice}
          onEnterSync={p.onEnterSync}
          cropMode={p.cropMode}
          onCropMode={p.onCropMode}
          anime4kMode={p.anime4kMode}
          onAnime4kMode={p.onAnime4kMode}
          anime4kAvailable={p.anime4kAvailable}
          onPiP={() => p.togglePipMode()}
          onFullscreen={p.toggleFullscreen}
          openCastMenu={p.cast.openCastMenu}
          onToggleDraw={() => {
            p.setDrawMode((d) => !d);
            p.wakeChrome();
          }}
          onToggleHideOthers={() => p.setHideOthersDrawings((h) => !h)}
          onClearDraw={p.clearStrokes}
          onScreenshot={p.onScreenshot}
          onPickAnother={p.pickAnotherOrGuide}
          canPickAnother={p.canPickAnother}
          title={titleInfo.title}
          subtitle={titleInfo.subtitle}
          resolution={null}
          quality={null}
          hoverTitle={p.src.meta.name}
          hoverSub={
            resolvedEpisode
              ? `S${resolvedEpisode.imdbSeason ?? resolvedEpisode.season} · E${String(resolvedEpisode.imdbEpisode ?? resolvedEpisode.episode).padStart(2, "0")}`
              : undefined
          }
          hasPrevEp={p.canChangeEpisode && !!p.adjacentPrev}
          hasNextEp={p.canChangeEpisode && !!p.adjacentNext}
          onPrevEp={() => p.goToEpisode(p.adjacentPrev)}
          onNextEp={() => p.goToEpisode(p.adjacentNext)}
          metaImdbId={p.resolvedImdbId}
          metaTitle={p.src.meta.name ?? null}
          metaReleaseDate={p.src.meta.releaseDate ?? null}
          meta={p.src.meta}
          tmdbKey={p.tmdbKey}
          season={p.src.episode?.season ?? null}
          episode={p.src.episode?.episode ?? null}
          download={p.download}
          onOpenDvr={p.openDvr}
          sleep={p.sleep}
          onVolumeFeedback={p.onVolumeFeedback}
        />
      )}

      {!p.loaderActive && p.syncMode !== "idle" && (
        <TextSyncOverlay
          api={p.syncApi}
          playing={p.snap.status === "playing"}
          onPlayPause={p.onSyncPlayPause}
        />
      )}

      <Toaster toast={p.syncToast} />

      <RoomLayer
        inRoom={p.inRoom}
        pipMode={p.pipMode}
        drawMode={p.drawMode}
        participants={p.participants}
        clientId={p.clientId}
        hostClientId={p.hostClientId}
        syncState={p.syncState}
        avatarsVisible={p.avatarsVisible}
        presenceMap={p.presenceMap}
        participantLocations={p.participantLocations}
        now={p.now}
        avatarsCorner={p.avatarsCorner}
        avatarsHidden={p.avatarsHidden}
        chat={p.chat}
        sendChat={p.sendChat}
        chromeVisible={p.chromeVisible}
        chatCorner={p.chatCorner}
        chatHidden={p.chatHidden}
        showWaiting={p.showWaiting}
        isHost={p.isHost}
        staleIds={p.staleIds}
        guestEscapeReady={p.guestEscapeReady}
        onStart={p.onStart}
        onPlayWithoutSync={p.onPlayWithoutSync}
        onLeave={p.closePlayer}
        guestHostSource={p.guestHostSource}
        guestDurationSec={p.snap.durationSec}
        casting={!!p.cast.castDevice}
        currentUrl={p.liveUrl}
        switcherOpen={p.switcherOpen}
        onFindCloser={p.pickAnother}
        foreignNotice={p.foreignNotice}
        onDismissForeign={p.onDismissForeign}
      />

      {!p.inRoom && !p.pipMode && !p.drawMode && p.soloMismatch && (
        <Suspense fallback={null}>
          <SoloDurationMismatchChip
            mismatch={p.soloMismatch}
            alignedTarget={p.alignedSceneTarget}
            casting={!!p.cast.castDevice}
            currentUrl={p.liveUrl}
            switcherOpen={p.switcherOpen}
            onJumpAligned={(targetSec) => p.seekTo(targetSec)}
            onStartOver={() => p.seekTo(0)}
            onFindCloser={p.pickAnotherOrGuide}
          />
        </Suspense>
      )}

      {!p.inRoom && !p.pipMode && !p.drawMode && !p.soloMismatch && p.contextualResume && (
        <Suspense fallback={null}>
          <ContextualResumeChip
            advice={p.contextualResume}
            currentUrl={p.liveUrl}
            casting={!!p.cast.castDevice}
            switcherOpen={p.switcherOpen}
            onRewind={(targetSec) => p.seekTo(targetSec)}
            onRestart={() => p.seekTo(0)}
          />
        </Suspense>
      )}

      {p.streamPillVariant && !p.switcherOpen && (
        <StreamCheckPill
          variant={p.streamPillVariant}
          visible
          compact={p.mpvEmbedWindowsActive}
          live={p.liveOverlay.isLive}
          onLooksGood={p.streamPillVariant === "check" ? () => p.setStreamCheckOpen(false) : undefined}
          onPickAnother={p.pickAnotherOrGuide}
        />
      )}

      <LiveLayer
        liveOverlay={p.liveOverlay}
        dvrOpen={p.dvrOpen}
        onCloseDvr={() => p.setDvrOpen(() => false)}
        srcUrl={p.src.url}
        channelName={p.src.meta.name ?? p.src.title}
      />
      {p.switcherOpen && (
        <Suspense fallback={null}>
          <StreamSwitcher
            open={p.switcherOpen}
            onClose={() => p.setSwitcherOpen(() => false)}
            onPick={p.onSwitchStream}
            resolvingKey={p.swapResolvingKey}
            errorMessage={p.swapError}
            currentUrl={p.liveUrl}
            currentInfoHash={p.currentInfoHash ?? null}
            currentFileIdx={p.currentFileIdx ?? null}
            currentRef={p.currentRef ?? null}
            debridSlugs={p.debridSlugs}
            meta={p.src.meta}
            episode={p.src.episode}
            imdbId={p.resolvedImdbId}
            hostSource={p.guestHostSource}
          />
        </Suspense>
      )}

      <PanelsLayer
        isSeriesPlayback={p.isSeriesPlayback}
        meta={p.src.meta}
        currentEpisode={p.src.episode}
        episodePanelOpen={p.episodePanelOpen}
        onOpenEpisodePanel={() => p.setEpisodePanelOpen(true)}
        onCloseEpisodePanel={() => p.setEpisodePanelOpen(false)}
        upNextButtonVisible={p.upNextButtonVisible}
        episodesCorner={p.episodesCorner}
        episodesHidden={p.episodesHidden}
        roomGuest={p.roomGuest}
        onHostAdvance={p.onHostAdvance}
        watchedFor={p.watchedFor}
        nextEp={p.adjacentNext}
        onRestart={() => p.seekTo(0)}
        pendingResumeSec={p.pendingResumeSec}
        durationSec={p.snap.durationSec}
        resumeTitle={p.src.meta.name ?? p.src.title}
        onResume={() => p.acknowledgeResume("resume")}
        onRecap={(seconds) => p.acknowledgeResume(seconds)}
        onStartOver={() => p.acknowledgeResume("start-over")}
        showHeaderWarning={p.showHeaderWarning}
        showNoAudioWarning={p.showNoAudioWarning}
        onUseMpv={p.onUseMpv}
        onDismissNoAudio={p.onDismissNoAudio}
        onPickAnother={p.pickAnotherOrGuide}
      />
    </>
  );
}
