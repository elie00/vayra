import { useCallback, useEffect, useState, type RefObject } from "react";
import {
  guessContentType,
  type CastDeviceInfo,
  type CastSubInfo,
  type CastSubStyle,
} from "@/lib/cast";
import type { PlayerBridge, PlayerSnapshot, TrackInfo } from "@/lib/player/bridge";
import { getPlaybackPosition } from "@/lib/player/playback-clock";
import type { Settings } from "@/lib/settings";
import type { PlayerSrc } from "@/lib/view";
import { pickCastTranscodeProfile, resolveCompatibleCastUrl } from "../cast-resolve";
import type { useCastSession } from "./use-cast-session";

type CastSession = ReturnType<typeof useCastSession>;

function subFormatFromTrack(track: TrackInfo): CastSubInfo["format"] {
  const codec = (track.codec ?? "").toLowerCase();
  const source = `${codec} ${(track.externalFilename ?? track.url ?? "").toLowerCase()}`;
  if (source.includes("ass") || source.includes("ssa")) return "ass";
  if (source.includes("vtt") || source.includes("webvtt")) return "vtt";
  return "srt";
}

function buildCastSub(tracks: TrackInfo[], delaySec: number): CastSubInfo | null {
  const selected = tracks.find((t) => t.selected);
  if (!selected) return null;
  const safeDelay = Number.isFinite(delaySec) ? delaySec : 0;
  if (selected.external) {
    const url = selected.externalFilename || selected.url;
    if (!url) return null;
    return {
      kind: "external",
      url,
      format: subFormatFromTrack(selected),
      off: false,
      delay_sec: safeDelay,
    };
  }
  const embeddedIndex = tracks.filter((t) => !t.external).indexOf(selected);
  if (embeddedIndex < 0) return null;
  return { kind: "embedded", src_index: embeddedIndex, off: false, delay_sec: safeDelay };
}

function selectedAudioIndex(tracks: TrackInfo[]): number | undefined {
  const embedded = tracks.filter((t) => !t.external);
  const idx = embedded.findIndex((t) => t.selected);
  return idx >= 0 ? idx : undefined;
}

export function buildCastSubStyle(s: Settings): CastSubStyle {
  return {
    font_size: s.castSubFontSize,
    font_color: s.castSubFontColor,
    border_color: s.castSubBorderColor,
    border_size: s.castSubBorderSize,
    margin_y: s.castSubMarginY,
    align_x: s.subAlignX,
  };
}

export function useCastPick(params: {
  src: PlayerSrc;
  snapRef: RefObject<PlayerSnapshot>;
  bridgeRef: RefObject<PlayerBridge | null>;
  settings: Settings;
  burnSubsOnTv: boolean;
  closeCastMenu: () => void;
  pickCastDevice: CastSession["pickCastDevice"];
  setCastErrorInfo: CastSession["setCastErrorInfo"];
}) {
  const { src, snapRef, bridgeRef, settings, burnSubsOnTv, closeCastMenu, pickCastDevice, setCastErrorInfo } =
    params;
  const [castIncompatError, setCastIncompatError] = useState<string | null>(null);
  const [castTranscoding, setCastTranscoding] = useState(false);

  useEffect(() => {
    if (!castIncompatError) return;
    const t = window.setTimeout(() => setCastIncompatError(null), 8000);
    return () => window.clearTimeout(t);
  }, [castIncompatError]);

  const onPickDevice = useCallback(
    async (device: CastDeviceInfo) => {
      if (device.audio_only) {
        setCastIncompatError(
          `${device.name} is an audio-only device. VAYRA can't transcode video to audio yet, so this device can only stream audio files. Pick a TV, Chromecast, or display-equipped device to stream video.`,
        );
        closeCastMenu();
        return;
      }
      const snap = snapRef.current;
      const resolved = await resolveCompatibleCastUrl(src, device, {
        width: snap.videoWidth,
        height: snap.videoHeight,
      });
      if (resolved.kind === "needs-ffmpeg") {
        const installCmd = navigator.userAgent.includes("Mac")
          ? "brew install ffmpeg"
          : navigator.userAgent.includes("Linux")
            ? "sudo apt install ffmpeg"
            : "winget install Gyan.FFmpeg";
        setCastErrorInfo({
          title: "Install ffmpeg",
          message: `${resolved.caps.label} can't decode this stream natively (${resolved.reasons.join(", ")}). VAYRA uses ffmpeg to convert it into a format your TV understands.`,
          steps: [
            `Open a terminal and run: ${installCmd}`,
            "Restart VAYRA after the install completes.",
            "Open the cast menu and try this device again.",
          ],
          deviceName: device.name,
        });
        closeCastMenu();
        return;
      }
      if (resolved.kind === "transcode") {
        console.info(
          `[cast] transcoding for ${resolved.caps.label}: ${resolved.reasons.join(", ")}`,
        );
      }
      const isLiveIptv = src.meta.id?.startsWith("iptv:") ?? false;
      const audioTrackIndex = selectedAudioIndex(snap.audioTracks);
      const burnSub = burnSubsOnTv ? buildCastSub(snap.subtitleTracks, snap.subDelaySec) : null;
      const forceTranscode =
        resolved.kind === "transcode" ||
        isLiveIptv ||
        burnSub != null ||
        (audioTrackIndex != null && audioTrackIndex > 0);
      // Keep the device-tuned profile for transcodes (4K/HEVC/bitrate) instead
      // of flattening to a universal 1080p H.264 profile; fall back only for
      // forced transcodes that carry no device profile (IPTV, burn-in subs, audio track selection).
      const profile = pickCastTranscodeProfile(resolved, { forceTranscode });
      setCastTranscoding(forceTranscode);
      await pickCastDevice(
        device,
        {
          url: resolved.url,
          title: src.title,
          poster: src.meta.poster ?? undefined,
          contentType: forceTranscode
            ? "application/x-mpegURL"
            : guessContentType(resolved.url, src.streamRef?.title ?? src.title),
          startTimeSec: isLiveIptv ? 0 : getPlaybackPosition(),
          headers: isLiveIptv
            ? { ...(src.headers ?? {}), "user-agent": "VLC/3.0.20 LibVLC/3.0.20" }
            : src.headers,
          transcode: forceTranscode,
          profile,
          subtitle: burnSub,
          subStyle: burnSub ? buildCastSubStyle(settings) : null,
          audioTrackIndex: audioTrackIndex ?? null,
        },
        () => bridgeRef.current?.pause(),
      );
    },
    [src, snapRef, bridgeRef, settings, burnSubsOnTv, closeCastMenu, pickCastDevice, setCastErrorInfo],
  );

  return { castIncompatError, setCastIncompatError, castTranscoding, setCastTranscoding, onPickDevice };
}
