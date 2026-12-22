// @vitest-environment jsdom
import { act, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStreamDead } from "@/lib/dead-streams";
import { emptySnapshot, type PlayerBridge, type PlayerSnapshot, type PlayerSource } from "@/lib/player/bridge";
import { getPlaybackPosition, setPlaybackClock, usePlaybackFlag } from "@/lib/player/playback-clock";
import type { ScoredStream } from "@/lib/streams/types";
import type { PlayerSrc } from "@/lib/view";
import { SourceErrorCard } from "../source-error-card";
import { useAutoRetry } from "./use-auto-retry";
import { useStreamSwitcher } from "./use-stream-switcher";

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  resolveStream: vi.fn(),
  resolveViaDebrids: vi.fn(),
  hasNativeStreamProxy: vi.fn(() => false),
  registerStreamProxy: vi.fn(),
}));

vi.mock("@/lib/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mocks.safeFetch(...args),
}));
vi.mock("@/lib/streams/resolve", () => ({
  resolveStream: (...args: unknown[]) => mocks.resolveStream(...args),
  resolveViaDebrids: (...args: unknown[]) => mocks.resolveViaDebrids(...args),
}));
vi.mock("@/lib/stream-proxy", () => ({
  hasNativeStreamProxy: () => mocks.hasNativeStreamProxy(),
  registerStreamProxy: (...args: unknown[]) => mocks.registerStreamProxy(...args),
}));
vi.mock("@/lib/picker-cache", () => ({
  clearOnePickerCache: vi.fn(),
  pinPickerCache: vi.fn(),
  unpinPickerCache: vi.fn(),
}));
vi.mock("@/lib/playback-history", () => ({
  savePlayback: vi.fn(),
  readPlayback: vi.fn(() => null),
  streamMatchesEntry: vi.fn(() => false),
}));
vi.mock("@/lib/torrent/local-engine", () => ({
  engineFileFromUrl: () => null,
  torrentEngineRemove: vi.fn(),
}));
vi.mock("@/lib/i18n", () => ({
  t: (s: string) => s,
  useT: () => (s: string) => s,
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  setPlaybackClock(0, 0);
  mocks.safeFetch.mockReset();
  mocks.resolveStream.mockReset();
  mocks.resolveViaDebrids.mockReset();
  mocks.hasNativeStreamProxy.mockReturnValue(false);
  mocks.registerStreamProxy.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setPlaybackClock(0, 0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeSrc(overrides: Partial<PlayerSrc> = {}): PlayerSrc {
  return {
    meta: { id: "tt1234567", type: "movie", name: "Test Movie" },
    title: "Test Movie",
    url: "https://cdn-a.example.invalid/movie.mp4",
    autoFired: true,
    attempt: 0,
    streamRef: {
      addonId: "torrentio",
      infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      fileIdx: 0,
      title: "Stream A",
    },
    ...overrides,
  };
}

describe("solo hasStarted, unified error chain, and lastGoodPosRef", () => {
  it.each([true, false])(
    "rescues mid-playback errors at 45 min in solo (autoFired=%s) without blacklisting or ejecting",
    async (autoFired) => {
      localStorage.clear();
      setPlaybackClock(0, 0);
      mocks.safeFetch.mockResolvedValue({ status: 503 });

      const openPicker = vi.fn();
      const loadCalls: PlayerSource[] = [];
      const bridge: Pick<PlayerBridge, "load" | "play" | "destroy" | "capabilities"> = {
        load: vi.fn(async (s: PlayerSource) => {
          loadCalls.push(s);
          // Real engines reset positionSec to 0 during bridge.load()
          setPlaybackClock(0, 0);
        }),
        play: vi.fn(async () => {}),
        destroy: vi.fn(),
        capabilities: () => ({
          engine: "mpv",
          pictureInPicture: true,
          airplay: false,
          chromecast: false,
          hardwareDecode: true,
        }),
      };

      const baseSrc = makeSrc({ autoFired });
      let latestState: {
        hasStarted: boolean;
        switcherOpen: boolean;
        lastGoodPos: number;
        onSwitchStream: (stream: ScoredStream) => Promise<void>;
      } | null = null;

      function Harness({ snap }: { snap: PlayerSnapshot }) {
        const bridgeRef = useRef<PlayerBridge | null>(bridge as unknown as PlayerBridge);
        const [hasStarted, setHasStarted] = useState(false);
        const soloClockStarted = usePlaybackFlag(() => getPlaybackPosition() > 0.5);
        useEffect(() => {
          if (hasStarted) return;
          if (soloClockStarted || (snap.status === "playing" && (snap.rendered || snap.videoWidth > 0))) {
            setHasStarted(true);
          }
        }, [hasStarted, soloClockStarted, snap.status, snap.rendered, snap.videoWidth]);

        const switcher = useStreamSwitcher({
          bridgeRef,
          src: baseSrc,
          snap,
          debrids: [],
        });

        const retry = useAutoRetry({
          bridgeRef,
          src: switcher.activeSrc,
          snap,
          stremioServerTranscode: false,
          instantPlay: true,
          inRoom: false,
          hasStarted,
          debrids: [],
          selfFrameReadyRef: { current: true },
          openPicker,
          onPickAnother: switcher.pickAnother,
          engineFailure: false,
          isP2pEngine: false,
          engineStats: null,
        });

        latestState = {
          hasStarted,
          switcherOpen: switcher.switcherOpen,
          lastGoodPos: retry.lastGoodPosRef.current,
          onSwitchStream: switcher.onSwitchStream,
        };

        return retry.sourceError ? (
          <SourceErrorCard
            error={retry.sourceError}
            onChoose={() => {
              retry.clearSourceError();
              if (hasStarted) switcher.pickAnother();
              else openPicker(baseSrc.meta, baseSrc.episode, { autoPlay: false });
            }}
            onRetry={() => {
              retry.clearSourceError();
              void bridgeRef.current?.load({
                url: switcher.activeSrc.url,
                startAtSec: retry.lastGoodPosRef.current > 5 ? retry.lastGoodPosRef.current : undefined,
              });
            }}
            onBack={() => {}}
          />
        ) : null;
      }

      // 1. Start playing and reach 45 min (2700 s)
      await act(async () => {
        root.render(
          <Harness
            snap={{
              ...emptySnapshot,
              status: "playing",
              positionSec: 2700,
              durationSec: 5400,
              videoWidth: 1920,
              videoHeight: 1080,
              rendered: true,
            }}
          />,
        );
        setPlaybackClock(2700, 2760);
      });

      expect(latestState!.hasStarted).toBe(true);
      expect(latestState!.lastGoodPos).toBe(2700);

      // 2. Network error at 45 min -> in-place reload at startAtSec = 2700
      await act(async () => {
        root.render(
          <Harness
            snap={{
              ...emptySnapshot,
              status: "error",
              errorCode: "network",
              positionSec: 0,
              durationSec: 5400,
            }}
          />,
        );
      });

      expect(loadCalls).toHaveLength(1);
      expect(loadCalls[0]).toMatchObject({
        url: baseSrc.url,
        startAtSec: 2700,
      });
      expect(openPicker).not.toHaveBeenCalled();
      expect(isStreamDead(baseSrc.streamRef!)).toBe(false);

      // 3. Rescue load transitions back to loading, then errors again -> shows SourceErrorCard
      await act(async () => {
        root.render(
          <Harness
            snap={{
              ...emptySnapshot,
              status: "loading",
              errorCode: null,
              positionSec: 0,
              durationSec: 0,
            }}
          />,
        );
      });
      await act(async () => {
        root.render(
          <Harness
            snap={{
              ...emptySnapshot,
              status: "error",
              errorCode: "network",
              positionSec: 0,
              durationSec: 0,
            }}
          />,
        );
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(openPicker).not.toHaveBeenCalled();
      expect(isStreamDead(baseSrc.streamRef!)).toBe(false);
      expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain("HTTP 503");

      // 4. "Retry" reloads activeSrc at 2700 s
      const retryBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Retry"),
      );
      expect(retryBtn).toBeDefined();
      await act(async () => {
        retryBtn!.click();
      });
      expect(loadCalls).toHaveLength(2);
      expect(loadCalls[1]).toMatchObject({ url: baseSrc.url, startAtSec: 2700 });

      // 5. Re-trigger error -> "Choose another source" opens StreamSwitcher in place (no openPicker)
      await act(async () => {
        root.render(
          <Harness
            snap={{
              ...emptySnapshot,
              status: "loading",
              errorCode: null,
              positionSec: 0,
              durationSec: 0,
            }}
          />,
        );
      });
      await act(async () => {
        root.render(
          <Harness
            snap={{
              ...emptySnapshot,
              status: "error",
              errorCode: "network",
              positionSec: 0,
              durationSec: 0,
            }}
          />,
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      const chooseBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Choose another source"),
      );
      await act(async () => {
        chooseBtn!.click();
      });
      expect(latestState!.switcherOpen).toBe(true);
      expect(openPicker).not.toHaveBeenCalled();
    },
  );

  it("keeps hasStarted true across in-place stream swap and rescues new source from lastGoodPosRef", async () => {
    mocks.safeFetch.mockResolvedValue({ status: 404 });
    mocks.resolveStream.mockResolvedValue({
      ok: true,
      via: "direct",
      data: { url: "https://cdn-b.example.invalid/movie.mp4" },
    });

    const openPicker = vi.fn();
    const loadCalls: PlayerSource[] = [];
    const bridge: Pick<PlayerBridge, "load" | "play" | "destroy" | "capabilities"> = {
      load: vi.fn(async (s: PlayerSource) => {
        loadCalls.push(s);
        setPlaybackClock(0, 0);
      }),
      play: vi.fn(async () => {}),
      destroy: vi.fn(),
      capabilities: () => ({
        engine: "mpv",
        pictureInPicture: true,
        airplay: false,
        chromecast: false,
        hardwareDecode: true,
      }),
    };

    const baseSrc = makeSrc({ autoFired: true });
    let captured: {
      hasStarted: boolean;
      activeUrl: string;
      onSwitchStream: (stream: ScoredStream) => Promise<void>;
    } | null = null;

    function Harness({ snap }: { snap: PlayerSnapshot }) {
      const bridgeRef = useRef<PlayerBridge | null>(bridge as unknown as PlayerBridge);
      const [hasStarted, setHasStarted] = useState(false);
      const soloClockStarted = usePlaybackFlag(() => getPlaybackPosition() > 0.5);
      useEffect(() => {
        if (hasStarted) return;
        if (soloClockStarted || (snap.status === "playing" && (snap.rendered || snap.videoWidth > 0))) {
          setHasStarted(true);
        }
      }, [hasStarted, soloClockStarted, snap.status, snap.rendered, snap.videoWidth]);

      const switcher = useStreamSwitcher({
        bridgeRef,
        src: baseSrc,
        snap,
        debrids: [],
      });

      useAutoRetry({
        bridgeRef,
        src: switcher.activeSrc,
        snap,
        stremioServerTranscode: false,
        instantPlay: true,
        inRoom: false,
        hasStarted,
        debrids: [],
        selfFrameReadyRef: { current: true },
        openPicker,
        onPickAnother: switcher.pickAnother,
        engineFailure: false,
        isP2pEngine: false,
        engineStats: null,
      });

      captured = {
        hasStarted,
        activeUrl: switcher.activeSrc.url,
        onSwitchStream: switcher.onSwitchStream,
      };
      return null;
    }

    await act(async () => {
      root.render(
        <Harness
          snap={{
            ...emptySnapshot,
            status: "playing",
            positionSec: 2700,
            durationSec: 5400,
            videoWidth: 1920,
            videoHeight: 1080,
            rendered: true,
          }}
        />,
      );
      setPlaybackClock(2700, 2760);
    });
    expect(captured!.hasStarted).toBe(true);

    // Swap in place to Stream B while at 2700 s
    const streamB = {
      url: "https://cdn-b.example.invalid/movie.mp4",
      infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      addonId: "comet",
      title: "Stream B",
      cached: {},
    } as unknown as ScoredStream;

    await act(async () => {
      await captured!.onSwitchStream(streamB);
    });

    expect(captured!.activeUrl).toBe("https://cdn-b.example.invalid/movie.mp4");
    expect(captured!.hasStarted).toBe(true);

    // Stream B immediately errors before reaching 5 s on the new URL
    await act(async () => {
      root.render(
        <Harness
          snap={{
            ...emptySnapshot,
            status: "error",
            errorCode: "network",
            positionSec: 0,
            durationSec: 0,
          }}
        />,
      );
    });

    expect(loadCalls.at(-1)).toMatchObject({
      url: "https://cdn-b.example.invalid/movie.mp4",
      startAtSec: 2700,
    });
    expect(openPicker).not.toHaveBeenCalled();
    expect(isStreamDead({ infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" })).toBe(false);
  });

  it("resets retry flags after playback recovers past 5s for >2s", async () => {
    vi.useFakeTimers();
    const loadCalls: PlayerSource[] = [];
    const bridge = {
      load: vi.fn(async (s: PlayerSource) => {
        loadCalls.push(s);
      }),
      play: vi.fn(async () => {}),
      destroy: vi.fn(),
    };
    const baseSrc = makeSrc({ autoFired: true });

    function Harness({ snap }: { snap: PlayerSnapshot }) {
      const bridgeRef = useRef<PlayerBridge | null>(bridge as unknown as PlayerBridge);
      useAutoRetry({
        bridgeRef,
        src: baseSrc,
        snap,
        stremioServerTranscode: false,
        instantPlay: true,
        inRoom: false,
        hasStarted: true,
        debrids: [],
        selfFrameReadyRef: { current: true },
        openPicker: vi.fn(),
        engineFailure: false,
        isP2pEngine: false,
        engineStats: null,
      });
      return null;
    }

    await act(async () => {
      setPlaybackClock(1200, 1250);
      root.render(<Harness snap={{ ...emptySnapshot, status: "playing", positionSec: 1200, durationSec: 5400 }} />);
    });

    // First error -> same-URL reload at 1200 s
    await act(async () => {
      root.render(<Harness snap={{ ...emptySnapshot, status: "error", errorCode: "network", positionSec: 0 }} />);
    });
    expect(loadCalls).toHaveLength(1);

    // Recovers for > 2s at 1205 s
    await act(async () => {
      setPlaybackClock(1205, 1250);
      root.render(<Harness snap={{ ...emptySnapshot, status: "playing", positionSec: 1205, durationSec: 5400 }} />);
    });
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });

    // Second error at 2700 s -> gets a fresh same-URL reload at 2700 s
    await act(async () => {
      setPlaybackClock(2700, 2750);
      root.render(<Harness snap={{ ...emptySnapshot, status: "error", errorCode: "network", positionSec: 2700 }} />);
    });
    expect(loadCalls).toHaveLength(2);
    expect(loadCalls[1]).toMatchObject({ startAtSec: 2700 });
  });

  it("blacklists and calls openPicker on exhausted pre-start auto stream error", async () => {
    const openPicker = vi.fn();
    const bridge = {
      load: vi.fn(async () => {}),
      play: vi.fn(async () => {}),
      destroy: vi.fn(),
    };
    const baseSrc = makeSrc({ autoFired: true });

    function Harness({ snap }: { snap: PlayerSnapshot }) {
      const bridgeRef = useRef<PlayerBridge | null>(bridge as unknown as PlayerBridge);
      useAutoRetry({
        bridgeRef,
        src: baseSrc,
        snap,
        stremioServerTranscode: false,
        instantPlay: true,
        inRoom: false,
        hasStarted: false,
        debrids: [],
        selfFrameReadyRef: { current: false },
        openPicker,
        engineFailure: false,
        isP2pEngine: false,
        engineStats: null,
      });
      return null;
    }

    // First pre-start error -> same-URL reload
    await act(async () => {
      root.render(<Harness snap={{ ...emptySnapshot, status: "error", errorCode: "source" }} />);
    });
    expect(bridge.load).toHaveBeenCalledTimes(1);
    expect(openPicker).not.toHaveBeenCalled();

    // Second pre-start error -> exhausted -> marks dead and opens picker
    await act(async () => {
      root.render(<Harness snap={{ ...emptySnapshot, status: "loading", errorCode: null }} />);
    });
    await act(async () => {
      root.render(<Harness snap={{ ...emptySnapshot, status: "error", errorCode: "source" }} />);
    });
    expect(isStreamDead(baseSrc.streamRef!)).toBe(true);
    expect(openPicker).toHaveBeenCalledWith(baseSrc.meta, baseSrc.episode, {
      autoPlay: true,
      attempt: 1,
      resume: undefined,
    });
  });
});
