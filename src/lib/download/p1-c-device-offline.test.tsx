// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isDeviceSettingKey, stripDeviceSettings } from "@/lib/settings/scopes";
import { mergeBackupSettings, sanitizeBackupEntry } from "@/lib/backup-safety";
import { completedDownloadFor, playableDownload, validatedDownloadSource } from "./offline-playback";
import type { DownloadItem } from "./downloads-store";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  dir: vi.fn(),
  startDownload: vi.fn(),
  downloadFileExists: vi.fn(),
  removeDownloadFile: vi.fn(),
  feedback: vi.fn(),
  torrentEngineAdd: vi.fn(),
  torrentEngineSelectMany: vi.fn(),
  localTorrentAllowed: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/path", () => ({ downloadDir: mocks.dir }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));
vi.mock("@/lib/app-feedback", () => ({ emitAppFeedback: mocks.feedback }));
vi.mock("@/lib/i18n", () => ({ t: (s: string) => s, useT: () => (s: string) => s, getUiLanguage: () => "en" }));
vi.mock("@/lib/platform", () => ({
  hasNativeDesktopUx: () => false,
  isMobileTauri: () => true,
  isAndroidTauri: () => true,
  pathSeparator: () => "/",
}));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ settings: { downloadDir: "/storage/emulated/0/Download" }, update: vi.fn() }),
}));
vi.mock("@/views/settings/shared", () => ({ ToggleRow: () => null }));
vi.mock("@/views/downloads/policy-controls", () => ({ DownloadPolicyControls: () => null }));
vi.mock("./video-download", () => ({
  startDownload: mocks.startDownload,
  downloadFileExists: mocks.downloadFileExists,
  removeDownloadFile: mocks.removeDownloadFile,
}));
vi.mock("./registry-backup", () => ({
  readBackup: vi.fn().mockResolvedValue(undefined),
  saveBackup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/torrent/local-engine", async (orig) => ({
  ...(await orig<typeof import("@/lib/torrent/local-engine")>()),
  torrentEngineAdd: mocks.torrentEngineAdd,
  torrentEngineSelectMany: mocks.torrentEngineSelectMany,
  retainTorrentForDownload: vi.fn().mockResolvedValue(undefined),
  releaseTorrentForDownload: vi.fn().mockResolvedValue(undefined),
  torrentEngineStats: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/torrent/stremio-stream", () => ({
  isVideoFile: (f: { name: string }) => /\.(mkv|mp4)$/i.test(f.name),
  localTorrentAllowed: mocks.localTorrentAllowed,
  trackersFromSources: () => [],
}));

import {
  configureDownloads,
  downloadSnapshot,
  enqueueDownload,
  isDiskFullError,
  removeDownload,
} from "./downloads-store";
import { runSeasonDownload } from "./season-download";
import { DownloadDirBar } from "@/views/downloads/download-dir-bar";
import type { Meta } from "@/lib/cinemeta";
import type { ScoredStream } from "@/lib/streams/types";

