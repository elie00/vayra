// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  alignSceneByDialogue,
  captureDialogueAnchor,
  clearDialogueAnchors,
  clearOutbox,
  clearSeriesLifecycle,
  enqueueStremioOutbox,
  evaluateContinuity,
  flushStremioOutbox,
  indexWatchedCues,
  isHiddenByLifecycle,
  resolveDetailSeriesTarget,
  searchWatchedScenes,
  setSeriesLifecycle,
} from "@/lib/continuity";
import { completedDownloadFor, validatedDownloadSource } from "@/lib/download/offline-playback";
import type { DownloadItem } from "@/lib/download/downloads-store";
import { getEpisodeProgress } from "@/lib/episode-progress";
import { disposeLumaStore, lumaStore } from "@/lib/luma/store";
import { readResumeEntry, saveResumeMs } from "@/lib/resume";
import { detectSoloEditionMismatch } from "@/views/player/solo-mismatch";

const mockLibraryPut = vi.fn(async (_authKey: string, _item: unknown) => undefined);
const mockLibraryGetOne = vi.fn(async (_authKey: string, _id: string) => null as unknown);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "download_file_valid" ? true : null)),
}));
vi.mock("@/lib/stremio", async () => {
  const actual = await vi.importActual<typeof import("@/lib/stremio")>("@/lib/stremio");
  return {
    ...actual,
    libraryGetOne: (authKey: string, id: string) => mockLibraryGetOne(authKey, id),
    libraryPut: (authKey: string, item: unknown) => mockLibraryPut(authKey, item),
  };
});

