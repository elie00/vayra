import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  castLoad,
  castPause,
  castPlay,
  castSeek,
  castStatus,
  castStop,
  type CastDeviceInfo,
  type CastSubInfo,
  type CastSubStyle,
  type TranscodeProfile,
} from "@/lib/cast";
import { resetCastCorrection, setCastCorrection } from "@/lib/player/cast-interp";
import type { PlayerBridge } from "@/lib/player/bridge";
import type { CastErrorInfo } from "../cast-error-modal";
import { startSerializedPoll } from "./serialized-poll";

type LoadParams = {
  host: string;
  port: number;
  url: string;
  title: string;
  poster?: string;
  contentType?: string;
  startTimeSec?: number;
  headers?: Record<string, string>;
  transcode?: boolean;
  profile?: TranscodeProfile;
  subtitle?: CastSubInfo | null;
  subStyle?: CastSubStyle | null;
  audioTrackIndex?: number | null;
};

function buildActionableCastError(
  err: string,
  deviceName: string,
  deviceKind: CastDeviceInfo["kind"],
): CastErrorInfo | null {
  if (deviceKind === "roku" && /ROKU_ECP_BLOCKED|control by mobile apps|network access/i.test(err)) {
    return {
      title: "Enable Roku Network Access",
      message:
        "Your Roku is set to block control requests from apps on your network, so VAYRA can't reach it. This is a one-time setting on the Roku.",
      steps: [
        "On your Roku remote, press Home.",
        "Open Settings, then System, then Advanced system settings.",
        'Select "Control by mobile apps" and set Network access to "Default".',
        "Come back to VAYRA and try casting again.",
      ],
      deviceName,
    };
  }
  if (deviceKind === "roku" && /ROKU_ECP_NOT_FOUND/i.test(err)) {
    return {
      title: "Couldn't reach this Roku",
      message:
        "VAYRA found something at this address that looked like a Roku, but it didn't respond like one. The device may be offline or another product picked up the same broadcast.",
      steps: [
        "Make sure the Roku is powered on and on the same Wi-Fi as your computer.",
        "Close the cast menu and reopen it to rescan the network.",
        "If multiple Rokus appear, pick the one matching your TV's name.",
      ],
      deviceName,
    };
  }
  if (deviceKind === "roku" && /ROKU_MEDIA_ASSISTANT_MISSING|media assistant/i.test(err)) {
    return {
      title: "Install Media Assistant",
      message:
        "Roku changed its OS to block the built-in Media Player from accepting video from other apps. Media Assistant is a free channel built to take over that job. One-time install on your Roku and casting works.",
      steps: [
        "On your Roku, open Streaming Channels from the home screen.",
        'Search for "Media Assistant" (channel ID 782875, free).',
        "Install it.",
        "Come back to VAYRA and try casting again.",
      ],
      deviceName,
    };
  }
  if (/ffmpeg/i.test(err)) {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const installCmd = /Mac/.test(ua)
      ? "brew install ffmpeg"
      : /Linux/.test(ua)
        ? "sudo apt install ffmpeg"
        : "winget install Gyan.FFmpeg";
    return {
      title: "Install ffmpeg",
      message:
        "VAYRA uses ffmpeg to convert streams into formats TVs can play. It's a one-time install and VAYRA will pick it up automatically.",
      steps: [
        `Open a terminal and run: ${installCmd}`,
        "Restart VAYRA after the install completes.",
        "Open the cast menu and try this device again.",
      ],
      deviceName,
    };
  }
  return null;
}