let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.invoke.mockResolvedValue(true);
  mocks.dir.mockResolvedValue("/storage/emulated/0/Download");
  mocks.downloadFileExists.mockResolvedValue(false);
  mocks.removeDownloadFile.mockResolvedValue(true);
  mocks.localTorrentAllowed.mockReturnValue(true);
  configureDownloads({ concurrent: 1, quotaGiB: 0 });
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = null;
  }
  for (const d of downloadSnapshot()) {
    await removeDownload(d.id);
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("P1-C device vs profile settings separation", () => {
  it("strips hardware/path/quota device settings from portable backups and preserves local ones on import", () => {
    expect(isDeviceSettingKey("mpvHwdec")).toBe(true);
    expect(isDeviceSettingKey("playerMacEdr")).toBe(true);
    expect(isDeviceSettingKey("playerRtxHdr")).toBe(true);
    expect(isDeviceSettingKey("audioDevice")).toBe(true);
    expect(isDeviceSettingKey("downloadDir")).toBe(true);
    expect(isDeviceSettingKey("streamCacheDir")).toBe(true);
    expect(isDeviceSettingKey("streamCacheMaxGb")).toBe(true);
    expect(isDeviceSettingKey("bandwidthMbps")).toBe(true);
    expect(isDeviceSettingKey("uiLanguage")).toBe(false);
    expect(isDeviceSettingKey("hideSpoilers")).toBe(false);

    const stripped = stripDeviceSettings({
      uiLanguage: "fr",
      mpvHwdec: "on",
      downloadDir: "/Users/mac/Downloads",
    });
    expect(stripped).toEqual({ uiLanguage: "fr" });

    const sanitized = sanitizeBackupEntry(
      "harbor.settings",
      JSON.stringify({
        uiLanguage: "fr",
        hideSpoilers: true,
        mpvHwdec: "off",
        playerMacEdr: true,
        bandwidthMbps: 150,
        downloadDir: "/Users/mac/Downloads",
      }),
      false,
    );
    expect(JSON.parse(sanitized!)).toEqual({ uiLanguage: "fr", hideSpoilers: true });

    // Even if an older backup carried device-local keys, mergeBackupSettings keeps the local device's values.
    const merged = JSON.parse(
      mergeBackupSettings(
        JSON.stringify({
          uiLanguage: "en",
          mpvHwdec: "auto",
          playerMacEdr: false,
          playerRtxHdr: true,
          downloadDir: "D:\\Videos",
          bandwidthMbps: 40,
        }),
        JSON.stringify({
          uiLanguage: "fr",
          mpvHwdec: "off",
          playerMacEdr: true,
          playerRtxHdr: false,
          downloadDir: "/Users/mac/Downloads",
          bandwidthMbps: 500,
        }),
      ),
    );
    expect(merged).toEqual({
      uiLanguage: "fr",
      mpvHwdec: "auto",
      playerMacEdr: false,
      playerRtxHdr: true,
      downloadDir: "D:\\Videos",
      bandwidthMbps: 40,
    });
  });
});

describe("P1-C offline downloads hardening & Android disk space", () => {
  it("pauses queued downloads immediately on ENOSPC without cascading failures", async () => {
    expect(isDiskFullError(new Error("ENOSPC: no space left on device"))).toBe(true);
    expect(isDiskFullError("write failed: os error 28")).toBe(true);
    expect(isDiskFullError("network reset")).toBe(false);

    let failFirst!: (err: Error) => void;
    mocks.startDownload.mockImplementationOnce(() => ({
      promise: new Promise<void>((_res, rej) => { failFirst = rej; }),
      abort: vi.fn(),
    }));
    const secondStartSpy = vi.fn(() => ({ promise: new Promise<void>(() => {}), abort: vi.fn() }));
    mocks.startDownload.mockImplementation(secondStartSpy);

    const meta = { id: "tt0141842", name: "The Sopranos", type: "series" } as Meta;
    const id1 = await enqueueDownload({ meta, episode: { season: 1, episode: 1 }, url: "https://cdn.invalid/e1.mkv" });
    const id2 = await enqueueDownload({ meta, episode: { season: 1, episode: 2 }, url: "https://cdn.invalid/e2.mkv" });

    failFirst(new Error("ENOSPC: no space left on device"));
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));

    const snap = downloadSnapshot();
    expect(snap.find((d) => d.id === id1)?.status).toBe("error");
    expect(snap.find((d) => d.id === id2)?.status).toBe("paused");
    expect(snap.find((d) => d.id === id2)?.error).toBe("Paused: not enough free storage.");
    expect(secondStartSpy).not.toHaveBeenCalled();
    expect(mocks.feedback).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error", text: "Download paused: not enough free storage." }),
    );
  });

  it("aborts P2P season download before selecting/queueing when free disk space is insufficient", async () => {
    mocks.torrentEngineAdd.mockResolvedValue({
      info_hash: "ABCDEF",
      stream_base: "http://127.0.0.1:9000",
      files: [
        { idx: 0, name: "Show.S01E01.mkv", length: 2 * 1024 ** 3 },
        { idx: 1, name: "Show.S01E02.mkv", length: 2 * 1024 ** 3 },
      ],
    });
    const progress = await runSeasonDownload({
      meta: { id: "tt1", name: "Show", type: "series" } as Meta,
      stream: { infoHash: "ABCDEF", sources: [] } as unknown as ScoredStream,
      episodes: [
        { season: 1, episode: 1 },
        { season: 1, episode: 2 },
      ],
      debrids: [],
      signal: new AbortController().signal,
      getAvailableSpace: async () => 1 * 1024 ** 3,
    });
    expect(progress.insufficientSpace).toEqual({
      requiredBytes: 4 * 1024 ** 3,
      availableBytes: 1 * 1024 ** 3,
    });
    expect(progress.queued).toBe(0);
    expect(mocks.torrentEngineSelectMany).not.toHaveBeenCalled();
  });

  it("matches completed downloads across tt* / tmdb:* aliases and restores sidecar subtitles", async () => {
    const item: DownloadItem = {
      id: "d-alias",
      metaId: "tmdb:1398",
      aliases: ["tt0141842"],
      subtitles: [{ url: "/Downloads/s01e01.fr.srt", lang: "fr" }],
      title: "The Sopranos",
      subtitle: "S1 · E01 · Pilot",
      poster: null,
      season: 1,
      episode: 1,
      streamLabel: "1080p",
      url: "https://cdn.invalid/s1e1.mkv",
      path: "/Downloads/The.Sopranos.S01E01.mkv",
      status: "done",
      receivedBytes: 2048,
      totalBytes: 2048,
      ratio: 1,
      bytesPerSec: 0,
      error: null,
      startedAt: 1,
    };

    expect(completedDownloadFor([item], "tt0141842", { season: 1, episode: 1 })).toBe(item);
    expect(completedDownloadFor([item], "tmdb:9999", { season: 1, episode: 1 }, ["tt0141842"])).toBe(item);

    const metaByImdb = { id: "tt0141842", type: "series" as const, name: "The Sopranos" };
    const validated = await validatedDownloadSource(item, metaByImdb, { season: 1, episode: 1 });
    expect(validated?.url).toBe(item.path);
    expect(validated?.subtitles).toEqual([{ url: "/Downloads/s01e01.fr.srt", lang: "fr" }]);

    const playable = await playableDownload([item], metaByImdb, { season: 1, episode: 1 });
    expect(playable?.url).toBe(item.path);
    expect(playable?.subtitles).toEqual([{ url: "/Downloads/s01e01.fr.srt", lang: "fr" }]);
  });

  it("displays available storage space in DownloadDirBar on Android (isMobileTauri)", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mocks.invoke.mockResolvedValue(12.5 * 1024 ** 3);
    const host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root!.render(<DownloadDirBar />));
    expect(mocks.invoke).toHaveBeenCalledWith("download_available_space", {
      path: "/storage/emulated/0/Download",
    });
    expect(host.textContent).toContain("{size} GB available");
  });
});
