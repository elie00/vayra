// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ResumePrompt } from "@/components/player/resume-prompt";
import { importConnectHistory } from "@/lib/connect/history";
import { readResumeEntry, saveResumeBatch } from "@/lib/resume";
import { readPlayerPrefs } from "@/lib/player-prefs";
import { getEpisodeProgress } from "@/lib/episode-progress";
import { libraryGetOne } from "@/lib/stremio";
import { desktopUx, isAndroidTauri } from "@/lib/platform";
import type { PlayerBridge } from "@/lib/player/bridge";
import { useBridgeLoad } from "./use-bridge-load";
import { usePendingSeekApply } from "./use-pending-seek-apply";

vi.mock("@/lib/settings", () => ({ useSettings: () => ({ settings: { resumePrompt: true, resumePlayback: true } }) }));
vi.mock("@/lib/profiles", () => ({ useActiveKid: () => false }));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string, args?: Record<string, unknown>) =>
  key.replace(/\{(\w+)\}/g, (_, name: string) => String(args?.[name])) }));
vi.mock("@/lib/stremio", async (orig) => ({ ...await orig<typeof import("@/lib/stremio")>(), libraryGetOne: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});

it.each([
  ["Macintosh", "mac", "mpv"],
  ["Windows NT 10.0", "windows", "mpv"],
  ["Android 16", "android", "exo"],
])("projects a paired resume into the detail and dialog on simulated %s", async (ua, platform, engine) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
  expect(isAndroidTauri() ? "android" : desktopUx()).toBe(platform);
  const meta = { id: "series-" + platform, type: "series" as const, name: "Test" };
  const episode = { season: 1, episode: 1, runtime: 24 };
  const updatedAt = Date.now() - 2 * 86400000;
  expect(importConnectHistory([{
    metaId: meta.id, title: meta.name, mediaType: "series", season: 1, episode: 1,
    positionMs: 1394000, durationMs: 3600000, updatedAt, audioLang: "en", subLang: "fr", languageUpdatedAt: updatedAt,
  }])).toBe(1);
  expect(readPlayerPrefs(meta.id)).toMatchObject({ audioLang: "en", subLang: "fr" });
  expect(getEpisodeProgress(meta.id, 1, 1, 24, null, new Set()).watched).toBe(false);
  saveResumeBatch([{ id: meta.id, ms: 3100000, season: 1, episode: 1, t: updatedAt - 1000 }]);
  vi.mocked(libraryGetOne).mockResolvedValue({
    _id: meta.id, type: "series", name: "Test", removed: false, temp: false, _ctime: "", _mtime: new Date(updatedAt - 5000).toISOString(),
    state: { timeOffset: 3500000, duration: 3600000, season: 1, episode: 1, flaggedWatched: 1 },
  });
  const bridge = { load: vi.fn(async () => {}), play: vi.fn(async () => {}), pause: vi.fn(), seek: vi.fn() };
  const bridgeRef = { current: bridge as unknown as PlayerBridge };
  const inRoomRef = { current: false };
  function Player() {
    const load = useBridgeLoad({
      bridgeRef, inRoomRef, isHostRef: { current: false }, bridgeReady: true, bridgeKey: engine,
      src: { meta, episode, title: meta.name, url: "https://example.invalid/replacement.mp4" },
      transcodedUrl: null, season: 1, episode: 1, authKey: "fixture",
    });
    usePendingSeekApply({ ...load, bridgeRef, inRoomRef, durationSec: 3600 });
    return load.pendingResumeSec == null ? null :
      <ResumePrompt title={meta.name} resumeSec={load.pendingResumeSec} totalSec={3600} savedAt={updatedAt}
        onResume={() => load.acknowledgeResume("resume")} onStartOver={() => load.acknowledgeResume("start-over")}
        onRecap={(seconds) => load.acknowledgeResume(seconds)} />;
  }
  for (const [action, seconds] of [["Escape", 1394], ["Replay", 1349], ["Start Over", 0]] as const) {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    try {
      await act(async () => root.render(<Player />));
      expect(container.textContent).toContain("Resume from 23:14");
      expect(document.activeElement?.textContent).toBe("Resume from 23:14");
      expect(container.textContent).toContain("Replay the previous 45 seconds");
      await act(async () => {
        if (action === "Escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: action }));
        else Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.startsWith(action))!.click();
      });
      expect(bridge.seek).toHaveBeenLastCalledWith(seconds);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(readResumeEntry(meta.id, 1, 1)?.ms).toBe(1394000);
    } finally {
      await act(async () => root.unmount());
    }
  }
});
