import { isCompletedPlayback } from "@/lib/continuity";
import { useEffect, useRef } from "react";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";


export function useStartedNearEnd(srcUrl: string, status: string, durationSec: number) {
  const startedNearEndRef = useRef(false);
  const capturedRef = useRef(false);
  const durationRef = useRef(durationSec);
  durationRef.current = durationSec;
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    startedNearEndRef.current = false;
    capturedRef.current = false;
  }, [srcUrl]);

  useEffect(() => {
    return subscribePlaybackClock(() => {
      if (capturedRef.current) return;
      if (statusRef.current !== "playing") return;
      const dur = durationRef.current;
      if (dur <= 0) return;
      const pos = getPlaybackPosition();
      if (pos <= 0) return;
      capturedRef.current = true;
      startedNearEndRef.current = isCompletedPlayback(pos * 1000, dur * 1000);
    });
  }, []);

  return startedNearEndRef;
}
