// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { engineDisplayName, StatsOverlay } from "@/components/player/stats-overlay";
import { DiagnosticsCard } from "@/views/settings/bug-report/diagnostics-card";
import { useKeyboardNavigation } from "@/lib/keyboard-navigation";

vi.mock("@/lib/i18n", () => ({
  useT: () => (k: string) => k,
}));

vi.mock("@/lib/clipboard", () => ({
  copyText: vi.fn(async () => true),
}));

vi.mock("@/lib/sfx", () => ({
  SFX: { navigate: vi.fn(), open: vi.fn(), close: vi.fn() },
}));

let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const SNAP: PlayerSnapshot = {
  status: "playing",
  positionSec: 120,
  durationSec: 3600,
  bufferedSec: 24.5,
  buffering: false,
  volume: 0.85,
  muted: false,
  rate: 1,
  audioTracks: [{ id: "a1", label: "English", lang: "en", kind: "audio", selected: true }],
  subtitleTracks: [{ id: "s1", label: "French", lang: "fr", kind: "subtitle", selected: true }],
  chapters: [],
  subDelaySec: 0,
  audioDelaySec: 0,
  subText: "",
  subStartSec: 0,
  audioNormalize: false,
  videoWidth: 3840,
  videoHeight: 2160,
  hdrGamma: "pq",
  errorMessage: null,
  errorCode: null,
};

describe("P2-D: StatsOverlay ExoPlayer parity & DiagnosticsCard preview", () => {
  it("labels mpv, exo, and html5 engines accurately and displays buffered/HDR metrics", async () => {
    expect(engineDisplayName("mpv")).toBe("libmpv");
    expect(engineDisplayName("exo")).toBe("ExoPlayer");
    expect(engineDisplayName("html5")).toBe("HTML5");

    await act(async () => {
      root!.render(<StatsOverlay snap={SNAP} engine="exo" />);
    });

    const text = document.body.textContent ?? "";
    expect(text).toContain("ExoPlayer");
    expect(text).not.toContain("HTML5");
    expect(text).toContain("3840×2160");
    expect(text).toContain("24.5 s");
    expect(text).toContain("pq");
  });

  it("lets users preview the exact redacted diagnostic payload before copying", async () => {
    await act(async () => {
      root!.render(
        <DiagnosticsCard
          diag={{
            appVersion: "0.9.42",
            channel: "private-beta",
            recentErrors: [{ at: 1, message: "Network timeout (redacted)" }],
          } as never}
          onClear={vi.fn()}
        />,
      );
    });

    // Open card, then toggle Preview payload.
    const headerBtn = document.querySelector("button")!;
    await act(async () => headerBtn.click());
    expect(document.querySelector('[data-diagnostic-preview="true"]')).toBeNull();

    const previewBtn = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Preview payload"),
    )!;
    await act(async () => previewBtn.click());

    const pre = document.querySelector('[data-diagnostic-preview="true"]');
    expect(pre).not.toBeNull();
    expect(pre!.textContent).toContain("0.9.42");
    expect(pre!.textContent).toContain("Network timeout (redacted)");
  });
});

describe("P2-D: Keyboard navigation IME & WASD search-field protection", () => {
  it("does not hijack IME composition or W/A/S/D typing inside a focused search input", async () => {
    const onBack = vi.fn(() => true);
    function Harness() {
      useKeyboardNavigation({ enabled: true, onBack });
      return (
        <div>
          <input type="search" aria-label="Search" />
          <button type="button">Card 1</button>
        </div>
      );
    }

    await act(async () => {
      root!.render(<Harness />);
    });

    const input = document.querySelector("input")!;
    input.focus();

    // Typing 'w' in a mouse-focused search input must NOT be prevented by spatial nav.
    const wEvent = new KeyboardEvent("keydown", { key: "w", code: "KeyW", bubbles: true, cancelable: true });
    input.dispatchEvent(wEvent);
    expect(wEvent.defaultPrevented).toBe(false);

    // IME composition keydown (Escape or ArrowDown while composing) must NOT fire onBack or hijack.
    const imeEvent = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    input.dispatchEvent(imeEvent);
    expect(imeEvent.defaultPrevented).toBe(false);
    expect(onBack).not.toHaveBeenCalled();
  });
});
