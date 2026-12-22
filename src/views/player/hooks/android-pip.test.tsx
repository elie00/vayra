// @vitest-environment jsdom
import { act, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Transport } from "@/components/player/transport";
import { emptySnapshot, type PlayerBridge, type PlayerCapabilities, type PlayerSnapshot } from "@/lib/player/bridge";
import { createExoBridge } from "@/lib/player/exo/bridge";
import { usePipMode } from "./use-pip-mode";

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      theme: { preset: "dark" },
      playerChromeTheme: "default",
      playerShowClock: false,
      seekBackStepSec: 10,
      seekForwardStepSec: 10,
      playerTitleScale: 1,
      playerTitleSeriesFirst: false,
    },
  }),
}));
vi.mock("@/lib/profiles", () => ({ useActiveKid: () => null }));
vi.mock("@/lib/i18n", () => ({
  t: (s: string) => s,
  useT: () => (s: string) => s,
}));
vi.mock("@/lib/view", () => ({
  useView: () => ({ openMeta: vi.fn(), exitPlayer: vi.fn() }),
}));
vi.mock("@/components/song-id-toast", () => ({ SongIdToast: () => null }));
vi.mock("@/components/player/use-cast-modal-play", () => ({ useCastModalPlay: () => vi.fn() }));
vi.mock("@/components/player/transport/pip-chrome", () => ({
  PipChrome: () => <div data-testid="pip-chrome">PipChrome</div>,
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete (window as { HarborExo?: unknown }).HarborExo;
  delete (window as { __HARBOR_EXO_EVENT__?: unknown }).__HARBOR_EXO_EVENT__;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const capabilitiesFor = (engine: "exo" | "mpv"): PlayerCapabilities => ({
  engine,
  pictureInPicture: true,
  airplay: false,
  chromecast: false,
  hardwareDecode: true,
});

function renderTransport(
  snap: PlayerSnapshot,
  pipMode: boolean,
  engine: "exo" | "mpv",
) {
  return (
    <Transport
      snap={snap}
      capabilities={capabilitiesFor(engine)}
      visible
      fullscreen={false}
      drawMode={false}
      hideOthersDrawings={false}
      pipMode={pipMode}
      showDraw={false}
      onBack={vi.fn()}
      onPlayPause={vi.fn()}
      onSeek={vi.fn()}
      onSeekStep={vi.fn()}
      onMute={vi.fn()}
      onVolume={vi.fn()}
      onAudio={vi.fn()}
      onSubtitle={vi.fn()}
      onSubDelay={vi.fn()}
      onAudioDelay={vi.fn()}
      onAddSubtitle={vi.fn()}
      onRate={vi.fn()}
      onPiP={vi.fn()}
      onFullscreen={vi.fn()}
      onCast={vi.fn()}
      onToggleDraw={vi.fn()}
      onToggleHideOthers={vi.fn()}
      onClearDraw={vi.fn()}
      onScreenshot={vi.fn()}
      onPickAnother={vi.fn()}
      canPickAnother={false}
      title="Test Movie"
      hasPrevEp={false}
      hasNextEp={false}
      onPrevEp={vi.fn()}
      onNextEp={vi.fn()}
      engine={engine}
    />
  );
}

describe("Android PiP (snap.pip -> usePipMode + Transport)", () => {
  it("hides chrome and renders Transport as null when mocked Android Exo bridge emits snap.pip = true", async () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36",
    );
    (window as { HarborExo?: { invoke: (cmd: string, arg?: string) => string } }).HarborExo = {
      invoke: vi.fn((cmd: string) => {
        if (cmd === "getState") {
          return JSON.stringify({ paused: false, buffering: false, position: 120, duration: 3600, pip: false });
        }
        return "ok";
      }),
    };

    const setChromeHidden = vi.fn();
    let latestPipMode = false;

    function Harness() {
      const bridgeRef = useRef<PlayerBridge | null>(null);
      const [snap, setSnap] = useState<PlayerSnapshot>(emptySnapshot);

      useEffect(() => {
        const exo = createExoBridge();
        bridgeRef.current = exo;
        exo.attach(document.createElement("div"));
        const off = exo.subscribe(setSnap);
        return () => {
          off();
          exo.destroy();
        };
      }, []);

      const { pipMode } = usePipMode({
        bridgeRef,
        setChromeHidden,
        snapPip: snap.pip,
      });
      latestPipMode = pipMode;

      return renderTransport(snap, pipMode, "exo");
    }

    await act(async () => {
      root.render(<Harness />);
    });

    expect(latestPipMode).toBe(false);
    expect(setChromeHidden).toHaveBeenLastCalledWith(false);
    expect(host.innerHTML).not.toBe("");

    // Android native PiP enters via HarborExoBridge event
    await act(async () => {
      (window as { __HARBOR_EXO_EVENT__?: (p: unknown) => void }).__HARBOR_EXO_EVENT__?.({
        type: "pip",
        active: true,
      });
    });

    expect(latestPipMode).toBe(true);
    expect(setChromeHidden).toHaveBeenLastCalledWith(true);
    expect(host.innerHTML).toBe("");
    expect(host.querySelector('[data-testid="pip-chrome"]')).toBeNull();

    // Also verify state payload pip: false exits PiP and restores controls
    await act(async () => {
      (window as { __HARBOR_EXO_EVENT__?: (p: unknown) => void }).__HARBOR_EXO_EVENT__?.({
        type: "state",
        state: { paused: false, buffering: false, position: 125, duration: 3600, pip: false },
      });
    });

    expect(latestPipMode).toBe(false);
    expect(setChromeHidden).toHaveBeenLastCalledWith(false);
    expect(host.innerHTML).not.toBe("");
  });

  it("keeps PipChrome on desktop PiP (mpv)", async () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36",
    );

    await act(async () => {
      root.render(renderTransport(emptySnapshot, true, "mpv"));
    });

    expect(host.querySelector('[data-testid="pip-chrome"]')).not.toBeNull();
  });
});
