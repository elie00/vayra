// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackInfo } from "@/lib/player/bridge";
import { resetAutoSyncState, setAutoSyncState } from "@/lib/player/auto-sync-state";
import { MobileSubtitleSheet } from "./mobile-sheet";

const settingsState = vi.hoisted(() => ({
  filterSubtitlesToPreferredLangs: false,
  preferredSubLangs: ["fr"] as string[],
  preferredLanguages: ["en"] as string[],
}));

vi.mock("@/lib/i18n", () => ({
  LANGUAGES: [{ code: "en", nativeLabel: "English" }],
  useT: () => (key: string) => key,
  useUiLanguage: () => "en",
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: settingsState }),
}));

vi.mock("@/lib/player/imported-subs", () => ({
  useImportedSubs: () => new Set<string>(),
}));

vi.mock("@/mobile/haptics", () => ({
  haptic: vi.fn(),
}));

vi.mock("@/components/flag", () => ({
  Flag: ({ language }: { language: string }) => <span data-flag={language} />,
}));

vi.mock("./search-section", () => ({
  SearchSection: () => <div data-testid="search-section" />,
}));

let mountedRoot: Root | null = null;
let mountedHost: HTMLDivElement | null = null;

function mountSheet(overrides: Partial<Parameters<typeof MobileSubtitleSheet>[0]> = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (!mountedHost) {
    mountedHost = document.createElement("div");
    document.body.appendChild(mountedHost);
    mountedRoot = createRoot(mountedHost);
  }
  const props: Parameters<typeof MobileSubtitleSheet>[0] = {
    tracks: [
      { id: "en-1", label: "English", lang: "en", kind: "subtitle", selected: true, external: false },
      { id: "fr-1", label: "French", lang: "fr", kind: "subtitle", selected: false, external: true, title: "French.srt" },
      { id: "de-1", label: "German", lang: "de", kind: "subtitle", selected: false, external: true, title: "German.srt" },
    ] as TrackInfo[],
    selectedId: "en-1",
    delaySec: 0,
    onSelect: vi.fn(),
    onDelay: vi.fn(),
    onAddSubtitle: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  act(() => {
    mountedRoot?.render(<MobileSubtitleSheet {...props} />);
  });
  return props;
}

beforeEach(() => {
  vi.useFakeTimers();
  settingsState.filterSubtitlesToPreferredLangs = false;
  settingsState.preferredSubLangs = ["fr"];
  settingsState.preferredLanguages = ["en"];
  resetAutoSyncState();
  delete document.documentElement.dataset.mobileSubSheetOpen;
});

afterEach(() => {
  if (mountedRoot) {
    act(() => mountedRoot?.unmount());
    mountedRoot = null;
  }
  if (mountedHost) {
    mountedHost.remove();
    mountedHost = null;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.mobileSubSheetOpen;
});

describe("MobileSubtitleSheet", () => {
  it("sets mobileSubSheetOpen dataset and dispatches vayra:mobile-sub-sheet on mount/unmount", () => {
    const events: boolean[] = [];
    const listener = (e: Event) => {
      events.push((e as CustomEvent<{ open: boolean }>).detail.open);
    };
    window.addEventListener("vayra:mobile-sub-sheet", listener);

    mountSheet();
    expect(document.documentElement.dataset.mobileSubSheetOpen).toBe("true");
    expect(events).toEqual([true]);

    act(() => {
      mountedRoot?.unmount();
      mountedRoot = null;
    });
    expect(document.documentElement.dataset.mobileSubSheetOpen).toBeUndefined();
    expect(events).toEqual([true, false]);

    window.removeEventListener("vayra:mobile-sub-sheet", listener);
  });

  it("renders language chips and allows switching languages, selecting Off, and picking a track", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    mountSheet({ onSelect, onClose });

    const buttons = Array.from(mountedHost!.querySelectorAll("button"));
    expect(buttons.some((b) => b.textContent?.includes("Off"))).toBe(true);
    expect(buttons.some((b) => b.textContent?.includes("All"))).toBe(true);
    expect(buttons.some((b) => b.textContent?.includes("French"))).toBe(true);
    expect(buttons.some((b) => b.textContent?.includes("German"))).toBe(true);

    // Switch to French chip and pick French track
    const frChip = buttons.find((b) => b.textContent?.startsWith("French"))!;
    act(() => {
      frChip.click();
    });

    const frTrack = Array.from(mountedHost!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("French.srt"),
    )!;
    act(() => {
      frTrack.click();
    });
    expect(onSelect).toHaveBeenCalledWith("fr-1");

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Re-mount and click Off
    const onSelect2 = vi.fn();
    mountSheet({ onSelect: onSelect2 });
    const offBtn = Array.from(mountedHost!.querySelectorAll("button")).find(
      (b) => b.textContent === "Off",
    )!;
    act(() => {
      offBtn.click();
    });
    expect(onSelect2).toHaveBeenCalledWith(null);
  });

  it("applies preferred language filter while preserving selected track and local tracks", () => {
    settingsState.filterSubtitlesToPreferredLangs = true;
    settingsState.preferredSubLangs = ["fr"];
    mountSheet({
      selectedId: "en-1",
      tracks: [
        { id: "en-1", label: "English", lang: "en", kind: "subtitle", selected: true, external: false },
        { id: "fr-1", label: "French", lang: "fr", kind: "subtitle", selected: false, external: true },
        { id: "de-1", label: "German", lang: "de", kind: "subtitle", selected: false, external: true },
        {
          id: "local-1",
          label: "Japanese",
          lang: "ja",
          kind: "subtitle",
          selected: false,
          external: true,
          url: "/storage/local.srt",
        },
      ],
    });

    const text = mountedHost!.textContent ?? "";
    expect(text).toContain("English");
    expect(text).toContain("French");
    expect(text).toContain("Japanese");
    expect(text).not.toContain("German");
  });

  it("shows Auto-Sync action only when canTrigger is true", () => {
    mountSheet();
    expect(mountedHost!.textContent).not.toContain("Auto-Sync");

    act(() => {
      setAutoSyncState({ canTrigger: true, status: "idle" });
    });
    expect(mountedHost!.textContent).toContain("Auto-Sync");
  });
});
