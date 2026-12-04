import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { isMobileTauri } from "@/lib/platform";
import { getSeekHovering, subscribeSeekHovering } from "@/lib/player/playback-clock";
import { CHROME_HIDE_MS_PAUSED, CHROME_HIDE_MS_PLAYING, CHROME_HIDE_MS_RESUME } from "../player-utils";

const UI_SCALE_ACTIVITY_EVENT = "vayra:ui-scale-activity";
const UI_SCALE_RESIZE_HOLD_MS = 700;

export function useChromeVisibility(params: {
  playing: boolean;
  drawMode: boolean;
  pipMode: boolean;
  setChromeHidden: (hidden: boolean) => void;
  keyboardPauseShowsControls: boolean;
}) {
  const { playing, drawMode, pipMode, setChromeHidden, keyboardPauseShowsControls } = params;
  const [chromeVisible, setChromeVisible] = useState(false);
  const lastInputKeyboardRef = useRef(false);
  const prevPlayingRef = useRef(playing);
  const chromeVisibleRef = useRef(false);
  useEffect(() => {
    chromeVisibleRef.current = chromeVisible;
  }, [chromeVisible]);

  const hideTimer = useRef<number | null>(null);
  const leaveTimer = useRef<number | null>(null);
  const resizeTimer = useRef<number | null>(null);
  const resizingUiRef = useRef(false);
  const anyMenuOpenRef = useRef(false);
  const resumeHideRef = useRef(false);

  const wakeChrome = useCallback(() => {
    setChromeVisible(true);
    setChromeHidden(pipMode);
    if (leaveTimer.current) {
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    if (resizingUiRef.current || anyMenuOpenRef.current || getSeekHovering()) return;
    let wait = playing && !drawMode ? CHROME_HIDE_MS_PLAYING : CHROME_HIDE_MS_PAUSED;
    if (resumeHideRef.current) {
      resumeHideRef.current = false;
      wait = CHROME_HIDE_MS_RESUME;
    }
    hideTimer.current = window.setTimeout(() => {
      setChromeVisible(false);
      setChromeHidden(true);
    }, wait);
  }, [playing, drawMode, pipMode, setChromeHidden]);

  const hideChrome = useCallback(() => {
    if (leaveTimer.current) {
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    setChromeVisible(false);
    setChromeHidden(true);
  }, [setChromeHidden]);

  // A phone tap toggles the controls; the touch itself wakes them first, so the
  // toggle reads what was on screen when the finger landed.
  const visibleAtTapRef = useRef(false);
  const tapStart = useCallback(() => {
    visibleAtTapRef.current = chromeVisibleRef.current;
  }, []);
  const tapEnd = useCallback(() => {
    if (visibleAtTapRef.current) hideChrome();
    else wakeChrome();
  }, [hideChrome, wakeChrome]);

  const hideForResume = useCallback(() => {
    resumeHideRef.current = true;
  }, []);

  useEffect(() => {
    const playingChanged = prevPlayingRef.current !== playing;
    prevPlayingRef.current = playing;
    if (playingChanged && lastInputKeyboardRef.current && !keyboardPauseShowsControls) {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      setChromeVisible(false);
      setChromeHidden(true);
    } else {
      wakeChrome();
    }
    const onMove = () => {
      lastInputKeyboardRef.current = false;
      wakeChrome();
    };
    const onPointerDown = () => {
      lastInputKeyboardRef.current = false;
    };
    const onKeyDown = () => {
      lastInputKeyboardRef.current = true;
    };
    // Phones have no hover; the mouse moves a tap synthesises would undo its toggle.
    const hover = !isMobileTauri();
    if (hover) window.addEventListener("mousemove", onMove);
    window.addEventListener("touchstart", onMove);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("touchstart", onMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (resizeTimer.current) window.clearTimeout(resizeTimer.current);
      setChromeHidden(false);
    };
  }, [wakeChrome, setChromeHidden, playing, keyboardPauseShowsControls]);

  useEffect(() => {
    const onScaleActivity = () => {
      resizingUiRef.current = true;
      setChromeVisible(true);
      setChromeHidden(pipMode);
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (resizeTimer.current) window.clearTimeout(resizeTimer.current);
      resizeTimer.current = window.setTimeout(() => {
        resizingUiRef.current = false;
        wakeChrome();
      }, UI_SCALE_RESIZE_HOLD_MS);
    };
    window.addEventListener(UI_SCALE_ACTIVITY_EVENT, onScaleActivity);
    return () => {
      window.removeEventListener(UI_SCALE_ACTIVITY_EVENT, onScaleActivity);
      if (resizeTimer.current) window.clearTimeout(resizeTimer.current);
    };
  }, [pipMode, setChromeHidden, wakeChrome]);

  useEffect(() => {
    const onLeave = (e: MouseEvent) => {
      if (e.relatedTarget) return;
      if (!playing || drawMode) return;
      if (anyMenuOpenRef.current || getSeekHovering()) return;
      if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
      leaveTimer.current = window.setTimeout(() => {
        leaveTimer.current = null;
        if (!playing || drawMode || anyMenuOpenRef.current || getSeekHovering()) return;
        if (hideTimer.current) window.clearTimeout(hideTimer.current);
        setChromeVisible(false);
        setChromeHidden(true);
      }, 450);
    };
    document.addEventListener("mouseout", onLeave);
    return () => {
      document.removeEventListener("mouseout", onLeave);
      if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
    };
  }, [playing, drawMode, setChromeHidden]);

  useEffect(() => {
    const onBlur = () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      setChromeVisible(false);
      setChromeHidden(true);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [setChromeHidden]);

  useEffect(
    () =>
      subscribeSeekHovering(() => {
        if (getSeekHovering()) {
          setChromeVisible(true);
          if (hideTimer.current) window.clearTimeout(hideTimer.current);
        } else {
          wakeChrome();
        }
      }),
    [wakeChrome],
  );

  const [anyMenuOpen, setAnyMenuOpen] = useState(false);
  useEffect(() => {
    anyMenuOpenRef.current = anyMenuOpen;
    if (anyMenuOpen) {
      setChromeVisible(true);
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    } else {
      wakeChrome();
    }
  }, [anyMenuOpen, wakeChrome]);

  const cursorStyle: CSSProperties = drawMode
    ? { cursor: "none" }
    : !chromeVisible && playing
      ? { cursor: "none" }
      : { cursor: "default" };

  return {
    chromeVisible,
    wakeChrome,
    hideChrome,
    tapStart,
    tapEnd,
    hideForResume,
    anyMenuOpen,
    setAnyMenuOpen,
    cursorStyle,
  };
}
