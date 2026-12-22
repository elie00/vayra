import { hasNativeDesktopUx } from "@/lib/platform";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getThemeById, resolveChromeTheme } from "@/lib/theme";
import { useActiveKid } from "@/lib/profiles";
import { isMobileTauri } from "@/lib/platform";
import { screenBrightness, setScreenBrightness, setSystemVolume, systemVolume } from "@/lib/player/exo/bridge";
import { type PlayerBridge } from "@/lib/player/bridge";
import { useDebridClients } from "@/lib/debrid/registry";
import { useSettings } from "@/lib/settings";
import { writePlayerVolume } from "@/lib/player-volume";
import { nameColor } from "@/lib/together/colors";
import { useTogether } from "@/lib/together/provider";
import { useVara } from "@/lib/vara/provider";
import { useVayraAccount } from "@/lib/vayra-account";
import { buildPlayInvite } from "@/lib/together/build-invite";
import { useView, type PlayerSrc, type PlayEpisode } from "@/lib/view";
import { queueBeginNext, queueAcknowledgeStarted, queueRejectStart, useQueue } from "@/lib/queue";
import { deriveLumaAuthority, LUMA_OPEN_EVENT, lumaQueueKey, lumaStore, resolveLumaPlaybackTarget, setLumaAuthority, useLuma } from "@/lib/luma";
import { readLocalLibrary } from "@/lib/local-library";
import { useSkipSegments, useAdSegments } from "@/lib/skip-intro";
import { withinAdWindow } from "@/lib/ad-report/window";
import { isLocalUrl } from "@/lib/player/local-url";
import { isAnimeId } from "@/lib/series-episodes";
import { copyText } from "@/lib/clipboard";
import { useAuth } from "@/lib/auth";
import { embedFlags } from "./player/player-utils";
import { useFullscreen } from "./player/hooks/use-fullscreen";
import { useSvpGuard } from "./player/hooks/use-svp-guard";
import { usePlayerCast } from "./player/hooks/use-player-cast";
import { useCastReturnPublish } from "./player/hooks/use-cast-return-publish";
import { useChromeConfig } from "./player/hooks/use-chrome-config";
import { useEverPlayed } from "./player/hooks/use-ever-played";
import { useDrawMode } from "./player/hooks/use-draw-mode";
import { useChromeVisibility } from "./player/hooks/use-chrome-visibility";
import { useAutoRetry } from "./player/hooks/use-auto-retry";
import { useWakeReconnect } from "./player/hooks/use-wake-reconnect";
import { useEngineStats } from "./player/hooks/use-engine-stats";
import { useContentAdvisory } from "./player/hooks/use-content-advisory";
import { getPlaybackPosition, setPlaybackDownloaded, usePlaybackFlag } from "@/lib/player/playback-clock";
import { isBundledEngineUrl, isLocalEngineUrl } from "@/lib/stremio-server";
import { usePauseOnInactive } from "./player/hooks/use-pause-on-inactive";
import { spoilerMaskFor } from "@/lib/spoilers";
import { usePlayerWatched } from "./player/hooks/use-player-watched";
import { useRoomSync } from "./player/hooks/use-room-sync";
import { useHostSource } from "./player/hooks/use-host-source";
import { useSceneContinuity } from "./player/hooks/use-scene-continuity";
import { useLobbyGate } from "./player/hooks/use-lobby-gate";
import { hostSourceMatchesMedia } from "@/lib/together/room-derive";
import { useLiveChannelOverlay } from "./player/hooks/use-live-channel-overlay";
import { useStreamSwitcher } from "./player/hooks/use-stream-switcher";
import { useMpvEmbed } from "./player/hooks/use-mpv-embed";
import { usePlayerBridge } from "./player/hooks/use-player-bridge";
import { useTextSync } from "./player/hooks/use-text-sync";
import { useT } from "@/lib/i18n";
import { useEpisodeNavigation } from "./player/hooks/use-episode-navigation";
import { useNextEpisodePrewarm } from "./player/hooks/use-next-episode-prewarm";
import { useAbLoop } from "./player/hooks/use-ab-loop";
import { useAutoNextEpisode } from "./player/hooks/use-auto-next-episode";
import { useStartedNearEnd } from "./player/hooks/use-started-near-end";
import { useFrameGrab } from "./player/hooks/use-frame-grab";
import { useClipRecorder } from "./player/hooks/use-clip-recorder";
import { useGifRecorder } from "./player/hooks/use-gif-recorder";
import { shouldSuspendAutoAdvanceForSleep, useSleepTimer } from "./player/hooks/use-sleep-timer";
import { useAutoEndExit } from "./player/hooks/use-auto-end-exit";
import { useQueueAdvance } from "./player/hooks/use-queue-advance";
import { usePipMode } from "./player/hooks/use-pip-mode";
import { usePlaybackControls } from "./player/hooks/use-playback-controls";
import { useContextualSubs } from "./player/hooks/use-contextual-subs";
import { useVeyaSync } from "./player/hooks/use-veya-sync";
import { contentKeyOf } from "@/lib/together/sync/content-key";
import { usePlaybackPresence } from "./player/hooks/use-playback-presence";
import { usePlayerExit } from "./player/hooks/use-player-exit";
import { usePendingSeekApply } from "./player/hooks/use-pending-seek-apply";
import { usePlayerHotkeys } from "./player/hooks/use-player-hotkeys";
import { activeProfileIsPrimary } from "@/lib/active-profile-id";
import { useConnectHost } from "./player/hooks/use-connect-host";
import { usePlayerMedia } from "./player/hooks/use-player-media";
import { useTrickplay } from "./player/hooks/use-trickplay";
import { useStreamPill } from "./player/hooks/use-stream-pill";
import { useStubDetection } from "./player/hooks/use-stub-detection";
import { useBridgeLoad } from "./player/hooks/use-bridge-load";
import { useVideoFill } from "./player/hooks/use-video-fill";
import { useLivePictureEq } from "./player/hooks/use-live-picture-eq";
import { useAnime4k } from "./player/hooks/use-anime4k";
import { useHdrStage } from "./player/hooks/use-hdr-stage";
import { useSdrBoostGate } from "./player/hooks/use-sdr-boost-gate";
import { PlayerOverlayLayers, type PlayerOverlayLayersProps } from "./player/player-overlay-layers";
import { evaluateContextualResume } from "@/lib/continuity";
import { detectSoloEditionMismatch } from "./player/solo-mismatch";
import { readPlayback } from "@/lib/playback-history";
import { SourceErrorCard } from "./player/source-error-card";
import { LeaveConfirmModal } from "@/components/player/leave-confirm-modal";
import { PlayerShortcutsSheet } from "@/components/player/shortcuts-sheet";
import { HdrStageBridge } from "./player/hdr-stage-bridge";
import { setSkipSegmentsView } from "@/lib/skip-intro/segment-store";
import type { VolumeIndicatorState } from "@/components/player/volume-indicator";
import type { ToastInfo } from "@/views/addons/addons-types";
import { SyncDrawer } from "@/components/player/sync-drawer";
import { VaraStatusPill } from "@/components/player/vara-status-pill";

