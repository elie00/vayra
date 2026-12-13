import { describe, expect, it, vi } from "vitest";
import type { CastDeviceInfo, TranscodeProfile } from "@/lib/cast";
import type { DeviceCaps } from "@/lib/cast/device-caps";
import type { PlayerSrc } from "@/lib/view";

const castMock = vi.hoisted(() => ({
  isFfmpegPresent: vi.fn(async () => true),
}));
vi.mock("@/lib/cast", () => castMock);

import {
  UNIVERSAL_SAFE_PROFILE,
  pickCastTranscodeProfile,
  resolveCompatibleCastUrl,
  type CastResolution,
} from "./cast-resolve";

const caps = {} as DeviceCaps;

const lgTv: CastDeviceInfo = {
  id: "dlna-lg",
  name: "[LG] webOS TV OLED55BX6LB",
  host: "192.168.1.152",
  port: 0,
  model: "LG TV (1.0)",
  kind: "dlna",
  control_url: "http://192.168.1.152:1676/AVTransport/control.xml",
  audio_only: false,
  unavailable_reason: null,
};

const mkvSrc: PlayerSrc = {
  meta: { id: "tt0434665", type: "series", name: "Bleach" } as unknown as PlayerSrc["meta"],
  url: "http://127.0.0.1:55151/stream/1ea3f49eae6bc9a1b995c5ca51d13d4697d11b22/0",
  title: "Bleach S01E01",
  streamRef: {
    infoHash: "1ea3f49eae6bc9a1b995c5ca51d13d4697d11b22",
    title: "Bleach.1080p.HEVC.EAC3.MKV",
    parsedTitle: "Bleach.1080p.HEVC.EAC3.MKV",
  },
};

describe("pickCastTranscodeProfile", () => {
  it("preserves the device-tuned profile for a transcode (no 1080p flattening)", () => {
    const profile: TranscodeProfile = {
      max_height: 2160,
      force_h264: false,
      force_aac: false,
      force_stereo: false,
    };
    const resolved: CastResolution = { kind: "transcode", url: "u", caps, profile, reasons: [] };
    expect(pickCastTranscodeProfile(resolved, { forceTranscode: true })).toEqual(profile);
    // Regression guard: a 4K HEVC-capable device must not be flattened to 1080p.
    expect(pickCastTranscodeProfile(resolved, { forceTranscode: true })).not.toEqual(
      UNIVERSAL_SAFE_PROFILE,
    );
  });

  it("falls back to the universal safe profile for a forced transcode with no device profile", () => {
    const resolved: CastResolution = { kind: "compat", url: "u", caps };
    expect(pickCastTranscodeProfile(resolved, { forceTranscode: true })).toEqual(
      UNIVERSAL_SAFE_PROFILE,
    );
  });

  it("returns undefined when no transcode is needed", () => {
    const resolved: CastResolution = { kind: "compat", url: "u", caps };
    expect(pickCastTranscodeProfile(resolved, { forceTranscode: false })).toBeUndefined();
  });
});

describe("resolveCompatibleCastUrl", () => {
  it("keeps the exact playing url and transcodes on incompatible LG DLNA streams instead of swapping", async () => {
    castMock.isFfmpegPresent.mockResolvedValueOnce(true);
    const res = await resolveCompatibleCastUrl(mkvSrc, lgTv, { width: 1280, height: 720 });
    expect(res.kind).toBe("transcode");
    if (res.kind === "transcode") {
      expect(res.url).toBe(mkvSrc.url);
    }
  });

  it("returns needs-ffmpeg instead of swapping when ffmpeg is missing", async () => {
    castMock.isFfmpegPresent.mockResolvedValueOnce(false);
    const res = await resolveCompatibleCastUrl(mkvSrc, lgTv, { width: 1280, height: 720 });
    expect(res.kind).toBe("needs-ffmpeg");
  });
});
