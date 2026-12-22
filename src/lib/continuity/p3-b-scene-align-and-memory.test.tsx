// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  alignSceneByDialogue,
  captureDialogueAnchor,
  clearDialogueAnchors,
  clearSceneMemory,
  indexWatchedCues,
  searchWatchedScenes,
  type SubtitleCueLike,
} from "@/lib/continuity";
import { disposeLumaStore, lumaStore } from "@/lib/luma/store";
import { readResumeMs } from "@/lib/resume";
import { detectIntent } from "@/lib/search";
import { SoloDurationMismatchChip } from "@/views/player/duration-mismatch-chip";

const mockOpenPicker = vi.fn();
const mockOpenMeta = vi.fn();
vi.mock("@/lib/view", () => ({
  useView: () => ({
    openPicker: mockOpenPicker,
    openMeta: mockOpenMeta,
    openFilter: vi.fn(),
    openPlayer: vi.fn(),
  }),
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { tmdbKey: "" } }),
}));
vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) => {
    let out = key;
    for (const [k, v] of Object.entries(vars ?? {})) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  },
}));

import { PersonalIntentPanel } from "@/components/search/personal-intent-panel";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  disposeLumaStore("default");
  lumaStore("default").setRememberActivity(true);
  clearDialogueAnchors();
  clearSceneMemory();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  disposeLumaStore("default");
  clearDialogueAnchors();
  clearSceneMemory();
  vi.unstubAllGlobals();
});

describe("P3-B: Source-independent scene alignment across cuts", () => {
  const sourceACues: SubtitleCueLike[] = [
    { start: 1380, end: 1384, text: "You remember Vesuvio's restaurant?" },
    { start: 1392, end: 1397, text: "Tony, Artie is burning down the whole restaurant tonight." },
    { start: 1399, end: 1403, text: "Tell him to wait until we talk to Junior." },
  ];

  // Source B has a 45-second recap prepended at the start of the file!
  const sourceBCues: SubtitleCueLike[] = [
    { start: 12, end: 18, text: "Previously on The Sopranos..." },
    { start: 1425, end: 1429, text: "You remember Vesuvio's restaurant?" },
    { start: 1437, end: 1442, text: "Tony, Artie is burning down the whole restaurant tonight!" },
    { start: 1444, end: 1448, text: "Tell him to wait until we talk to Junior." },
  ];

  it("matches the equivalent narrative scene on a shifted alternate cut (+45s recap)", () => {
    const anchor = captureDialogueAnchor(sourceACues, 1394, { durationSec: 3600 });
    expect(anchor).not.toBeNull();
    const res = alignSceneByDialogue(anchor, sourceBCues);
    expect(res.matched).toBe(true);
    if (res.matched) {
      expect(res.method).toBe("dialogue");
      expect(res.targetSec).toBe(1437);
      expect(res.deltaSec).toBe(43);
      expect(res.confidence).toBeGreaterThanOrEqual(0.8);
    }
  });

  it("falls back to chapter-title alignment when target subtitles are absent", () => {
    const anchor = captureDialogueAnchor([], 1200, { chapterTitle: "Dinner at Vesuvio" });
    const res = alignSceneByDialogue(anchor, [], {
      targetChapters: [
        { startSec: 0, title: "Opening Credits" },
        { startSec: 1265, title: "Dinner at Vesuvio" },
      ],
    });
    expect(res.matched).toBe(true);
    if (res.matched) {
      expect(res.method).toBe("chapter");
      expect(res.targetSec).toBe(1265);
    }
  });

  it("does not guess when dialogue similarity is below threshold", () => {
    const anchor = captureDialogueAnchor(sourceACues, 1394);
    const unrelated: SubtitleCueLike[] = [
      { start: 1390, end: 1395, text: "Spaceship warp drive engaging in sector nine." },
    ];
    const res = alignSceneByDialogue(anchor, unrelated);
    expect(res.matched).toBe(false);
    if (!res.matched) {
      expect(res.fallbackSec).toBe(1394);
    }
  });

  it("renders 'Jump to matched scene' inside SoloDurationMismatchChip and seeks on click", async () => {
    const onJumpAligned = vi.fn();
    await act(async () => {
      root!.render(
        <SoloDurationMismatchChip
          mismatch={{
            kind: "duration",
            savedDurationSec: 3600,
            currentDurationSec: 3645,
            savedEdition: null,
            currentEdition: null,
            deltaSec: 45,
          }}
          alignedTarget={{ targetSec: 1437, deltaSec: 43, confidence: 0.94, matchedLine: "Vesuvio" }}
          casting={false}
          currentUrl="http://source-b"
          switcherOpen={false}
          onJumpAligned={onJumpAligned}
          onStartOver={vi.fn()}
          onFindCloser={vi.fn()}
        />,
      );
    });

    const jumpBtn = Array.from(host!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Jump to matched scene"),
    );
    expect(jumpBtn).toBeTruthy();
    await act(async () => {
      jumpBtn!.click();
    });
    expect(onJumpAligned).toHaveBeenCalledWith(1437);
  });
});

describe("P3-B: Spoiler-free Scene Memory indexing and search", () => {
  const cues: SubtitleCueLike[] = [
    { start: 620, end: 626, text: "Ils discutent calmement dans le restaurant italien de Vesuvio." },
    { start: 1850, end: 1856, text: "Unseen spoiler twist at the restaurant near the finale." },
  ];

  it("indexes strictly watched cues (<= maxWatchedSec) and skips Private Mode", () => {
    lumaStore("default").setRememberActivity(false);
    expect(
      indexWatchedCues({
        metaId: "tt0141842",
        type: "series",
        title: "Les Soprano",
        season: 1,
        episode: 1,
        watchedFromSec: 600, maxWatchedSec: 1200,
        cues,
      }),
    ).toBe(0);

    lumaStore("default").setRememberActivity(true);
    const count = indexWatchedCues({
      metaId: "tt0141842",
      type: "series",
      title: "Les Soprano",
      season: 1,
      episode: 1,
      watchedFromSec: 600, maxWatchedSec: 1200,
      cues,
    });
    expect(count).toBe(1);

    const hits = searchWatchedScenes("retrouve la scène où ils discutent dans un restaurant");
    expect(hits).toHaveLength(1);
    expect(hits[0].timestampSec).toBe(620);
    expect(hits[0].snippet).not.toContain("Unseen spoiler twist");
  });

  it("detects FR/EN scene memory intents and jumps directly to the scene timestamp from PersonalIntentPanel", async () => {
    const intent = detectIntent("Retrouve la scène où ils discutent dans un restaurant");
    expect(intent?.kind).toBe("scene_memory");

    indexWatchedCues({
      metaId: "tt0141842",
      type: "series",
      title: "Les Soprano",
      season: 1,
      episode: 1,
      watchedFromSec: 600, maxWatchedSec: 1200,
      cues,
    });

    mockOpenPicker.mockClear();
    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        <PersonalIntentPanel
          intent={intent as Extract<NonNullable<typeof intent>, { kind: "scene_memory" }>}
          onClose={onClose}
        />,
      );
    });

    expect(host!.textContent).toContain("Les Soprano");
    expect(host!.textContent).toContain("10:20");
    const jumpBtn = Array.from(host!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Jump to scene"),
    )!;
    await act(async () => {
      jumpBtn.click();
    });

    expect(readResumeMs("tt0141842", 1, 1)).toBe(0);
    expect(mockOpenPicker).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tt0141842" }),
      { season: 1, episode: 1 },
      { autoPlay: true, resume: true, handoffSec: 620 },
    );
    expect(onClose).toHaveBeenCalled();
  });
});
