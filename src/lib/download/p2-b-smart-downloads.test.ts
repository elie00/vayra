// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";
import type { DownloadItem } from "@/lib/download/downloads-store";
import { auditSeasonDownloads } from "@/lib/download/season-download";
import {
  maybeSmartDownloadNextEpisode,
  resetSmartNextEpisodeSession,
} from "@/lib/download/smart-next-episode";
import { engineOptionsDiffer } from "@/lib/torrent/engine-config-sync";
import { isDeviceSettingKey, stripDeviceSettings } from "@/lib/settings/scopes";

function makeDl(partial: Partial<DownloadItem>): DownloadItem {
  return {
    id: "dl-1",
    metaId: "tt0141842",
    title: "The Sopranos",
    subtitle: "S01E01",
    poster: null,
    season: 1,
    episode: 1,
    streamLabel: "1080p",
    url: "https://example.invalid/s1e1.mkv",
    path: "/downloads/s1e1.mkv",
    status: "done",
    receivedBytes: 1_000_000,
    totalBytes: 1_000_000,
    ratio: 1,
    bytesPerSec: 0,
    error: null,
    startedAt: 1,
    ...partial,
  };
}

const SHOW: Meta = {
  id: "tt0141842",
  type: "series",
  name: "The Sopranos",
};

beforeEach(() => {
  localStorage.clear();
  resetSmartNextEpisodeSession();
});

