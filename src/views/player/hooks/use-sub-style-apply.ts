import { useEffect, useRef, type RefObject } from "react";
import { isLinuxDesktop, isMacDesktop } from "@/lib/platform";
import type { PlayerBridge, SubtitleStyle } from "@/lib/player/bridge";
import { applyMotionInterp } from "@/lib/player/motion-interp";
import { applyRtxHdr } from "@/lib/player/rtx-hdr";
import { applySubPositionForControls, applySubStyle } from "@/lib/player/sub-style";
import type { useSettings } from "@/lib/settings";

function argbHex(hex: string, opacity: number): string {
  const rgb = hex.startsWith("#") && hex.length === 7 ? hex.slice(1).toUpperCase() : "FFFFFF";
  const clamped = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
  const alpha = Math.round(clamped * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `#${alpha}${rgb}`;
}

export function buildExoSubtitleStyle(settings: ReturnType<typeof useSettings>["settings"]): SubtitleStyle {
  const opacity = Number.isFinite(settings.subOpacity) ? Math.max(0.1, Math.min(1, settings.subOpacity)) : 1;
  const boxOpacity = Number.isFinite(settings.subBoxOpacity) ? Math.max(0, Math.min(1, settings.subBoxOpacity)) : 0.6;
  const isBox = settings.subStyle === "box";
  const edge: SubtitleStyle["edge"] =
    settings.subStyle === "outline" ? "outline" : settings.subStyle === "shadow" ? "shadow" : "none";
  const rawSize = Number(settings.subFontSize) || 32;
  const sizeFraction = Math.max(0.03, Math.min(0.14, (rawSize / 32) * 0.0533));
  return {
    fgColor: argbHex(settings.subFontColor || "#FFFFFF", opacity),
    bgColor: isBox ? argbHex(settings.subBoxColor || "#000000", boxOpacity * opacity) : "#00000000",
    edge,
    sizeFraction,
  };
}

export function useSubStyleApply(params: {
  engine: "html5" | "mpv" | "exo";
  bridgeRef?: RefObject<PlayerBridge | null>;
  settings: ReturnType<typeof useSettings>["settings"];
  assNativeActive: boolean;
  imageNativeActive: boolean;
  controlsVisible?: boolean;
  bridgeReady: boolean;
  mediaReady: boolean;
  bridgeKey: string | number;
}) {
  const {
    engine,
    bridgeRef,
    settings,
    assNativeActive,
    imageNativeActive,
    controlsVisible = false,
    bridgeReady,
    mediaReady,
    bridgeKey,
  } = params;

  const controlsVisibleRef = useRef(controlsVisible);
  controlsVisibleRef.current = controlsVisible;

  useEffect(() => {
    if (!bridgeReady || !mediaReady) return;
    if (engine === "exo") {
      bridgeRef?.current?.setSubStyle?.(buildExoSubtitleStyle(settings));
      return;
    }
    if (engine !== "mpv") return;
    void applySubStyle(settings, {
      assNativeActive,
      imageNativeActive,
      controlsVisible: controlsVisibleRef.current,
    });
  }, [engine, bridgeRef, bridgeReady, mediaReady, bridgeKey, assNativeActive, imageNativeActive, settings.subFontSize, settings.subFontColor, settings.subBorderColor, settings.subBorderSize, settings.subMarginY, settings.subAlignX, settings.subAssOverride, settings.subStyle, settings.subFontFamily, settings.subLineSpacing, settings.subOpacity, settings.subBoxOpacity, settings.subBoxColor, settings.subBold, settings]);

  useEffect(() => {
    if (engine !== "mpv") return;
    if (!bridgeReady) return;
    if (!mediaReady) return;
    void applySubPositionForControls(settings, {
      assNativeActive,
      imageNativeActive,
      controlsVisible,
    });
  }, [engine, bridgeReady, mediaReady, bridgeKey, assNativeActive, imageNativeActive, controlsVisible, settings.subMarginY, settings.subAssOverride, settings]);

  useEffect(() => {
    if (engine !== "mpv") return;
    if ((isMacDesktop() || isLinuxDesktop()) && settings.playerMpvEmbed) return;
    if (!bridgeReady) return;
    const svpActive = settings.playerSvp && !!settings.svpVpyPath;
    void applyMotionInterp(settings.playerMotionInterp && !svpActive);
    void applyRtxHdr(settings.playerRtxHdr, svpActive);
  }, [
    engine,
    bridgeReady,
    bridgeKey,
    settings.playerMpvEmbed,
    settings.playerMotionInterp,
    settings.playerRtxHdr,
    settings.playerSvp,
    settings.svpVpyPath,
  ]);
}