export function useCastSession(bridgeRef?: RefObject<PlayerBridge | null>) {
  const [castMenuOpen, setCastMenuOpen] = useState(false);
  const [castMenuAnchor, setCastMenuAnchor] = useState<{ right: number; bottom: number } | null>(null);
  const [castDevice, setCastDevice] = useState<CastDeviceInfo | null>(null);
  const [pendingCastDevice, setPendingCastDevice] = useState<CastDeviceInfo | null>(null);
  const [castError, setCastError] = useState<string | null>(null);
  const [castErrorInfo, setCastErrorInfo] = useState<CastErrorInfo | null>(null);
  const [castPlaying, setCastPlaying] = useState<boolean>(true);
  const [burnSubsOnTv, setBurnSubsOnTv] = useState<boolean>(true);
  const lastCastPositionRef = useRef<number>(0);
  const castStartTargetRef = useRef<number>(0);
  const castSeekConfirmedRef = useRef<boolean>(false);
  const castDeviceRef = useRef<CastDeviceInfo | null>(null);
  castDeviceRef.current = castDevice;
  const castActiveRef = useRef<boolean>(false);
  castActiveRef.current = castDevice != null;
  // True from the moment a device is picked (pending) through active connection.
  // Used to SUSPEND local sync during the async connect window, before the cast
  // device is ready to be driven (castActiveRef still false) — CAST-1.
  const castEngagedRef = useRef<boolean>(false);
  castEngagedRef.current = castDevice != null || pendingCastDevice != null;
  const castPlayingRef = useRef<boolean>(true);
  // Load sent to the device, replayed with a new style when the TV subtitles change.
  const lastLoadRef = useRef<{ device: CastDeviceInfo; params: Omit<LoadParams, "host" | "port"> } | null>(null);
  // Style of the subtitles burned into the cast, null when none are.
  const [castSubStyleKey, setCastSubStyleKey] = useState<string | null>(null);
  const [castRestyling, setCastRestyling] = useState(false);

  useEffect(() => {
    return () => {
      lastLoadRef.current = null;
      if (castDeviceRef.current) void castStop();
    };
  }, []);

  const openCastMenu = useCallback((anchor: { right: number; bottom: number } | null) => {
    setCastMenuAnchor(anchor);
    setCastMenuOpen(true);
  }, []);

  const closeCastMenu = useCallback(() => setCastMenuOpen(false), []);

  const pickCastDevice = useCallback(
    async (device: CastDeviceInfo, params: Omit<LoadParams, "host" | "port">, beforeLoad?: () => void) => {
      setCastMenuOpen(false);
      setCastError(null);
      setPendingCastDevice(device);
      beforeLoad?.();
      const startTarget = params.startTimeSec ?? 0;
      lastCastPositionRef.current = startTarget;
      castStartTargetRef.current = startTarget;
      castSeekConfirmedRef.current = startTarget <= 1;
      const res = await castLoad({
        host: device.host,
        port: device.port,
        kind: device.kind,
        controlUrl: device.control_url,
        ...params,
      });
      if (res.ok) {
        lastLoadRef.current = { device, params };
        setCastSubStyleKey(params.subtitle && params.subStyle ? JSON.stringify(params.subStyle) : null);
        setCastDevice(device);
        setPendingCastDevice(null);
      } else {
        setPendingCastDevice(null);
        const err = res.error ?? `Could not cast to ${device.name}.`;
        console.error("[cast] load failed", device.kind, device.name, err);
        const actionable = buildActionableCastError(err, device.name, device.kind);
        if (actionable) {
          setCastErrorInfo(actionable);
        } else {
          setCastError(err);
          setTimeout(() => setCastError(null), 8000);
          bridgeRef?.current?.play().catch(() => {});
        }
      }
    },
    [bridgeRef],
  );

  useEffect(() => {
    if (!castDevice) {
      setCastPlaying(true);
      resetCastCorrection();
      return;
    }
    let cancelled = false;
    let recovered = false;
    let consecutiveFailures = 0;
    let consecutiveIdle = 0;
    let hadActivePlayback = false;
    const DISCONNECT_FAIL_THRESHOLD = 3;
    const IDLE_END_THRESHOLD = 3;

    const formatClock = (sec: number): string => {
      const total = Math.max(0, Math.floor(sec));
      const h = Math.floor(total / 3600);
      const m = Math.floor((total % 3600) / 60);
      const s = total % 60;
      const pad = (n: number) => String(n).padStart(2, "0");
      return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
    };

    const recoverFromDisconnect = (reason: "lost" | "stopped") => {
      if (recovered || cancelled) return;
      recovered = true;
      cancelled = true;
      const recoveredPos = lastCastPositionRef.current;
      const deviceName = castDevice.name;
      resetCastCorrection();
      castPlayingRef.current = false;
      setCastPlaying(false);
      lastLoadRef.current = null;
      setCastSubStyleKey(null);
      setCastDevice(null);
      void castStop().catch(() => {});
      const bridge = bridgeRef?.current;
      if (bridge && recoveredPos > 1) {
        bridge.seek(recoveredPos);
      }
      const at = recoveredPos > 1 ? ` at ${formatClock(recoveredPos)}` : "";
      const notice =
        reason === "lost"
          ? `${deviceName} disconnected. Ready to resume here${at}.`
          : `Playback ended on ${deviceName}. Ready to resume here${at}.`;
      setCastError(notice);
      window.setTimeout(() => {
        setCastError((prev) => (prev === notice ? null : prev));
      }, 8000);
    };

    const tick = async () => {
      const s = await castStatus().catch(() => null);
      if (cancelled || recovered) return;
      if (!s || !s.connected) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= DISCONNECT_FAIL_THRESHOLD) {
          recoverFromDisconnect("lost");
        }
        return;
      }
      consecutiveFailures = 0;

      if (s.player_state === "PLAYING") {
        hadActivePlayback = true;
        consecutiveIdle = 0;
        castPlayingRef.current = true;
        setCastPlaying(true);
      } else if (s.player_state === "PAUSED") {
        hadActivePlayback = true;
        consecutiveIdle = 0;
        castPlayingRef.current = false;
        setCastPlaying(false);
      } else if (s.player_state === "BUFFERING") {
        hadActivePlayback = true;
        consecutiveIdle = 0;
        castPlayingRef.current = true;
        setCastPlaying(true);
      } else if (
        hadActivePlayback &&
        (s.player_state === "IDLE" || s.player_state === "STOPPED")
      ) {
        consecutiveIdle += 1;
        if (consecutiveIdle >= IDLE_END_THRESHOLD) {
          recoverFromDisconnect("stopped");
        }
        return;
      }
      if (!castSeekConfirmedRef.current) {
        if (s.position_sec >= castStartTargetRef.current - 5) {
          castSeekConfirmedRef.current = true;
        } else {
          return;
        }
      }
      if (s.position_sec > 0) {
        lastCastPositionRef.current = s.position_sec;
        // Route the confirmed position through the ref-based cast store instead
        // of React state: only the cast session bar re-renders, not the whole
        // player subtree. The store advances smoothly between these ticks.
        setCastCorrection(s.position_sec, castPlayingRef.current);
      }
    };
    // Serialized loop (next poll 1s after the previous one *finishes*), so a
    // slow cast_status — e.g. a Chromecast that reconnects each request — can't
    // let ticks pile up into concurrent connections.
    const stop = startSerializedPoll(tick, 1000);
    return () => {
      cancelled = true;
      stop();
    };
  }, [castDevice, bridgeRef]);

  useEffect(() => {
    if (!castDevice) return;
    bridgeRef?.current?.pause();
  }, [castDevice, bridgeRef]);

  const togglePlayCast = useCallback(async () => {
    if (castPlayingRef.current) {
      castPlayingRef.current = false;
      setCastPlaying(false);
      setCastCorrection(lastCastPositionRef.current, false);
      await castPause();
    } else {
      castPlayingRef.current = true;
      setCastPlaying(true);
      setCastCorrection(lastCastPositionRef.current, true);
      await castPlay();
    }
  }, []);

  const playCast = useCallback(async () => {
    castPlayingRef.current = true;
    setCastCorrection(lastCastPositionRef.current, true);
    await castPlay();
  }, []);

  const pauseCast = useCallback(async () => {
    castPlayingRef.current = false;
    setCastCorrection(lastCastPositionRef.current, false);
    await castPause();
  }, []);

  const getCastPosition = useCallback(() => lastCastPositionRef.current, []);
  const isCastPlaying = useCallback(() => castPlayingRef.current, []);

  const stopCast = useCallback(async () => {
    const finalPos = lastCastPositionRef.current;
    lastLoadRef.current = null;
    setCastSubStyleKey(null);
    await castStop();
    setCastDevice(null);
    const bridge = bridgeRef?.current;
    if (bridge && finalPos > 1) {
      bridge.seek(finalPos);
    }
  }, [bridgeRef]);

  const seekCast = useCallback(async (sec: number) => {
    lastCastPositionRef.current = sec;
    castStartTargetRef.current = sec;
    castSeekConfirmedRef.current = true;
    // Explicit user seek: allow the displayed second to move backwards.
    setCastCorrection(sec, castPlayingRef.current, true);
    await castSeek(sec);
  }, []);

  // Burned-in subtitles can't change on a running stream: reload the cast from
  // where the TV is, with the new style.
  const restyleCast = useCallback(async (subStyle: CastSubStyle) => {
    const last = lastLoadRef.current;
    if (!last?.params.subtitle) return;
    const key = JSON.stringify(subStyle);
    if (key === JSON.stringify(last.params.subStyle)) return;
    const startTimeSec = lastCastPositionRef.current;
    const params = { ...last.params, subStyle, startTimeSec };
    // Recorded before the load, so a failed reload isn't retried in a loop.
    lastLoadRef.current = { device: last.device, params };
    setCastSubStyleKey(key);
    castStartTargetRef.current = startTimeSec;
    castSeekConfirmedRef.current = startTimeSec <= 1;
    setCastRestyling(true);
    const res = await castLoad({
      host: last.device.host,
      port: last.device.port,
      kind: last.device.kind,
      controlUrl: last.device.control_url,
      ...params,
    });
    setCastRestyling(false);
    // Stopped while reloading: don't leave the reloaded stream playing.
    if (lastLoadRef.current == null) {
      void castStop();
      return;
    }
    if (!res.ok) {
      console.error("[cast] restyle reload failed", last.device.kind, last.device.name, res.error);
      setCastError(res.error ?? `Could not cast to ${last.device.name}.`);
      setTimeout(() => setCastError(null), 8000);
    }
  }, []);

  const dismissCastErrorInfo = useCallback(() => {
    setCastErrorInfo(null);
    if (!castDeviceRef.current) bridgeRef?.current?.play().catch(() => {});
  }, [bridgeRef]);

  return {
    castMenuOpen,
    castMenuAnchor,
    castDevice,
    pendingCastDevice,
    castError,
    castErrorInfo,
    setCastErrorInfo,
    dismissCastErrorInfo,
    castPlaying,
    burnSubsOnTv,
    setBurnSubsOnTv,
    castSubStyleKey,
    castRestyling,
    restyleCast,
    openCastMenu,
    closeCastMenu,
    pickCastDevice,
    togglePlayCast,
    stopCast,
    seekCast,
    castActiveRef,
    castEngagedRef,
    playCast,
    pauseCast,
    getCastPosition,
    isCastPlaying,
  };
}
