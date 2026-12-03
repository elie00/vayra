import { describe, expect, it } from "vitest";
import { parseStream } from "./parser-stream";
import {
  isSubOnlyFrench,
  parseAudioTag,
  parseLanguages,
  parseSubtitleLanguages,
} from "./parser-language";
import {
  extractTrackSummary,
  pickDownloadPresets,
} from "@/views/play-picker/stream-presentation";
import type { ScoredStream } from "../types";

describe("audio vs subtitle language parsing", () => {
  it("recognizes French dub tags (TRUEFRENCH, VFF, VFQ, VF2, VFI)", () => {
    for (const tag of ["TRUEFRENCH", "VFF", "VFQ", "VF2", "VFI"]) {
      const langs = parseLanguages(`Dune.2024.1080p.${tag}.WEB-DL-GRP`);
      expect(langs).toContain("French");
      expect(isSubOnlyFrench(`Dune.2024.1080p.${tag}.WEB-DL-GRP`)).toBe(false);
    }
    expect(parseAudioTag("Dune.2024.2160p.DV.MULTI.VFF.Atmos-FW")).toBe("VFF");
    expect(parseAudioTag("Dune.2024.1080p.TRUEFRENCH.WEB-DL")).toBe("TrueFrench");
    expect(parseAudioTag("Dune.2024.1080p.VFQ.BluRay")).toBe("VFQ");
  });

  it("separates VOSTFR / SUBFRENCH subtitles from French audio", () => {
    const parsed = parseStream({
      addonId: "t",
      addonName: "Torrentio",
      title: "Solo.Leveling.S01E01.1080p.WEBRip.ENG.VOSTFR-GRP",
    });
    expect(parsed.subtitleLanguages).toContain("French");
    expect(parsed.audioTag).toBe("VOSTFR");
    expect(parseSubtitleLanguages("Release.MULTISUB.1080p")).toContain("Multi");

    const scored = {
      ...parsed,
      score: 100,
      reasons: [],
      tier: "1080p" as const,
    } satisfies ScoredStream;
    const summary = extractTrackSummary(scored, ["French"]);
    expect(summary.audioCodes).not.toContain("FR");
    expect(summary.subtitleCodes).toEqual(["FR"]);
    expect(summary.audioDisplay).toBe("EN (VOSTFR)");
    expect(summary.subtitleDisplay).toBe("FR");
    expect(summary.hasFrench).toBe(true);
  });

  it("picks 3 distinct download presets (quality, balanced, light)", () => {
    const base = (res: ScoredStream["resolution"], gb: number, idx: number): ScoredStream => ({
      ...parseStream({ addonId: "t", addonName: "Torrentio", title: `Film.${res}.${idx}` }),
      resolution: res,
      size: Math.round(gb * 1024 ** 3),
      score: 100 - idx,
      reasons: [],
      tier: res === "4K" ? "4K" : res === "1080p" ? "1080p" : "720p",
    });

    const streams = [base("4K", 24, 0), base("1080p", 4.6, 1), base("1080p", 1.8, 2), base("720p", 0.9, 3)];
    const presets = pickDownloadPresets(streams);
    expect(presets.map((p) => p.kind)).toEqual(["quality", "balanced", "light"]);
    expect(presets[0].stream.size).toBe(streams[0].size);
    expect(presets[1].stream.size).toBe(streams[1].size);
    expect(presets[2].stream.size).toBe(streams[3].size);
  });
});
