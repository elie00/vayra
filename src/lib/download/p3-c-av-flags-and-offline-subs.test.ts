// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { createExoBridge } from "@/lib/player/exo/bridge";
import { bundleDownloadSubtitles, isExpiredLinkError } from "./subtitle-bundler";
import { validatedDownloadSource } from "./offline-playback";
import type { DownloadItem } from "./downloads-store";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

beforeEach(() => {
  mockedInvoke.mockReset();
});

afterEach(() => {
  delete window.HarborExo;
  delete window.__HARBOR_EXO_EVENT__;
});

describe("P3-C: Android ExoPlayer track flags parity", () => {
  it("propagates forced, default, hearingImpaired, AD, commentary, codec, and channels onto TrackInfo", () => {
    window.HarborExo = {
      init: () => "ok",
      getState: () => "{}",
      destroy: () => "ok",
    };
    const bridge = createExoBridge();
    const el = document.createElement("div");
    bridge.attach(el);
    const snapshots: PlayerSnapshot[] = [];
    bridge.subscribe((s) => snapshots.push(s));

    window.__HARBOR_EXO_EVENT__?.({
      type: "state",
      state: {
        paused: false,
        position: 10,
        duration: 3600,
        audioTracks: [
          {
            id: "a:0:0",
            label: "English",
            lang: "en",
            selected: true,
            default: true,
            codec: "ec-3",
            channelCount: 6,
          },
          {
            id: "a:0:1",
            label: "English",
            lang: "en",
            selected: false,
            audioDescription: true,
            codec: "mp4a.40.2",
            channelCount: 2,
          },
        ],
        subTracks: [
          {
            id: "s:1:0",
            label: "Français",
            lang: "fr",
            selected: true,
            forced: true,
            codec: "application/x-subrip",
          },
          {
            id: "s:1:1",
            label: "English SDH",
            lang: "en",
            selected: false,
            hearingImpaired: true,
            codec: "text/vtt",
          },
        ],
      },
    });

    const latest = snapshots[snapshots.length - 1];
    expect(latest.audioTracks[0]).toMatchObject({
      codec: "ec-3",
      channelCount: 6,
      channels: "5.1",
      default: true,
    });
    expect(latest.audioTracks[1].label).toContain("(AD)");
    expect(latest.audioTracks[1].channels).toBe("2.0");

    expect(latest.subtitleTracks[0]).toMatchObject({
      forced: true,
      codec: "application/x-subrip",
    });
    expect(latest.subtitleTracks[1]).toMatchObject({
      hearingImpaired: true,
      codec: "text/vtt",
    });
    bridge.destroy();
  });
});

describe("P3-C: Offline subtitle bundling & expired link recovery", () => {
  it("detects HTTP 401/403/410 and expired-token download failures", () => {
    expect(isExpiredLinkError("HTTP 403 Forbidden")).toBe(true);
    expect(isExpiredLinkError(new Error("410 Gone: link has expired"))).toBe(true);
    expect(isExpiredLinkError("401 Unauthorized")).toBe(true);
    expect(isExpiredLinkError("Connection reset by peer")).toBe(false);
  });

  it("bundles up to 3 external subtitles as local sidecars and prefers localPath offline", async () => {
    mockedInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "download_write_subtitle_sidecar") {
        const a = args as { videoPath: string; lang: string; ext: string };
        return `${a.videoPath.replace(/\.mkv$/, "")}.${a.lang}.${a.ext}`;
      }
      if (cmd === "download_file_valid") return true;
      return null;
    });

    const bundled = await bundleDownloadSubtitles(
      "/downloads/Sopranos/S01E01.mkv",
      [
        { id: "fr1", lang: "fr", url: "https://subs.example/fr.srt" },
        { id: "en1", lang: "en", url: "https://subs.example/en.vtt" },
      ],
      async (url) => ({
        ok: true,
        text: async () =>
          url.endsWith(".vtt")
            ? "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello\n"
            : "1\n00:00:01,000 --> 00:00:03,000\nBonjour\n",
      }),
    );

    expect(bundled[0].localPath).toBe("/downloads/Sopranos/S01E01.fr.srt");
    expect(bundled[1].localPath).toBe("/downloads/Sopranos/S01E01.en.vtt");

    const item: DownloadItem = {
      id: "dl-1",
      metaId: "tt0141842",
      title: "The Sopranos",
      subtitle: "S01E01",
      poster: null,
      season: 1,
      episode: 1,
      streamLabel: "1080p",
      url: "https://cdn.example/video.mkv",
      path: "/downloads/Sopranos/S01E01.mkv",
      status: "done",
      receivedBytes: 1_000_000,
      totalBytes: 1_000_000,
      ratio: 1,
      bytesPerSec: 0,
      error: null,
      startedAt: Date.now(),
      subtitles: bundled,
    };

    const src = await validatedDownloadSource(item);
    expect(src?.subtitles?.[0].url).toBe("/downloads/Sopranos/S01E01.fr.srt");
    expect(src?.subtitles?.[1].url).toBe("/downloads/Sopranos/S01E01.en.vtt");
  });
});
