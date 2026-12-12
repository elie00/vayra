// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeSubPosition } from "@/lib/player/sub-style";
import type { SubPosition, SubTextRun } from "@/lib/subtitles/parser";
import { SubtitleOverlay } from "./subtitle-overlay";

let mockMarginY = 8;

vi.mock("@/lib/profiles", () => ({
  useActiveKid: () => false,
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      subFontSize: 42,
      subMarginY: mockMarginY,
      subFontColor: "#FFFFFF",
      subAlignX: "center",
      subFontFamily: "inter",
      subStyle: "shadow",
      subBold: false,
      subLineSpacing: 0,
      subBorderSize: 2,
      subBorderColor: "#000000",
      subBoxOpacity: 0.6,
      subBoxColor: "#000000",
      subOpacity: 1,
    },
  }),
}));

let mountedRoot: Root | null = null;
let mountedHost: HTMLDivElement | null = null;

function mountOverlay(
  controlsVisible?: boolean,
  liftPx?: number,
  extra?: { position?: SubPosition; runs?: SubTextRun[][]; topLiftPx?: number; text?: string },
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (!mountedHost) {
    mountedHost = document.createElement("div");
    document.body.appendChild(mountedHost);
    mountedRoot = createRoot(mountedHost);
  }
  act(() => {
    mountedRoot?.render(
      <SubtitleOverlay
        text={extra?.text ?? "Hello world"}
        startSec={12}
        position={extra?.position}
        runs={extra?.runs}
        controlsVisible={controlsVisible}
        liftPx={liftPx}
        topLiftPx={extra?.topLiftPx}
      />,
    );
  });
  return mountedHost.firstElementChild as HTMLDivElement | null;
}

afterEach(() => {
  if (mountedRoot) {
    act(() => mountedRoot?.unmount());
    mountedRoot = null;
  }
  if (mountedHost) {
    mountedHost.remove();
    mountedHost = null;
  }
  mockMarginY = 8;
  vi.unstubAllGlobals();
});

describe("SubtitleOverlay", () => {
  it("keeps the user's bottom margin when controls are hidden", () => {
    mockMarginY = 8;
    const el = mountOverlay(false);
    expect(el).not.toBeNull();
    expect(el?.style.bottom).toBe("8%");
    expect(el?.className).toContain("transition-[bottom]");
    expect(el?.className).toContain("motion-reduce:transition-none");
  });

  it("lifts subtitles above the controls bar when controlsVisible is true and restores on hide", () => {
    mockMarginY = 8;
    const liftedEl = mountOverlay(true);
    expect(liftedEl?.style.bottom).toBe("max(8%, 92px)");

    const restoredEl = mountOverlay(false);
    expect(restoredEl?.style.bottom).toBe("8%");
  });

  it("respects a custom liftPx when provided", () => {
    mockMarginY = 12;
    const el = mountOverlay(true, 104);
    expect(el?.style.bottom).toBe("max(12%, 104px)");
  });

  it("positions top-aligned subtitles at the top with topMargin and lifts when controls are visible", () => {
    mockMarginY = 8;
    const hiddenEl = mountOverlay(false, undefined, { position: "top" });
    expect(hiddenEl?.style.top).toBe("8%");
    expect(hiddenEl?.style.bottom).toBe("");
    expect(hiddenEl?.className).toContain("transition-[top]");

    const visibleEl = mountOverlay(true, undefined, { position: "top" });
    expect(visibleEl?.style.top).toBe("max(8%, 76px)");

    mockMarginY = 24;
    const cappedEl = mountOverlay(false, undefined, { position: "top" });
    expect(cappedEl?.style.top).toBe("16%");
  });

  it("renders italic runs using <em> elements", () => {
    const el = mountOverlay(false, undefined, {
      text: "Hello italic world",
      runs: [[{ text: "Hello " }, { text: "italic", italic: true }, { text: " world" }]],
    });
    const em = el?.querySelector("em");
    expect(em).not.toBeNull();
    expect(em?.textContent).toBe("italic");
    expect(em?.className).toContain("italic");
    expect(el?.textContent).toBe("Hello italic world");
  });

  it("lifts bottom subtitles to 58vh when mobile portrait subtitle sheet is open", () => {
    mockMarginY = 8;
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(orientation: portrait)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    document.documentElement.dataset.mobileSubSheetOpen = "true";
    const el = mountOverlay(false);
    expect(el?.style.bottom).toBe("max(8%, 58vh)");

    act(() => {
      document.documentElement.dataset.mobileSubSheetOpen = "false";
      window.dispatchEvent(new CustomEvent("vayra:mobile-sub-sheet", { detail: { open: false } }));
    });
    expect(el?.style.bottom).toBe("8%");
    delete document.documentElement.dataset.mobileSubSheetOpen;
  });
});

describe("computeSubPosition (native libmpv subtitles)", () => {
  it("lifts sub-margin-y and sub-pos while controls are visible and restores exact user margin when hidden", () => {
    const settings = { subMarginY: 8, subAssOverride: "yes" as const };
    const hidden = computeSubPosition(settings, {
      assNativeActive: false,
      imageNativeActive: false,
      controlsVisible: false,
    });
    expect(hidden).toEqual({ marginY: 8, pos: 92 });

    const visible = computeSubPosition(settings, {
      assNativeActive: false,
      imageNativeActive: false,
      controlsVisible: true,
    });
    expect(visible.marginY).toBeGreaterThanOrEqual(96);
    expect(visible.pos).toBeLessThanOrEqual(85);

    const restored = computeSubPosition(settings, {
      assNativeActive: false,
      imageNativeActive: false,
      controlsVisible: false,
    });
    expect(restored).toEqual({ marginY: 8, pos: 92 });
  });

  it("preserves a user margin that is already higher than the controls lift", () => {
    const settings = { subMarginY: 25, subAssOverride: "yes" as const };
    const visible = computeSubPosition(settings, {
      assNativeActive: false,
      imageNativeActive: false,
      controlsVisible: true,
    });
    expect(visible.pos).toBe(75);
  });
});
