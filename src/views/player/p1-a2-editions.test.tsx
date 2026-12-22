// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPlayback, readPlayback, savePlayback } from "@/lib/playback-history";
import { detectSoloEditionMismatch, SOLO_DURATION_MISMATCH_SEC } from "./solo-mismatch";
import { SoloDurationMismatchChip } from "./duration-mismatch-chip";

vi.mock("@/lib/i18n", () => ({
  useT: () => (s: string, vars?: Record<string, string>) =>
    vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "") : s,
}));

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("P1-A2 edition/duration propagation & solo mismatch alert", () => {
  it("tracks previousEdition and previousDurationSec across stream switches in playback-history", () => {
    savePlayback("tt0083658", {
      infoHash: "1111111111111111111111111111111111111111",
      fileIdx: 0,
      addonId: "torrentio",
      url: "https://example.invalid/theatrical.mkv",
      title: "Blade Runner",
      edition: "Theatrical",
      hdrFormat: "HDR10",
      codec: "HEVC",
      durationSec: 7020,
    });
    expect(readPlayback("tt0083658")).toMatchObject({
      edition: "Theatrical",
      hdrFormat: "HDR10",
      codec: "HEVC",
      durationSec: 7020,
      previousEdition: null,
      previousDurationSec: null,
    });

    // Updating duration on the SAME stream keeps previous* untouched.
    savePlayback("tt0083658", {
      infoHash: "1111111111111111111111111111111111111111",
      fileIdx: 0,
      addonId: "torrentio",
      url: "https://example.invalid/theatrical.mkv",
      title: "Blade Runner",
      durationSec: 7025,
    });
    expect(readPlayback("tt0083658")).toMatchObject({
      edition: "Theatrical",
      durationSec: 7025,
      previousEdition: null,
      previousDurationSec: null,
    });

    // Switching to a different edition records the previous cut & duration.
    savePlayback("tt0083658", {
      infoHash: "2222222222222222222222222222222222222222",
      fileIdx: 0,
      addonId: "torrentio",
      url: "https://example.invalid/directors-cut.mkv",
      title: "Blade Runner",
      edition: "Director's Cut",
      hdrFormat: "DV",
      codec: "HEVC",
    });
    expect(readPlayback("tt0083658")).toMatchObject({
      edition: "Director's Cut",
      hdrFormat: "DV",
      previousEdition: "Theatrical",
      previousDurationSec: 7025,
    });
    clearPlayback("tt0083658");
  });

  it("detects solo edition or >30s duration mismatches only on different resumed copies", () => {
    expect(
      detectSoloEditionMismatch({
        resumedAtSec: 1200,
        currentDurationSec: 7200,
        savedDurationSec: 7000,
        sameSource: true,
      }),
    ).toBeNull();

    expect(
      detectSoloEditionMismatch({
        resumedAtSec: 2,
        currentDurationSec: 7200,
        savedDurationSec: 7000,
        sameSource: false,
      }),
    ).toBeNull();

    expect(
      detectSoloEditionMismatch({
        resumedAtSec: 1200,
        currentDurationSec: 7020,
        savedDurationSec: 7000,
        sameSource: false,
      }),
    ).toBeNull();

    const durationOnly = detectSoloEditionMismatch({
      resumedAtSec: 1200,
      currentDurationSec: 7000 + SOLO_DURATION_MISMATCH_SEC + 15,
      savedDurationSec: 7000,
      sameSource: false,
    });
    expect(durationOnly).toMatchObject({ kind: "duration", deltaSec: SOLO_DURATION_MISMATCH_SEC + 15 });

    const editionOnly = detectSoloEditionMismatch({
      resumedAtSec: 1200,
      currentDurationSec: 7010,
      savedDurationSec: 7000,
      savedEdition: "Theatrical",
      currentEdition: "Director's Cut",
      sameSource: false,
    });
    expect(editionOnly).toMatchObject({
      kind: "edition",
      savedEdition: "Theatrical",
      currentEdition: "Director's Cut",
    });

    const both = detectSoloEditionMismatch({
      resumedAtSec: 1200,
      currentDurationSec: 7920,
      savedDurationSec: 7020,
      savedEdition: "Theatrical",
      currentEdition: "Extended",
      sameSource: false,
    });
    expect(both).toMatchObject({ kind: "both", deltaSec: 900 });
  });

  it("renders SoloDurationMismatchChip with Start Over, Find closer match, and Dismiss", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onStartOver = vi.fn();
    const onFindCloser = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    const mismatch = detectSoloEditionMismatch({
      resumedAtSec: 1500,
      currentDurationSec: 7920,
      savedDurationSec: 7020,
      savedEdition: "Theatrical",
      currentEdition: "Extended",
      sameSource: false,
    });

    act(() => {
      root.render(
        <SoloDurationMismatchChip
          mismatch={mismatch}
          casting={false}
          currentUrl="https://example.invalid/extended.mkv"
          switcherOpen={false}
          onStartOver={onStartOver}
          onFindCloser={onFindCloser}
        />,
      );
    });

    expect(container.textContent).toContain("Different edition detected (Theatrical vs Extended).");
    const buttons = Array.from(container.querySelectorAll("button"));
    const findCloserBtn = buttons.find((b) => b.textContent?.includes("Find closer match"));
    const startOverBtn = buttons.find((b) => b.textContent?.includes("Start Over"));
    expect(findCloserBtn).toBeTruthy();
    expect(startOverBtn).toBeTruthy();

    act(() => { findCloserBtn?.click(); });
    expect(onFindCloser).toHaveBeenCalledTimes(1);

    act(() => { startOverBtn?.click(); });
    expect(onStartOver).toHaveBeenCalledTimes(1);
    // Clicking Start Over also dismisses the banner for this copy.
    expect(container.textContent).toBe("");

    act(() => root.unmount());
  });
});
