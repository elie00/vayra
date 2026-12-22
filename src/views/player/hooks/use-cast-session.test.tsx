// @vitest-environment jsdom
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CastDeviceInfo, CastStatus } from "@/lib/cast";
import type { PlayerBridge } from "@/lib/player/bridge";
import { useCastSession } from "./use-cast-session";

const mocks = vi.hoisted(() => ({
  castLoad: vi.fn(async () => ({ ok: true })),
  castStatus: vi.fn<() => Promise<CastStatus | null>>(async () => null),
  castStop: vi.fn(async () => {}),
  castPlay: vi.fn(async () => {}),
  castPause: vi.fn(async () => {}),
  castSeek: vi.fn(async () => {}),
  resetCastCorrection: vi.fn(),
  setCastCorrection: vi.fn(),
}));

vi.mock("@/lib/cast", () => ({
  castLoad: mocks.castLoad,
  castStatus: mocks.castStatus,
  castStop: mocks.castStop,
  castPlay: mocks.castPlay,
  castPause: mocks.castPause,
  castSeek: mocks.castSeek,
}));

vi.mock("@/lib/player/cast-interp", () => ({
  resetCastCorrection: mocks.resetCastCorrection,
  setCastCorrection: mocks.setCastCorrection,
}));

let host: HTMLDivElement;
let root: Root;

const LIVING_ROOM_TV: CastDeviceInfo = {
  id: "cc-1",
  name: "Living Room TV",
  host: "192.168.1.50",
  port: 8009,
  model: null,
  kind: "chromecast",
  control_url: null,
  audio_only: false,
  unavailable_reason: null,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.castLoad.mockResolvedValue({ ok: true });
  mocks.castStop.mockResolvedValue(undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function advancePoll(ms = 1000) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("P0-C2: useCastSession TV disconnect detection & local playback recovery", () => {
  it("recovers local playback at last TV-confirmed position after 3 consecutive disconnected polls", async () => {
    const seek = vi.fn();
    const pause = vi.fn();
    const bridge = { seek, pause, play: vi.fn(async () => {}) } as unknown as PlayerBridge;

    let session!: ReturnType<typeof useCastSession>;
    function Probe() {
      const bridgeRef = useRef<PlayerBridge | null>(bridge);
      session = useCastSession(bridgeRef);
      return null;
    }

    mocks.castStatus.mockResolvedValue({
      position_sec: 1425,
      player_state: "PLAYING",
      connected: true,
    });

    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
      await session.pickCastDevice(LIVING_ROOM_TV, {
        url: "https://example.invalid/ep1.mp4",
        title: "The Sopranos",
        startTimeSec: 1394,
      });
    });

    // Confirm active playback at 1425s (23:45)
    await advancePoll(10);
    expect(session.castDevice?.name).toBe("Living Room TV");
    expect(session.getCastPosition()).toBe(1425);

    // TV drops off Wi-Fi -> 3 consecutive disconnected/null polls
    mocks.castStatus.mockResolvedValue({
      position_sec: 0,
      player_state: "UNKNOWN",
      connected: false,
    });
    await advancePoll(1000);
    expect(session.castDevice).not.toBeNull();
    await advancePoll(1000);
    expect(session.castDevice).not.toBeNull();
    await advancePoll(1000);

    expect(session.castDevice).toBeNull();
    expect(mocks.castStop).toHaveBeenCalled();
    expect(mocks.resetCastCorrection).toHaveBeenCalled();
    expect(seek).toHaveBeenCalledWith(1425);
    expect(session.castError).toContain("Living Room TV disconnected");
    expect(session.castError).toContain("23:45");
  });

  it("recovers local playback when TV unexpectedly transitions to IDLE/STOPPED after active playback", async () => {
    const seek = vi.fn();
    const bridge = { seek, pause: vi.fn(), play: vi.fn(async () => {}) } as unknown as PlayerBridge;

    let session!: ReturnType<typeof useCastSession>;
    function Probe() {
      const bridgeRef = useRef<PlayerBridge | null>(bridge);
      session = useCastSession(bridgeRef);
      return null;
    }

    mocks.castStatus.mockResolvedValue({
      position_sec: 612,
      player_state: "PLAYING",
      connected: true,
    });

    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
      await session.pickCastDevice(LIVING_ROOM_TV, {
        url: "https://example.invalid/ep1.mp4",
        title: "The Sopranos",
        startTimeSec: 600,
      });
    });

    await advancePoll(10);
    expect(session.getCastPosition()).toBe(612);

    // Receiver exits on the TV -> 3 consecutive STOPPED polls
    mocks.castStatus.mockResolvedValue({
      position_sec: 0,
      player_state: "STOPPED",
      connected: true,
    });
    await advancePoll(1000);
    await advancePoll(1000);
    await advancePoll(1000);

    expect(session.castDevice).toBeNull();
    expect(seek).toHaveBeenCalledWith(612);
    expect(session.castError).toContain("Playback ended on Living Room TV");
    expect(session.castError).toContain("10:12");
  });
});