let hdrFallbackNoticeShown = false;

export function PlayerView({ src }: { src: PlayerSrc }) {
  const { setChromeHidden, topPath, openPicker, openPlayer, exitPlayback, replacePlayerSrc } = useView();
  const { settings, update } = useSettings();
  const isKid = useActiveKid() != null;
  const t = useT();
  const chromeTheme = resolveChromeTheme(settings.theme, settings.playerChromeTheme);
  const isLightAppTheme = useMemo(() => {
    if (settings.theme.preset === "custom") return false;
    return getThemeById(settings.theme.preset)?.colorScheme === "light";
  }, [settings.theme.preset]);
  useEffect(() => {
    const root = document.documentElement;
    if (!settings.playerMenuBlack) {
      delete root.dataset.playerBlack;
      return;
    }
    root.dataset.playerBlack = "on";
    return () => {
      delete root.dataset.playerBlack;
    };
  }, [settings.playerMenuBlack]);
  const {
    avatarsCorner,
    chatCorner,
    episodesCorner,
    avatarsHidden,
    chatHidden,
    episodesHidden,
  } = useChromeConfig(chromeTheme);
  const { authKey } = useAuth();
  const debrids = useDebridClients();
  const {
    snapshot: roomSnapshot,
    publishState,
    sendCommand,
    onIncomingCommand,
    suppressOutgoingFor,
    onIncomingState,
    clientId,
    markReady,
    notifyHostLeaving,
    clearInvite,
    sendInvite,
    claimHost,
    chat,
    sendChat,
    sendDraw,
    onIncomingDraw,
    presenceMap,
    participantLocations,
    startRoom,
    hostSource,
  } = useTogether();
  const { user: vayraUser } = useVayraAccount();
  const {
    repo: remoteVaraRepo,
    activeRoom: remoteVaraRoom,
    transport: remoteVeyaTransport,
    refresh: refreshRemoteVara,
    leaveActiveRoom: leaveRemoteVara,
  } = useVara();
  const [syncDrawerOpen, setSyncDrawerOpen] = useState(false);
  useEffect(() => {
    if (!remoteVaraRoom) setSyncDrawerOpen(false);
  }, [remoteVaraRoom]);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoMountRef = useRef<HTMLDivElement>(null);
  const bridgeRef = useRef<PlayerBridge | null>(null);
  const selfFrameReadyRef = useRef(false);
  const { fullscreen, toggleFullscreen } = useFullscreen();
  const { snap, engine, bridgeReady, bridgeKey, embedActive } = usePlayerBridge({
    bridgeRef,
    videoMountRef,
    src,
    settings,
  });
  const season = src.episode?.season;
  const episode = src.episode?.episode;
  const inRoom = roomSnapshot.state === "joined" && roomSnapshot.participants.length >= 2;
  const isHost = inRoom && roomSnapshot.hostClientId === clientId;
  const [hasStarted, setHasStarted] = useState(false);
  const prevMediaIdentityRef = useRef("");
  const mediaIdentityKey = `${src.meta.id}|${season ?? ""}|${episode ?? ""}|${src.url}`;
  useEffect(() => {
    if (prevMediaIdentityRef.current === mediaIdentityKey) return;
    prevMediaIdentityRef.current = mediaIdentityKey;
    setHasStarted(false);
  }, [mediaIdentityKey]);
  const prevInRoomRef = useRef(inRoom);
  useEffect(() => {
    if (!prevInRoomRef.current && inRoom) {
      setHasStarted(false);
    }
    prevInRoomRef.current = inRoom;
  }, [inRoom]);
  const soloClockStarted = usePlaybackFlag(() => getPlaybackPosition() > 0.5);
  useEffect(() => {
    if (inRoom || hasStarted) return;
    if (soloClockStarted || (snap.status === "playing" && (snap.rendered || snap.videoWidth > 0))) {
      setHasStarted(true);
    }
  }, [inRoom, hasStarted, soloClockStarted, snap.status, snap.rendered, snap.videoWidth]);

  const [syncToast, setSyncToast] = useState<ToastInfo | null>(null);
  const syncToastTimerRef = useRef<number | null>(null);
  const showSyncToast = useCallback((kind: "ok" | "error", text: string) => {
    if (syncToastTimerRef.current != null) window.clearTimeout(syncToastTimerRef.current);
    setSyncToast({ kind, text });
    syncToastTimerRef.current = window.setTimeout(() => setSyncToast(null), kind === "error" ? 5000 : 3000);
  }, []);
  const onSwitchedSource = useCallback(
    (msg: string) => showSyncToast("ok", msg),
    [showSyncToast],
  );
  const {
    streamCheckOpen,
    setStreamCheckOpen,
    switcherOpen,
    setSwitcherOpen,
    swapResolvingKey,
    swapError,
    activeSrc,
    liveUrl,
    liveStreamRef,
    pickAnother,
    onSwitchStream,
  } = useStreamSwitcher({
    bridgeRef,
    src,
    snap,
    debrids,
    streamCacheRetentionHours: settings.streamCacheRetentionHours,
    onSwitched: onSwitchedSource,
  });

  const isP2pEngine =
    (isBundledEngineUrl(activeSrc.url) || isLocalEngineUrl(activeSrc.url)) &&
    !activeSrc.url.includes("/hlsv2/") &&
    !!activeSrc.streamRef?.infoHash;
  const { stats: engineStats, genuineFailure } = useEngineStats({
    url: activeSrc.url,
    infoHash: activeSrc.streamRef?.infoHash ?? null,
    fileIdx: activeSrc.streamRef?.fileIdx ?? null,
    active: snap.status !== "ended" && (snap.videoWidth <= 0 || isP2pEngine),
  });
  useEffect(() => {
    const isLive = activeSrc.isLive || !!activeSrc.meta.id?.startsWith("iptv:");
    const isHls = activeSrc.url.includes("/hlsv2/");
    if (isP2pEngine) {
      const len = engineStats?.streamLen ?? 0;
      const prog = engineStats?.streamProgress ?? 0;
      setPlaybackDownloaded(len > 0 ? prog / len : 0);
    } else if (!isLive && !isHls) {
      setPlaybackDownloaded(1);
    } else {
      setPlaybackDownloaded(0);
    }
  }, [engineStats?.streamProgress, engineStats?.streamLen, activeSrc.url, isP2pEngine, activeSrc.isLive, activeSrc.meta.id]);
  const shellSnapRef = useRef(snap);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const [foreignNotice, setForeignNotice] = useState<{ title: string | null; from: string } | null>(null);
  const cast = usePlayerCast({ src: activeSrc, snapRef, bridgeRef, settings });
  const [now, setNow] = useState(() => Date.now());
  const { pipMode, togglePipMode, exitPip } = usePipMode({
    bridgeRef,
    setChromeHidden,
    snapPip: snap.pip,
  });
  const { slowLoad, transcodedUrl, sourceError, clearSourceError, nextSource, lastGoodPosRef } = useAutoRetry({
    bridgeRef,
    src: activeSrc,
    snap,
    stremioServerTranscode: settings.stremioServerTranscode,
    instantPlay: settings.instantPlay,
    inRoom,
    hasStarted,
    debrids,
    selfFrameReadyRef,
    openPicker,
    onPickAnother: pickAnother,
    engineFailure: genuineFailure,
    isP2pEngine,
    engineStats,
  });

  useWakeReconnect({ bridgeRef, src: activeSrc, snap, debrids });

  useEffect(() => {
    if (roomSnapshot.state !== "joined") return;
    const id = window.setInterval(() => setNow(Date.now()), 6000);
    return () => window.clearInterval(id);
  }, [roomSnapshot.state]);
  const remoteVeyaActive =
    !!remoteVaraRoom &&
    !!remoteVeyaTransport &&
    roomSnapshot.state !== "joined" &&
    !cast.castDevice &&
    !cast.pendingCastDevice;
  const togetherLumaActive = roomSnapshot.state === "joined";
  const remoteVaraLumaActive = !!remoteVaraRoom && !togetherLumaActive && !cast.castDevice;
  const togetherLumaHost = togetherLumaActive && roomSnapshot.hostClientId === clientId;
  const remoteVaraLumaHost = remoteVaraLumaActive && remoteVaraRoom.hostId === vayraUser?.id;
  const lumaAuthority = deriveLumaAuthority({
    castActive: Boolean(cast.castDevice),
    togetherJoined: togetherLumaActive,
    togetherIsHost: togetherLumaHost,
    varaActive: remoteVaraLumaActive,
    varaIsHost: remoteVaraLumaHost,
  });
  useEffect(() => {
    setLumaAuthority(lumaAuthority);
    return () => setLumaAuthority("solo");
  }, [lumaAuthority]);
  const canControl = !inRoom || hasStarted;
  const guestPickRef = useRef(settings.togetherGuestsPick);
  guestPickRef.current = settings.togetherGuestsPick;

  usePauseOnInactive({ bridgeRef, snapRef });

  const showWaiting = inRoom && !hasStarted;
  const selfName = useMemo(
    () => roomSnapshot.participants.find((p) => p.id === clientId)?.name ?? "You",
    [roomSnapshot.participants, clientId],
  );
  const selfColor = settings.harborColor || nameColor(selfName);
  const playing = snap.status === "playing";

  const {
    drawMode,
    setDrawMode,
    hideOthersDrawings,
    setHideOthersDrawings,
    strokes,
    onDrawStart,
    onDrawPoint,
    onDrawEnd,
    clearStrokes,
  } = useDrawMode({
    inRoom,
    participantCount: roomSnapshot.participants.length,
    clientId,
    topPath,
    onIncomingDraw,
    sendDraw,
  });

  const { chromeVisible, wakeChrome, tapStart, tapEnd, hideForResume, setAnyMenuOpen, cursorStyle } = useChromeVisibility({
    playing,
    drawMode,
    pipMode,
    setChromeHidden,
    keyboardPauseShowsControls: settings.keyboardPauseShowsControls,
  });

  const { adjacent, swappingEp, goToEpisode } = useEpisodeNavigation({
    src,
    settings,
    debrids,
    authKey,
    inRoom,
    isHost,
    sendInvite,
    claimHost,
    replacePlayerSrc,
    openPicker,
  });

  const isEpisodic =
    !!src.episode &&
    (src.meta.type === "series" || src.meta.type === "anime" || isAnimeId(src.meta.id));
  const canChangeEpisode = isEpisodic && (!inRoom || isHost);
  const roomGuest = inRoom && !isHost;
  const broadcastEpisode = useCallback(
    (ep: PlayEpisode) => {
      if (!inRoom || !isHost) return;
      claimHost(true);
      sendInvite(buildPlayInvite(src.meta, ep));
    },
    [inRoom, isHost, claimHost, sendInvite, src.meta],
  );

  const [autoNextCancelled, setAutoNextCancelled] = useState(false);
  useEffect(() => {
    setAutoNextCancelled(false);
  }, [src.url]);

  const startedNearEndRef = useStartedNearEnd(src.url, snap.status, snap.durationSec);

  const sleepEpisodeKey = src.episode
    ? `${src.meta.id}|s${src.episode.season}e${src.episode.episode}`
    : src.meta.id;
  const sleep = useSleepTimer({
    bridgeRef,
    status: snap.status,
    durationSec: snap.durationSec,
    srcUrl: src.url,
    episodeKey: sleepEpisodeKey,
  });
  const queue = useQueue();
  const luma = useLuma();
  // The home rail may be unmounted while the native player owns the screen.
  useEffect(() => {
    if (!settings.connectEnabled || !hasNativeDesktopUx()) return;
    let active = true;
    void import("@/lib/connect/history").then(({ connectHistory, publishHistory }) => {
      if (!active) return;
      const rows = luma.document.preferences.rememberActivity ? luma.document.resumes : [];
      return publishHistory(connectHistory(rows.map((entry) => ({
        kind: "local", entry, at: entry.updatedAt,
      })), luma.document.preferences.rememberActivity ? luma.document.completed : [], luma.document.preferences.rememberActivity ? luma.document.tombstones : [])).catch(() => { /* Host stopped. The next local snapshot retries. */ });
    });
    return () => { active = false; };
  }, [settings.connectEnabled, luma.document]);
  const sleepStopsAutoAdvance = shouldSuspendAutoAdvanceForSleep(sleep.mode);
  const queueOrSleepArmed = (queue.length > 0 && lumaAuthority === "solo" && luma.document.preferences.autoAdvance) || sleepStopsAutoAdvance;

  useAutoNextEpisode({
    src,
    snap,
    nextEp: settings.autoPlayNextEpisode && !queueOrSleepArmed ? adjacent.next : null,
    canChangeEpisode,
    cancelled: autoNextCancelled,
    startedNearEndRef,
    goToEpisode,
  });

  const quickToolsEnabled = !inRoom || isHost;
  const ab = useAbLoop({
    bridgeRef,
    durationSec: snap.durationSec,
    enabled: quickToolsEnabled,
    resetKey: src.url,
  });
  const frameGrab = useFrameGrab({
    bridgeRef,
    src,
  });
  const gif = useGifRecorder({ src });
  const clip = useClipRecorder({ src });
  const svpToast = useSvpGuard(settings.playerSvp && !!settings.svpVpyPath);

  const { resolvedImdbId, subAssNative, captureExitSnapshot, download, subDropToast } = usePlayerMedia({
    src: activeSrc,
    selectedSrc: activeSrc,
    snap,
    engine,
    settings,
    authKey,
    bridgeRef,
    bridgeReady,
    bridgeKey,
    videoMountRef,
    toggleFullscreen,
    castActiveRef: cast.castActiveRef,
    controlsVisible: (chromeVisible || drawMode) && !pipMode,
    season,
    episode,
  });

  const contentAdvisory = useContentAdvisory(
    settings.contentAdvisoryToast,
    resolvedImdbId,
    activeSrc.url,
    playing,
  );

  const { hostSourceRef } = useHostSource({
    inRoom,
    isHost,
    hasStarted,
    src: activeSrc,
    liveUrl,
    liveStreamRef,
    snap,
    guestPickRef,
    publishState,
  });
  const guestHostSource =
    inRoom && !isHost && hostSourceMatchesMedia(hostSource, src.meta.id, src.episode ?? null)
      ? hostSource!.descriptor
      : null;
  const liveOverlay = useLiveChannelOverlay({
    src,
    replacePlayerSrc,
  });

  usePlaybackPresence({ src, snap, season, episode, liveGuideOpen: liveOverlay.open });
  useCastReturnPublish({
    casting: !!cast.castDevice,
    inRoom,
    isHost,
    src,
    snapRef,
    hostSourceRef,
    guestPickRef,
    publishState,
  });

  const { closePlayer, onStubEject } = usePlayerExit({
    src: activeSrc,
    season,
    episode,
    snapRef,
    bridgeRef,
    liveUrl,
    liveStreamRef,
    inRoom,
    isHost,
    instantPlay: settings.instantPlay,
    captureExitSnapshot,
    exitPip,
    castActiveRef: cast.castActiveRef,
    stopCast: cast.stopCast,
    publishState,
    notifyHostLeaving,
    clearInvite,
    exitPlayback,
    openPicker,
  });
  useEffect(() => {
    const onLocalBack = (e: Event) => {
      e.preventDefault();
      void closePlayer();
    };
    window.addEventListener("vayra:local-back", onLocalBack);
    return () => window.removeEventListener("vayra:local-back", onLocalBack);
  }, [closePlayer]);

  const [dvrOpen, setDvrOpen] = useState(false);
  const pickAnotherOrGuide = useCallback(() => {
    if (liveOverlay.isLive) {
      liveOverlay.setOpen(true);
    } else {
      pickAnother();
    }
  }, [liveOverlay, pickAnother]);

  const [episodePanelOpen, setEpisodePanelOpen] = useState(false);
  const { watchedFor } = usePlayerWatched({
    meta: src.meta,
    authKey,
    imdbId: resolvedImdbId,
    enabled: !!src.episode && (episodePanelOpen || !!adjacent.next),
  });
  const nextEpMask = spoilerMaskFor(settings, {
    watched: adjacent.next ? watchedFor(adjacent.next) : true,
    isNextUp: true,
  });
  const isSeriesPlayback = isEpisodic;
  useNextEpisodePrewarm({
    meta: src.meta,
    nextEp: adjacent.next,
    playing: activeSrc.streamRef,
    imdbId: resolvedImdbId ?? null,
    durationSec: snap.durationSec,
    enabled: canChangeEpisode && !!src.episode && !src.isLive,
  });

  const showHeaderWarning =
    activeSrc.notWebReady === true && engine === "html5" && (snap.status === "error" || snap.status === "loading");
  const [noAudioDismissed, setNoAudioDismissed] = useState(false);
  useEffect(() => {
    setNoAudioDismissed(false);
  }, [activeSrc.url]);
  const showNoAudioWarning =
    engine === "html5" &&
    snap.noAudio === true &&
    !noAudioDismissed &&
    !liveOverlay.isLive &&
    settings.playerEngine !== "auto";

  const { inRoomRef, isHostRef, initialSyncDoneRef } = useRoomSync({
    inRoom,
    isHost,
    hasStarted,
    setHasStarted,
    selfFrameReadyRef,
    roomSnapshot,
    clientId,
    src,
    snap,
    bridgeRef,
    hostSourceRef,
    guestPickRef,
    publishState,
    onIncomingState,
    onIncomingCommand,
    markReady,
    suppressOutgoingFor,
    setForeignNotice,
    cast: cast.sync,
  });

  const lobby = useLobbyGate({
    inRoom,
    isHost,
    hasStarted,
    setHasStarted,
    roomSnapshot,
    startRoom,
    suppressOutgoingFor,
    bridgeRef,
    initialSyncDoneRef,
    mediaKey: `${src.meta.id}|${src.episode?.season ?? ""}|${src.episode?.episode ?? ""}`,
  });

  const localContentKey = contentKeyOf(
    `${src.meta.id}|${src.episode?.season ?? ""}|${src.episode?.episode ?? ""}`,
  );
  const localContentKeyRef = useRef(localContentKey);
  localContentKeyRef.current = localContentKey;

  const { send: sendRemoteVeya } = useVeyaSync({
    inRoom: remoteVeyaActive,
    transport: remoteVeyaTransport,
    bridgeRef,
    clientId,
    getLocalPosition: () => snapRef.current.positionSec,
    getLocalContentKey: () => localContentKeyRef.current,
  });

  // Run the heartbeat on every active client; publishState no-ops on non-authority
  // devices (its internal isAuthorityClient gate). This way a lease-based host
  // transfer resumes heartbeating immediately from the new authority, without
  // waiting for the provider to refresh the room's hostId (VEYA-N2).
  useEffect(() => {
    if (!remoteVeyaActive || !remoteVeyaTransport) return;
    const publish = () => {
      const current = snapRef.current;
      if (current.status !== "playing" && current.status !== "paused" && current.status !== "ended") return;
      remoteVeyaTransport.publishState({
        rev: 0,
        playing: current.status === "playing",
        positionSec: Math.max(0, current.positionSec),
        rate: current.rate > 0 ? current.rate : 1,
        buffering: current.buffering,
        ended: current.status === "ended",
        anchorAtMs: Date.now(),
        updatedBy: clientId,
        hostClientId: clientId,
        contentKey: localContentKeyRef.current,
      });
    };
    publish();
    const id = window.setInterval(publish, 3000);
    return () => window.clearInterval(id);
  }, [remoteVeyaActive, remoteVeyaTransport, clientId, snapRef]);

  const delayScope = useMemo(
    () => ({ season, episode, edition: activeSrc.streamRef?.edition ?? null }),
    [season, episode, activeSrc.streamRef?.edition],
  );
  const contextualSubs = useContextualSubs({
    bridgeRef,
    snap,
    settings,
    isLive:
      !!activeSrc.meta.id?.startsWith("iptv:") ||
      (!!activeSrc.meta.type && !["movie", "series", "anime"].includes(String(activeSrc.meta.type).toLowerCase())),
    resetKey: `${activeSrc.url}|${src.meta.id}|${season ?? ""}|${episode ?? ""}`,
  });

  const { rememberSubChoice, cycleSubtitles, playPauseToggle, seekStep, seekTo } = usePlaybackControls({
    bridgeRef,
    snapRef,
    metaId: src.meta.id,
    inRoom,
    isHost,
    hasStarted,
    canControl,
    castDevice: cast.castDevice,
    startHost: lobby.startHost,
    togglePlayCast: cast.togglePlayCast,
    seekCast: cast.seekCast,
    sendCommand,
    remoteVeya: { active: remoteVeyaActive, send: sendRemoteVeya },
    onContextualSkipBack: contextualSubs.onSkipBack,
    onExplicitSubtitleChoice: contextualSubs.cancelTemporarySubs,
  });

  const textSync = useTextSync(bridgeRef.current, src.meta.id, delayScope);
  const handleEnterSync = useCallback(() => {
    void textSync.enter(activeSrc.url, activeSrc.headers);
  }, [textSync, activeSrc.url, activeSrc.headers]);

  const volumeIndicatorTimerRef = useRef<number | null>(null);
  const [volumeIndicator, setVolumeIndicator] = useState<VolumeIndicatorState>({
    visible: false,
    volume: snap.volume,
    muted: snap.muted,
  });
  const volumeHudEnabled = settings.playerVolumeHud;
  const showVolumeFeedback = useCallback(
    (volume: number, muted: boolean) => {
      if (!volumeHudEnabled) return;
      if (volumeIndicatorTimerRef.current != null) {
        window.clearTimeout(volumeIndicatorTimerRef.current);
      }
      setVolumeIndicator({ visible: true, volume, muted });
      volumeIndicatorTimerRef.current = window.setTimeout(() => {
        setVolumeIndicator((current) => ({ ...current, visible: false }));
        volumeIndicatorTimerRef.current = null;
      }, 1200);
    },
    [volumeHudEnabled],
  );
  useEffect(() => {
    return () => {
      if (volumeIndicatorTimerRef.current != null) {
        window.clearTimeout(volumeIndicatorTimerRef.current);
      }
    };
  }, []);

  const videoFill = useVideoFill(bridgeRef, activeSrc.url, playing);
  useLivePictureEq(bridgeRef, activeSrc.url);
  const anime4k = useAnime4k(bridgeRef, activeSrc.url, activeSrc, snap.videoWidth);
  const { holdSpeedActive, showStats } = usePlayerHotkeys({
    bridgeRef,
    snap,
    metaId: src.meta.id,
    delayScope,
    drawMode,
    setDrawMode,
    closePlayer,
    playPauseToggle,
    seekStep,
    seekTo,
    toggleFullscreen,
    togglePip: togglePipMode,
    fullscreen,
    cycleSubtitles,
    canChangeEpisode,
    adjacent,
    goToEpisode,
    toggleSwitcher: () => setSwitcherOpen((v) => !v),
    toggleEpisodePanel: () => setEpisodePanelOpen((v) => !v),
    liveOverlay,
    toggleDvr: () => setDvrOpen((v) => !v),
    sleep,
    toggleLuma: () => window.dispatchEvent(new Event(LUMA_OPEN_EVENT)),
    quickToolsEnabled,
    frameGrab,
    onToggleAnime4k: () => {
      if (!anime4k.available) {
        showSyncToast("error", t("Anime4K isn't set up yet. Turn it on in Settings under Anime."));
        return;
      }
      anime4k.setMode(anime4k.mode === "off" ? "auto" : "off");
    },
    onAnime4kOn: () => {
      if (!anime4k.available) {
        showSyncToast("error", t("Anime4K isn't set up yet. Turn it on in Settings under Anime."));
        return;
      }
      anime4k.setMode("auto");
    },
    onAnime4kOff: () => {
      anime4k.setMode("off");
    },
    gif,
    clip,
    videoFill,
    onVolumeFeedback: showVolumeFeedback,
  });
  useConnectHost({
    enabled: settings.connectEnabled && activeProfileIsPrimary() && luma.document.preferences.rememberActivity,
    src,
    snap,
    bridgeRef,
    playPauseToggle,
    seekStep,
    seekTo,
    closePlayer: () => void closePlayer(),
  });

  const { pendingResumeSec, acknowledgeResume, pendingSeekSec, clearPendingSeek, resumeBaseline } = useBridgeLoad({
    bridgeRef,
    inRoomRef,
    isHostRef,
    bridgeReady,
    bridgeKey,
    src,
    transcodedUrl,
    season,
    episode,
    authKey,
  });

  usePendingSeekApply({
    pendingSeekSec,
    clearPendingSeek,
    durationSec: snap.durationSec,
    bridgeRef,
    inRoomRef,
  });

  useStubDetection({ src: activeSrc, snap, onStub: onStubEject, instantPlay: settings.instantPlay });

  const isLiveLike =
    liveOverlay.isLive ||
    !!activeSrc.meta.id?.startsWith("iptv:") ||
    (!!activeSrc.meta.type && !["movie", "series", "anime"].includes(String(activeSrc.meta.type).toLowerCase()));
  const reloadLive = useCallback(() => {
    bridgeRef.current?.load({
      url: activeSrc.url,
      subtitles: activeSrc.subtitles,
      notWebReady: activeSrc.notWebReady,
      isLive: true,
      headers: activeSrc.headers,
    });
  }, [activeSrc.url, activeSrc.subtitles, activeSrc.notWebReady, activeSrc.headers]);

  useAutoEndExit({
    src,
    snap,
    nextEp: adjacent.next,
    canChangeEpisode,
    roomGuest,
    isLive: isLiveLike,
    suspend: queueOrSleepArmed && !isLiveLike,
    startedNearEndRef,
    reloadLive,
    closePlayer,
  });

  useQueueAdvance({
    src,
    snap,
    queue,
    isLive: isLiveLike,
    startedNearEndRef,
    authority: lumaAuthority,
    autoAdvance: luma.document.preferences.autoAdvance,
    suspended: sleepStopsAutoAdvance,
    openPicker,
    openPlayer,
  });

  useEffect(() => {
    if (!snap.rendered) return;
    const store = lumaStore();
    const pendingId = store.getSnapshot().pendingItemId;
    if (!pendingId) return;
    const pending = store.getSnapshot().document.queue.find((item) => item.id === pendingId);
    if (!pending) return;
    if (pending.ref.kind === "local-library") {
      const entryId = pending.ref.entryId;
      const local = readLocalLibrary().find((entry) => entry.id === entryId);
      if (local && isLocalUrl(src.url) && local.path === src.url) queueAcknowledgeStarted(pendingId);
      return;
    }
    const currentKey = lumaQueueKey(src.meta, src.episode);
    if (!currentKey) return;
    const pendingKey = `catalog:${pending.ref.metaId}${pending.ref.episode ? `:${pending.ref.episode.season}:${pending.ref.episode.episode}` : ""}`;
    if (pendingKey === currentKey) queueAcknowledgeStarted(pendingId);
  }, [snap.rendered, src.meta, src.episode, src.url]);

  const isLocalSrc = isLocalUrl(activeSrc.url);
  const cancelToPicker = useCallback(() => {
    if (isLocalSrc || src.meta.id?.startsWith("iptv:")) {
      void closePlayer();
      return;
    }
    bridgeRef.current?.destroy();
    bridgeRef.current = null;
    openPicker(src.meta, src.episode, { autoPlay: false });
  }, [bridgeRef, closePlayer, isLocalSrc, openPicker, src.episode, src.meta]);
  const streamPillVariant = useStreamPill({
    srcUrl: activeSrc.url,
    snap,
    pipMode,
    showWaiting,
    isLocalSrc,
    slowLoad,
    inRoom,
    streamCheckOpen,
  });

  const playStreamRef = liveStreamRef ?? src.streamRef;
  const playUrl = liveUrl ?? src.url;
  useTrickplay({
    url: playUrl,
    enabled: settings.seekPreviewEnabled,
    isLive: src.meta.id?.startsWith("iptv:") ?? false,
  });
  const adSegments = useAdSegments(
    src.meta.id,
    src.imdbId ?? null,
    playStreamRef,
    playUrl,
    withinAdWindow(src.meta) || settings.adSkipEnabled,
  );
  const skipSegments = useSkipSegments(
    src.meta,
    src.episode,
    snap.chapters,
    snap.durationSec,
    adSegments,
  );
  useEffect(() => {
    setSkipSegmentsView(skipSegments);
    return () => setSkipSegmentsView([]);
  }, [skipSegments]);
  const hasNextEpisodeNow = canChangeEpisode && !!adjacent.next;

  useMpvEmbed({ engine, settings });

  useSdrBoostGate({
    engine,
    hdrGamma: snap.hdrGamma,
    enabled: settings.mpvTweaks?.["inverse-tone-mapping"] === "yes",
  });

  const { requested: hdrStageRequested, confirmed: hdrStageActive } = useHdrStage({
    engine,
    embedActive,
    hdrGamma: snap.hdrGamma,
    playerHdrStage: settings.playerHdrStage,
    playerHdrToSdr: settings.playerHdrToSdr,
    onFallback: () => {
      if (hdrFallbackNoticeShown) return;
      hdrFallbackNoticeShown = true;
      showSyncToast(
        "error",
        t("For reliable HDR on this display, switch to True HDR, separate window in Settings."),
      );
    },
  });

  const { mpvEmbedWindowsActive, stageBg } = embedFlags(
    engine,
    embedActive,
    snap.videoWidth,
    snap.videoHeight,
  );
  const { loaderActive } = useEverPlayed({
    url: activeSrc.url,
    status: snap.status,
    durationSec: snap.durationSec,
    swappingEp,
    swapResolvingKey,
  });
  const [loaderShowing, setLoaderShowing] = useState(false);
  const showChrome = !loaderActive && !loaderShowing && (chromeVisible || drawMode);
  const liveShellSnap = cast.castDevice
    ? { ...snap, status: (cast.castPlaying ? "playing" : "paused") as typeof snap.status }
    : snap;
  if (showChrome) shellSnapRef.current = liveShellSnap;
  const shellSnap = showChrome ? liveShellSnap : shellSnapRef.current;
  const volumeRef = useRef(snap.volume);
  useEffect(() => {
    volumeRef.current = snap.volume;
  }, [snap.volume]);
  const onVolumeWheel = useCallback((deltaY: number) => {
    const dir = deltaY < 0 ? 1 : -1;
    const boost = !isKid && bridgeRef.current?.capabilities().engine === "mpv";
    const max = boost ? 6 : 1;
    const next = Math.min(max, Math.max(0, volumeRef.current + dir * 0.05));
    volumeRef.current = next;
    bridgeRef.current?.setVolume(next);
    bridgeRef.current?.setMuted(false);
    writePlayerVolume({ volume: next, muted: false });
    showVolumeFeedback(next, false);
  }, [showVolumeFeedback, isKid]);

  const soloMismatch = useMemo(() => {
    if (inRoom || isLiveLike || pendingResumeSec != null || snap.durationSec <= 0 || !liveUrl) return null;
    if (resumeBaseline) {
      return detectSoloEditionMismatch({
        resumedAtSec: resumeBaseline.resumedAtSec,
        currentDurationSec: snap.durationSec,
        savedDurationSec: resumeBaseline.savedDurationSec,
        savedEdition: resumeBaseline.savedEdition,
        currentEdition: playStreamRef?.edition ?? null,
        sameSource: resumeBaseline.sameSource,
      });
    }
    const remembered = readPlayback(src.meta.id, season, episode);
    if (!remembered || (remembered.previousDurationSec == null && remembered.previousEdition == null)) {
      return null;
    }
    return detectSoloEditionMismatch({
      resumedAtSec: snap.positionSec,
      currentDurationSec: snap.durationSec,
      savedDurationSec: remembered.previousDurationSec ?? null,
      savedEdition: remembered.previousEdition ?? null,
      currentEdition: playStreamRef?.edition ?? null,
      sameSource: false,
    });
  }, [inRoom, isLiveLike, pendingResumeSec, snap.durationSec, snap.positionSec, resumeBaseline, playStreamRef?.edition, src.meta.id, season, episode, liveUrl]);

  const contextualResume = useMemo(() => {
    if (inRoom || isLiveLike || pendingResumeSec != null || !resumeBaseline || soloMismatch) return null;
    const advice = evaluateContextualResume({
      resumedAtSec: resumeBaseline.resumedAtSec,
      lastPlayedAt: resumeBaseline.lastPlayedAt,
    });
    return advice.kind === "direct" ? null : advice;
  }, [inRoom, isLiveLike, pendingResumeSec, resumeBaseline, soloMismatch]);

  const alignedSceneTarget = useSceneContinuity({
    src: activeSrc,
    liveUrl,
    snap,
    isLiveLike,
    soloMismatch,
  });

  const overlayProps: PlayerOverlayLayersProps = {
    snap,
    engine,
    src: activeSrc,
    adStreamRef: playStreamRef,
    adUrl: playUrl,
    subShowInPip: settings.subShowInPip,
    subAssNative,
    showStats,
    holdSpeedActive,
    volumeIndicator,
    volumeHudPosition: settings.playerVolumeHudPosition,
    videoFillPill: videoFill.pill,
    cropMode: videoFill.mode,
    onCropMode: videoFill.setMode,
    anime4kMode: anime4k.mode,
    onAnime4kMode: anime4k.setMode,
    anime4kAvailable: anime4k.available,
    subDropToast: svpToast ?? subDropToast,
    pipMode,
    drawMode,
    cast,
    pickAnother,
    pickAnotherOrGuide,
    playPauseToggle,
    toggleFullscreen,
    onVolumeWheel,
    onVolumeFeedback: showVolumeFeedback,
    isLocalSrc,
    swappingEp,
    swapResolvingKey,
    swapError,
    closePlayer,
    cancelToPicker,
    nextSource,
    engineStats,
    setLoaderShowing,
    onLoaderRetry: () => {
      const b = bridgeRef.current;
      if (b) {
        void b.load({ url: activeSrc.url, subtitles: activeSrc.subtitles, notWebReady: activeSrc.notWebReady, isLive: activeSrc.meta.id?.startsWith("iptv:"), headers: activeSrc.headers });
      }
    },
    bridgeRef,
    strokes,
    hideOthersDrawings,
    clientId,
    selfName,
    selfColor,
    onDrawStart,
    onDrawPoint,
    onDrawEnd,
    clearStrokes,
    showWaiting,
    pendingResumeSec,
    pendingSeekSec,
    skipSegments,
    hasNextEpisode: hasNextEpisodeNow,
    hasNextEpDisplay: canChangeEpisode && !autoNextCancelled && !!adjacent.next,
    nextEp: canChangeEpisode && !autoNextCancelled ? adjacent.next : null,
    nextEpMask,
    pillsVisible: hasStarted || !inRoom,
    allowAutoSkip: !roomGuest,
    seekTo,
    goToEpisode,
    setAutoNextCancelled,
    showChrome,
    ab,
    frameGrabToast: frameGrab.toast,
    onScreenshot: () => frameGrab.trigger(),
    gif,
    clip,
    loaderActive,
    playerShellId: settings.playerShellId,
    shellSnap,
    snapRef,
    fullscreen,
    showDraw: inRoom && roomSnapshot.participants.length > 1 && !cast.castDevice,
    metaId: src.meta.id,
    setAnyMenuOpen,
    onSeekStep: seekStep,
    rememberSubChoice,
    togglePipMode,
    setDrawMode,
    wakeChrome,
    // A phone has no hover: a tap on the picture toggles the controls, not playback.
    touchTap: isMobileTauri() ? { start: tapStart, end: tapEnd, seek: seekStep } : undefined,
    swipeVolume: isMobileTauri() ? { read: systemVolume, write: setSystemVolume } : undefined,
    swipeBrightness: isMobileTauri() ? { read: screenBrightness, write: setScreenBrightness } : undefined,
    setHideOthersDrawings,
    canPickAnother: !liveOverlay.isLive || !inRoom || isHost,
    resolvedImdbId,
    contentAdvisory,
    tmdbKey: settings.tmdbKey ?? null,
    download: isLocalSrc ? undefined : download,
    liveOverlay,
    setDvrOpen,
    openDvr: liveOverlay.isLive ? () => setDvrOpen(true) : undefined,
    sleep,
    adjacentPrev: adjacent.prev,
    adjacentNext: adjacent.next,
    currentEpisode: adjacent.current ?? null,
    canChangeEpisode,
    inRoom,
    participants: roomSnapshot.participants,
    hostClientId: roomSnapshot.hostClientId,
    syncState: roomSnapshot.syncState,
    avatarsVisible: chromeVisible || !playing,
    presenceMap,
    participantLocations,
    now,
    avatarsCorner,
    avatarsHidden,
    chat,
    sendChat,
    chromeVisible,
    chatCorner,
    chatHidden,
    isHost,
    staleIds: lobby.staleIds,
    guestEscapeReady: lobby.guestEscapeReady,
    onStart: lobby.startHost,
    onPlayWithoutSync: lobby.playWithoutSync,
    guestHostSource,
    soloMismatch,
    alignedSceneTarget,
    contextualResume,
    liveUrl,
    currentInfoHash: playStreamRef?.infoHash ?? null,
    currentFileIdx: playStreamRef?.fileIdx ?? null,
    currentRef: playStreamRef ?? null,
    switcherOpen,
    foreignNotice,
    onDismissForeign: () => setForeignNotice(null),
    streamPillVariant,
    mpvEmbedWindowsActive,
    setStreamCheckOpen,
    dvrOpen,
    setSwitcherOpen,
    onSwitchStream,
    debridSlugs: debrids.map((d) => d.slug),
    isSeriesPlayback,
    episodePanelOpen,
    setEpisodePanelOpen,
    upNextButtonVisible:
      isSeriesPlayback && chromeVisible && !episodePanelOpen && !switcherOpen && !pipMode && !drawMode && !episodesHidden && !roomGuest,
    episodesCorner,
    episodesHidden,
    roomGuest,
    onHostAdvance: broadcastEpisode,
    watchedFor,
    acknowledgeResume,
    showHeaderWarning: showHeaderWarning && !streamPillVariant,
    showNoAudioWarning,
    onUseMpv: () => update({ playerEngine: "mpv" }),
    onDismissNoAudio: () => setNoAudioDismissed(true),
    // Text-sync props (preserved from fork)
    onEnterSync: handleEnterSync,
    syncMode: textSync.syncMode,
    syncApi: textSync,
    syncToast,
    onSyncPlayPause: playPauseToggle,
  };
  return (
    <main
      ref={stageRef}
      data-vayra-player
      dir="ltr"
      className={`fixed inset-0 z-[100] overflow-hidden ${stageBg}`}
      style={{
        ...cursorStyle,
        ...(isLightAppTheme ? PLAYER_CINEMA_TOKENS : undefined),
      }}
      // A tap synthesises mouse moves, which would bring back controls the tap just hid.
      onMouseMove={isMobileTauri() ? undefined : wakeChrome}
      onMouseEnter={isMobileTauri() ? undefined : wakeChrome}
    >
      <div
        ref={videoMountRef}
        className="absolute inset-0"
        onClick={(e) => {
          if (e.target !== e.currentTarget) return;
          if (drawMode || pipMode) return;
          const resuming = snap.status !== "playing";
          playPauseToggle();
          if (resuming) hideForResume();
        }}
      />
      {!hdrStageActive && <PlayerOverlayLayers {...overlayProps} />}
      {remoteVaraRoom && (chromeVisible || syncDrawerOpen) && !pipMode ? (
        <div className="pointer-events-none absolute left-1/2 top-4 z-[130] -translate-x-1/2">
          <VaraStatusPill
            syncActive={remoteVeyaActive}
            isHost={remoteVaraRoom.hostId === vayraUser?.id}
            memberCount={remoteVaraRoom.members.length}
            drawerOpen={syncDrawerOpen}
            onToggleDrawer={() => setSyncDrawerOpen((open) => !open)}
          />
        </div>
      ) : null}
      {remoteVaraRoom && syncDrawerOpen && !pipMode ? (
        <SyncDrawer
          room={remoteVaraRoom}
          currentUserId={vayraUser?.id ?? null}
          syncActive={remoteVeyaActive}
          onClose={() => setSyncDrawerOpen(false)}
          onCopyInviteLink={async () => {
            if (!remoteVaraRepo) return false;
            try {
              const link = await remoteVaraRepo.createLink(remoteVaraRoom.id);
              return await copyText(link.url);
            } catch {
              return false;
            }
          }}
          onClaimHost={async () => {
            if (!remoteVaraRepo) return;
            await remoteVaraRepo.claimHost(remoteVaraRoom.id);
            await refreshRemoteVara();
          }}
          onTransferHost={async (targetUserId) => {
            if (!remoteVaraRepo) return;
            await remoteVaraRepo.transferHost(remoteVaraRoom.id, targetUserId);
            await refreshRemoteVara();
          }}
          onForceResync={() => {
            if (remoteVeyaTransport) {
              remoteVeyaTransport.leave(remoteVaraRoom.id);
              remoteVeyaTransport.join(remoteVaraRoom.id);
            }
            void refreshRemoteVara();
          }}
          onLeaveRoom={() => {
            setSyncDrawerOpen(false);
            void leaveRemoteVara();
          }}
        />
      ) : null}
      {sourceError && (
        <SourceErrorCard
          error={sourceError}
          onChoose={() => {
            clearSourceError();
            if (hasStarted) {
              pickAnotherOrGuide();
            } else {
              openPicker(src.meta, src.episode, { autoPlay: false });
            }
          }}
          onRetry={() => {
            clearSourceError();
            const b = bridgeRef.current;
            if (b) {
              const resumeAt = lastGoodPosRef.current;
              void b.load({
                url: activeSrc.url,
                subtitles: activeSrc.subtitles,
                notWebReady: activeSrc.notWebReady,
                isLive: isLiveLike,
                headers: activeSrc.headers,
                startAtSec: resumeAt > 5 ? resumeAt : undefined,
              });
              void b.play().catch(() => {});
            } else {
              openPicker(src.meta, src.episode, { autoPlay: true, resume: src.resume });
            }
          }}
          onBack={() => {
            clearSourceError();
            void closePlayer();
          }}
        />
      )}
      <PlayerShortcutsSheet />
      <LeaveConfirmModal />
      <HdrStageBridge
        active={hdrStageRequested}
        payload={{
          snap,
          src: activeSrc,
          shellId: settings.playerShellId,
          engine,
          visible: showChrome,
          fullscreen,
          resolvedImdbId,
          tmdbKey: settings.tmdbKey ?? null,
          canChangeEpisode,
          hasPrevEp: canChangeEpisode && !!adjacent.prev,
          hasNextEp: canChangeEpisode && !!adjacent.next,
          pipMode,
        }}
        handlers={{
          playPause: playPauseToggle,
          fullscreen: toggleFullscreen,
          seek: seekTo,
          seekStep,
          rememberSub: rememberSubChoice,
          pip: togglePipMode,
          cast: () => cast.openCastMenu(null),
          back: closePlayer,
          prevEp: () => goToEpisode(adjacent.prev),
          nextEp: () => {
            if (queue.length > 0 && lumaAuthority === "solo") {
              const next = queueBeginNext(lumaAuthority);
              if (next.ok) {
                const resolved = resolveLumaPlaybackTarget(next.value);
                if (!resolved.ok) {
                  queueRejectStart(resolved.message);
                  return;
                }
                if (resolved.target.kind === "player") openPlayer(resolved.target.src);
                else openPicker(resolved.target.meta, resolved.target.episode, { autoPlay: true, resume: true });
                return;
              }
            }
            goToEpisode(adjacent.next);
          },
          pickAnother: pickAnotherOrGuide,
          screenshot: () => frameGrab.trigger(),
          menuOpen: setAnyMenuOpen,
          activity: wakeChrome,
        }}
      />
    </main>
  );
}

const PLAYER_CINEMA_TOKENS = {
  "--color-canvas": "#0c141b",
  "--color-surface": "#111f2c",
  "--color-elevated": "#182b3e",
  "--color-raised": "#26333d",
  "--color-ink": "#ffffff",
  "--color-ink-muted": "#bfd0df",
  "--color-ink-subtle": "#a4b8ca",
  "--color-edge": "rgb(180 205 228 / 0.22)",
  "--color-edge-soft": "rgb(180 205 228 / 0.11)",
  "--color-accent": "#ffffff",
  "--color-accent-soft": "rgb(255 255 255 / 0.14)",
  "--color-danger": "#f87171",
  colorScheme: "dark",
} as React.CSSProperties;
