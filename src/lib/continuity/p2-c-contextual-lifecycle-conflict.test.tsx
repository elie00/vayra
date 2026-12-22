// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSeriesLifecycle,
  evaluateContextualResume,
  getSeriesLifecycle,
  isHiddenByLifecycle,
  isStaleSeries,
  setSeriesLifecycle,
  staleAgeDays,
} from "@/lib/continuity";
import { disposeLumaStore, lumaStore } from "@/lib/luma/store";
import { readResumeEntry, saveResumeMs, clearResume } from "@/lib/resume";
import { ContextualResumeChip } from "@/views/player/contextual-resume-chip";
import { SyncConflictBanner } from "@/components/sync-conflict-banner";

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) => {
    let out = key;
    for (const [k, v] of Object.entries(vars ?? {})) out = out.replaceAll(`{${k}}`, String(v));
    return out;
  },
}));

const DAY_MS = 86_400_000;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  disposeLumaStore("default");
  clearSeriesLifecycle("tt0141842");
  clearResume("tt0141842", 1, 1);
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
  clearSeriesLifecycle("tt0141842");
  clearResume("tt0141842", 1, 1);
  vi.unstubAllGlobals();
});

describe("P2-C: Contextual resume advice & player chip", () => {
  it("classifies <3d as direct, 3–20d as rewind_offer (45s), and >=21d as long_break (60s)", () => {
    const now = Date.UTC(2026, 6, 15);
    expect(
      evaluateContextualResume({ resumedAtSec: 1200, lastPlayedAt: now - 2 * DAY_MS, now }),
    ).toEqual({ kind: "direct" });

    expect(
      evaluateContextualResume({ resumedAtSec: 30, lastPlayedAt: now - 10 * DAY_MS, now }),
    ).toEqual({ kind: "direct" });

    expect(
      evaluateContextualResume({ resumedAtSec: 1200, lastPlayedAt: now - 7 * DAY_MS, now }),
    ).toEqual({ kind: "rewind_offer", gapDays: 7, rewindSec: 45, targetSec: 1155 });

    expect(
      evaluateContextualResume({ resumedAtSec: 1200, lastPlayedAt: now - 25 * DAY_MS, now }),
    ).toEqual({ kind: "long_break", gapDays: 25, rewindSec: 60, targetSec: 1140 });
  });

  it("renders ContextualResumeChip with Rewind and Start over actions on long breaks", async () => {
    const onRewind = vi.fn();
    const onRestart = vi.fn();
    await act(async () => {
      root!.render(
        <ContextualResumeChip
          advice={{ kind: "long_break", gapDays: 24, rewindSec: 60, targetSec: 1140 }}
          currentUrl="https://cdn.example/ep1.mkv"
          casting={false}
          switcherOpen={false}
          onRewind={onRewind}
          onRestart={onRestart}
        />,
      );
    });

    expect(document.body.textContent).toContain("Paused 24 days ago");
    expect(document.body.textContent).toContain("Rewind 60s");
    expect(document.body.textContent).toContain("Start over");

    const rewindBtn = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Rewind 60s"),
    )!;
    await act(async () => rewindBtn.click());
    expect(onRewind).toHaveBeenCalledWith(1140);
    // Chip dismisses after taking action.
    expect(document.querySelector("[data-contextual-resume]")).toBeNull();
  });
});

describe("P2-C: Non-destructive series lifecycle (pause / abandon / snooze)", () => {
  it("hides paused/abandoned/snoozed titles while keeping resumeMs intact and resurfacing after snooze expires", () => {
    const now = Date.UTC(2026, 6, 15);
    saveResumeMs("tt0141842", 1_394_000, 1, 1, 3_600_000);

    expect(isStaleSeries(now - 35 * DAY_MS, now)).toBe(true);
    expect(staleAgeDays(now - 35 * DAY_MS, now)).toBe(35);
    expect(isStaleSeries(now - 5 * DAY_MS, now)).toBe(false);

    setSeriesLifecycle("tt0141842", "abandoned", { now });
    expect(isHiddenByLifecycle("tt0141842", now)).toBe(true);
    expect(getSeriesLifecycle("tt0141842", now)?.status).toBe("abandoned");
    // Resume position MUST survive lifecycle change!
    expect(readResumeEntry("tt0141842", 1, 1)?.ms).toBe(1_394_000);

    // Snooze for 14 days hides until expiry, then automatically resurfaces.
    setSeriesLifecycle("tt0141842", "snoozed", { snoozeDays: 14, now });
    expect(isHiddenByLifecycle("tt0141842", now + 7 * DAY_MS)).toBe(true);
    expect(isHiddenByLifecycle("tt0141842", now + 15 * DAY_MS)).toBe(false);

    // Clearing lifecycle (as on playback resume) restores active visibility immediately.
    setSeriesLifecycle("tt0141842", "paused", { now });
    clearSeriesLifecycle("tt0141842");
    expect(isHiddenByLifecycle("tt0141842", now)).toBe(false);
  });
});

describe("P2-C: Scenario B SyncConflictBanner UI", () => {
  it("renders concurrent offline progress conflict and syncs chosen position to LUMA + local resume", async () => {
    const store = lumaStore();
    const tLocal = Date.now() - 60_000;
    const tRemote = Date.now() - 55_000;

    // Record local progress (23:14) on this device.
    store.recordProgress({
      meta: { id: "tt0141842", type: "series", name: "The Sopranos" },
      episode: { season: 1, episode: 1 },
      positionMs: 23 * 60_000 + 14_000,
      durationMs: 60 * 60_000,
      finished: false,
      intent: "tick",
    });

    // Import concurrent offline progress (35:42) from another device within the conflict window.
    store.importResumes([
      {
        ref: { kind: "catalog", metaId: "tt0141842", mediaType: "series", episode: { season: 1, episode: 1 } },
        presentation: { title: "The Sopranos" },
        positionMs: 35 * 60_000 + 42_000,
        durationMs: 60 * 60_000,
        updatedAt: tRemote,
        deviceId: "android-phone-other",
        sessionId: "sess-remote-1",
        revision: 1,
        intent: "tick",
      },
    ]);
    void tLocal;

    expect((store.getSnapshot().conflicts ?? []).length).toBe(1);

    await act(async () => {
      root!.render(<SyncConflictBanner />);
    });

    expect(document.body.textContent).toContain("Two playback positions detected");
    expect(document.body.textContent).toContain("The Sopranos");
    expect(document.body.textContent).toContain("23:14");
    expect(document.body.textContent).toContain("35:42");

    // Pick the phone's 35:42 position.
    const remoteBtn = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("35:42"),
    )!;
    await act(async () => remoteBtn.click());

    expect((store.getSnapshot().conflicts ?? []).length).toBe(0);
    expect(readResumeEntry("tt0141842", 1, 1)?.ms).toBe(35 * 60_000 + 42_000);
    expect(document.querySelector("[data-sync-conflicts]")).toBeNull();
  });
});