describe("P2-B: Smart next-episode downloads", () => {
  it("skips when disabled, offline, or series has no downloaded episodes", async () => {
    const enqueue = vi.fn();
    expect(
      await maybeSmartDownloadNextEpisode({
        meta: SHOW,
        episode: { season: 1, episode: 1 },
        deps: { smartEnabled: false, enqueue },
      }),
    ).toEqual({ status: "skipped", reason: "disabled" });

    expect(
      await maybeSmartDownloadNextEpisode({
        meta: SHOW,
        episode: { season: 1, episode: 1 },
        deps: { smartEnabled: true, online: false, enqueue },
      }),
    ).toEqual({ status: "skipped", reason: "offline" });

    expect(
      await maybeSmartDownloadNextEpisode({
        meta: SHOW,
        episode: { season: 1, episode: 1 },
        deps: { smartEnabled: true, online: true, getDownloads: () => [], enqueue },
      }),
    ).toEqual({ status: "skipped", reason: "series-not-downloaded" });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("queues the next aired episode, respects low disk space, deduplicates, and optionally deletes the finished file", async () => {
    const ep1 = makeDl({ id: "dl-s1e1", season: 1, episode: 1, status: "done" });
    const nextEp: PlayEpisode = { season: 1, episode: 2, name: "46 Long", airDate: "1999-01-17" };
    const enqueue = vi.fn(async () => "dl-s1e2");
    const remove = vi.fn(async () => true);

    // Low disk space blocks queueing.
    const low = await maybeSmartDownloadNextEpisode({
      meta: SHOW,
      episode: { season: 1, episode: 1 },
      deps: {
        smartEnabled: true,
        online: true,
        getDownloads: () => [ep1],
        findActive: () => null,
        fetchAdjacent: async () => ({ prev: null, next: nextEp, current: null }),
        getAvailableSpace: async () => 100 * 1024 * 1024,
        resolveNextDirectUrl: async () => ({ url: "https://cdn.example/s1e2.mkv" }),
        enqueue,
        remove,
      },
    });
    expect(low).toEqual({ status: "skipped", reason: "low-disk-space" });
    expect(enqueue).not.toHaveBeenCalled();

    // Sufficient space queues S1E2 and deletes finished S1E1 when deleteWatched is true.
    const ok = await maybeSmartDownloadNextEpisode({
      meta: SHOW,
      episode: { season: 1, episode: 1 },
      deps: {
        smartEnabled: true,
        deleteWatched: true,
        online: true,
        getDownloads: () => [ep1],
        findActive: () => null,
        fetchAdjacent: async () => ({ prev: null, next: nextEp, current: null }),
        getAvailableSpace: async () => 2 * 1024 ** 3,
        resolveNextDirectUrl: async () => ({ url: "https://cdn.example/s1e2.mkv", streamLabel: "1080p" }),
        enqueue,
        remove,
      },
    });
    expect(ok).toEqual({ status: "queued", nextEpisode: nextEp, removedWatchedId: "dl-s1e1" });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("dl-s1e1");

    // Second call for the same next episode is deduplicated within the session.
    const dup = await maybeSmartDownloadNextEpisode({
      meta: SHOW,
      episode: { season: 1, episode: 1 },
      deps: {
        smartEnabled: true,
        online: true,
        getDownloads: () => [ep1],
        findActive: () => null,
        fetchAdjacent: async () => ({ prev: null, next: nextEp, current: null }),
        getAvailableSpace: async () => 2 * 1024 ** 3,
        resolveNextDirectUrl: async () => ({ url: "https://cdn.example/s1e2.mkv" }),
        enqueue,
        remove,
      },
    });
    expect(dup).toEqual({ status: "skipped", reason: "already-triggered" });
  });
});

describe("P2-B: Season download completeness audit & P2P upload cap scope", () => {
  it("reports missing aired episodes, failed transfers, and missing preferred subtitles while ignoring unaired episodes", () => {
    const episodes: PlayEpisode[] = [
      { season: 1, episode: 1, airDate: "2020-01-01" },
      { season: 1, episode: 2, airDate: "2020-01-08" },
      { season: 1, episode: 3, airDate: "2020-01-15" },
      { season: 1, episode: 4, airDate: "2020-01-22" },
      { season: 1, episode: 5, airDate: "2099-01-01" }, // unaired
    ];
    const downloads: DownloadItem[] = [
      makeDl({
        id: "d1",
        metaId: "tmdb:tv:1398",
        aliases: ["tt0141842"],
        season: 1,
        episode: 1,
        status: "done",
        subtitles: [{ url: "https://sub/fr.vtt", lang: "fr" }],
      }),
      makeDl({
        id: "d2",
        metaId: "tt0141842",
        season: 1,
        episode: 2,
        status: "done",
        subtitles: [{ url: "https://sub/en.vtt", lang: "en" }], // missing French
      }),
      makeDl({
        id: "d3",
        metaId: "tt0141842",
        season: 1,
        episode: 3,
        status: "error",
      }),
    ];

    const audit = auditSeasonDownloads({
      metaId: "tt0141842",
      episodes,
      downloads,
      preferredSubLangs: ["French"],
    });

    expect(audit.airedTotal).toBe(4);
    expect(audit.completedCount).toBe(2);
    expect(audit.failedEpisodes.map((e) => e.episode)).toEqual([3]);
    expect(audit.missingEpisodes.map((e) => e.episode)).toEqual([4]);
    expect(audit.missingSubtitleEpisodes.map((e) => e.episode)).toEqual([2]);
  });

  it("detects uploadLimitKbps drift and keeps upload cap + smart downloads device-scoped", () => {
    expect(
      engineOptionsDiffer(
        { dir: null, retentionHours: 24, maxGb: 0, uploadLimitKbps: 500 },
        { dir: null, retention_hours: 24, max_gb: 0, upload_limit_kbps: 0 },
      ),
    ).toBe(true);
    expect(
      engineOptionsDiffer(
        { dir: null, retentionHours: 24, maxGb: 0, uploadLimitKbps: 500 },
        { dir: null, retention_hours: 24, max_gb: 0, upload_limit_kbps: 500 },
      ),
    ).toBe(false);

    expect(isDeviceSettingKey("streamUploadLimitKbps")).toBe(true);
    expect(isDeviceSettingKey("smartDownloadNextEpisode")).toBe(true);
    const portable = stripDeviceSettings({
      streamUploadLimitKbps: 500,
      smartDownloadNextEpisode: true,
      hideSpoilers: true,
    });
    expect(portable).toEqual({ hideSpoilers: true });
  });
});