describe("Guide p. 17 E2E: One episode across 3 devices (Mac -> Android offline -> Rewind -> Cut shift -> Completion)", () => {
  beforeEach(() => {
    localStorage.clear();
    disposeLumaStore("default");
    clearOutbox();
    clearDialogueAnchors();
    clearSeriesLifecycle("tt0141842");
  });

  afterEach(() => {
    localStorage.clear();
    disposeLumaStore("default");
    clearOutbox();
    clearDialogueAnchors();
    clearSeriesLifecycle("tt0141842");
  });

  it("maintains one coherent truth across all 7 continuity stages without clobbering or spoilers", async () => {
    const t0 = Date.UTC(2026, 11, 22, 21, 42, 0);

    // 1) MacBook pauses The Sopranos S1 E1 at 23 min 14 s (1394s / 3600s = 38.7%).
    saveResumeMs("tt0141842", 1394_000, 1, 1, 3600_000);
    lumaStore("default").recordProgress({
      meta: { id: "tt0141842", type: "series", name: "Les Soprano" },
      episode: { season: 1, episode: 1 },
      positionMs: 1394_000,
      durationMs: 3600_000,
      finished: false,
      intent: "tick",
    });

    const targetOnMac = resolveDetailSeriesTarget({
      metaId: "tt0141842",
      metaName: "Les Soprano",
      title: "Les Soprano",
      animeCanonicalId: null,
      imdbId: "tt0141842",
      tmdbNumericId: 1398,
      isAnime: false,
      episodeHint: undefined,
      libraryItem: null,
      lumaDocument: lumaStore("default").getSnapshot().document,
      animeEpisodes: [],
      cinemetaVideos: undefined,
      stremioWatched: new Set(),
    });
    expect(targetOnMac).toEqual({ season: 1, episode: 1 });
    expect(readResumeEntry("tt0141842", 1, 1)?.ms).toBe(1394_000);

    // 2) Android offline resolves local copy via TMDB/IMDb alias with bundled offline subtitle.
    const offlineItem: DownloadItem = {
      id: "dl-s1e1",
      metaId: "tt0141842",
      aliases: ["tmdb:tv:1398"],
      title: "Les Soprano",
      subtitle: "S01E01",
      poster: null,
      season: 1,
      episode: 1,
      streamLabel: "1080p",
      url: "https://expired.cdn/s1e1.mkv",
      path: "/storage/vayra/Sopranos_S01E01.mkv",
      status: "done",
      receivedBytes: 2_000_000,
      totalBytes: 2_000_000,
      ratio: 1,
      bytesPerSec: 0,
      error: null,
      startedAt: t0,
      subtitles: [
        {
          id: "fr",
          lang: "fr",
          url: "https://subs.example/s1e1.fr.srt",
          localPath: "/storage/vayra/Sopranos_S01E01.fr.srt",
        },
      ],
    };
    const foundByTmdbAlias = completedDownloadFor([offlineItem], "tmdb:tv:1398", { season: 1, episode: 1 });
    expect(foundByTmdbAlias?.id).toBe("dl-s1e1");
    const offlineSrc = await validatedDownloadSource(
      foundByTmdbAlias!,
      { id: "tmdb:tv:1398", type: "series", name: "Les Soprano" },
      { season: 1, episode: 1 },
    );
    expect(offlineSrc?.subtitles?.[0].url).toBe("/storage/vayra/Sopranos_S01E01.fr.srt");
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("download_file_valid", expect.any(Object));

    // Index watched dialogue up to 23:14 — future lines stay invisible to Scene Memory.
    const macCues = [
      { start: 1390, end: 1396, text: "Tony discusses the ducks at Vesuvio restaurant." },
      { start: 2900, end: 2906, text: "Late episode spoiler that must never be indexed yet." },
    ];
    indexWatchedCues({
      metaId: "tt0141842",
      type: "series",
      title: "Les Soprano",
      season: 1,
      episode: 1,
      watchedFromSec: 1390,
      maxWatchedSec: 1394,
      cues: macCues,
    });
    expect(searchWatchedScenes("restaurant")).toHaveLength(1);
    expect(searchWatchedScenes("Late episode spoiler")).toHaveLength(0);

    // 3) Scenario B: phone rewinds voluntarily to 18:00 -> stops at 19:00 (1140s) while offline,
    // queuing the explicit_seek update in the persistent offline outbox.
    lumaStore("default").recordProgress({
      meta: { id: "tt0141842", type: "series", name: "Les Soprano" },
      episode: { season: 1, episode: 1 },
      positionMs: 1140_000,
      durationMs: 3600_000,
      finished: false,
      intent: "explicit_seek",
    });
    const now = Date.now();
    enqueueStremioOutbox(
      {
        _id: "tt0141842",
        name: "Les Soprano",
        type: "series",
        poster: "",
        removed: false,
        temp: false,
        _ctime: new Date(now).toISOString(),
        _mtime: new Date(now).toISOString(),
        state: {
          lastWatched: new Date(now).toISOString(),
          timeWatched: 1140_000,
          timeOffset: 1140_000,
          timesWatched: 0,
          flaggedWatched: 0,
          duration: 3600_000,
          video_id: "tt0141842:1:1",
          season: 1,
          episode: 1,
          watched: "",
        },
      },
      { updatedAt: now, explicitSeekAt: now },
    );

    // 4) Reconnect: flush outbox against remote 23:14 — explicitSeekAt wins and writes 19:00!
    mockLibraryGetOne.mockResolvedValueOnce({
      _id: "tt0141842",
      _mtime: new Date(now - 60_000).toISOString(),
      state: {
        lastWatched: new Date(now - 60_000).toISOString(),
        timeOffset: 1394_000,
        duration: 3600_000,
        video_id: "tt0141842:1:1",
        season: 1,
        episode: 1,
      },
    });
    const flushRes = await flushStremioOutbox("test-auth");
    expect(flushRes.flushed).toBe(1);
    expect(mockLibraryPut).toHaveBeenCalledWith(
      "test-auth",
      expect.objectContaining({
        _id: "tt0141842",
        state: expect.objectContaining({ timeOffset: 1140_000 }),
      }),
    );

    // An older remote tick (35:00) must NOT clobber our explicit_seek rewind (19:00).
    lumaStore("default").importResumes([
      {
        ref: { kind: "catalog", metaId: "tt0141842", mediaType: "series", episode: { season: 1, episode: 1 } },
        presentation: { title: "Les Soprano" },
        positionMs: 2100_000,
        durationMs: 3600_000,
        updatedAt: Date.now() - 10_000,
        deviceId: "macbook-other",
        sessionId: "sess-mac-older",
        revision: 1,
        intent: "tick",
      },
    ]);
    const afterRewindImport = lumaStore("default").getSnapshot().document.resumes[0];
    expect(afterRewindImport?.positionMs).toBe(1140_000);

    // Concurrent independent offline ticks from two different devices raise an explicit conflict.
    lumaStore("default").recordProgress({
      meta: { id: "tt0141842", type: "series", name: "Les Soprano" },
      episode: { season: 1, episode: 1 },
      positionMs: 1394_000,
      durationMs: 3600_000,
      finished: false,
      intent: "tick",
    });
    lumaStore("default").importResumes([
      {
        ref: { kind: "catalog", metaId: "tt0141842", mediaType: "series", episode: { season: 1, episode: 1 } },
        presentation: { title: "Les Soprano" },
        positionMs: 2100_000,
        durationMs: 3600_000,
        updatedAt: Date.now() - 5_000,
        deviceId: "macbook-other",
        sessionId: "sess-mac-offline-3",
        revision: 1,
        intent: "tick",
      },
    ]);
    expect((lumaStore("default").getSnapshot().conflicts ?? []).length).toBeGreaterThanOrEqual(1);

    // 5) Alternate source cut (+45s recap): mismatch detected AND dialogue alignment finds exact scene!
    const mismatch = detectSoloEditionMismatch({
      resumedAtSec: 1394,
      currentDurationSec: 3645,
      savedDurationSec: 3600,
      sameSource: false,
    });
    expect(mismatch?.kind).toBe("duration");
    const anchor = captureDialogueAnchor(macCues, 1394, { durationSec: 3600 });
    const shiftedCues = [
      { start: 10, end: 18, text: "Previously on The Sopranos" },
      { start: 1435, end: 1441, text: "Tony discusses the ducks at Vesuvio restaurant." },
    ];
    const aligned = alignSceneByDialogue(anchor, shiftedCues);
    expect(aligned.matched).toBe(true);
    if (aligned.matched) {
      expect(aligned.targetSec).toBe(1435);
    }

    // 6) Unified 4-state thresholds: 71% is NOT finished, 86% is watched AND still resumable, 91% completes!
    const at71 = evaluateContinuity({ positionMs: 2556_000, durationMs: 3600_000 });
    expect(at71.watched).toBe(false);
    expect(at71.completed).toBe(false);
    expect(at71.inProgress).toBe(true);

    const at86 = evaluateContinuity({ positionMs: 3096_000, durationMs: 3600_000 });
    expect(at86.watched).toBe(true);
    expect(at86.completed).toBe(false);
    expect(at86.inProgress).toBe(true);
    saveResumeMs("tt0141842", 3096_000, 1, 1, 3600_000);
    const ep86 = getEpisodeProgress("tt0141842", 1, 1, 60, null, new Set());
    expect(ep86.softWatched).toBe(true);
    expect(ep86.inProgress).toBe(true);
    expect(ep86.completed).toBe(false);

    const at91 = evaluateContinuity({ positionMs: 3276_000, durationMs: 3600_000 });
    expect(at91.watched).toBe(true);
    expect(at91.completed).toBe(true);
    expect(at91.inProgress).toBe(false);

    // 7) Non-destructive lifecycle pause preserves resume entry cleanly.
    setSeriesLifecycle("tt0141842", "paused");
    expect(isHiddenByLifecycle("tt0141842")).toBe(true);
    expect(readResumeEntry("tt0141842", 1, 1)?.ms).toBe(3096_000);
    clearSeriesLifecycle("tt0141842");
    expect(isHiddenByLifecycle("tt0141842")).toBe(false);
  });
});
