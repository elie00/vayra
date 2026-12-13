import { describe, expect, it } from "vitest";
import type { ScoredStream } from "@/lib/streams/types";
import { collapseCloneClusters, deriveSpeedTier, pickSmartIntents } from "./smart-picks";
import { extractReleaseMeta } from "./stream-presentation";

function makeStream(overrides: Partial<ScoredStream> = {}): ScoredStream {
  return {
    addonId: "com.stremio.torrentio.addon",
    addonName: "Torrentio",
    infoHash: "1111111111111111111111111111111111111111",
    parsedTitle: "Nocturne",
    episodeTitle: null,
    resolution: "1080p",
    hdrFormat: null,
    codec: "HEVC",
    source: "WEB-DL",
    audio: { codec: "DD+", channels: 6 },
    audioLanguages: ["English"],
    size: Math.round(4 * 1024 ** 3),
    seeders: 45,
    cached: {},
    inLibrary: {},
    container: "mkv",
    releaseGroup: "FLUX",
    releaseGroupNormalized: "FLUX",
    remux: false,
    edition: null,
    year: 2024,
    yearRange: null,
    season: null,
    episode: null,
    seasonPack: false,
    discIndex: null,
    repackIteration: 0,
    proper: false,
    hardcoded: false,
    animeHash: null,
    scamScore: 0,
    score: 100,
    reasons: [],
    tier: "1080p",
    ...overrides,
  };
}

describe("deriveSpeedTier", () => {
  it("maps cached status and seeder thresholds to human speed tiers", () => {
    expect(deriveSpeedTier(extractReleaseMeta(makeStream({ cached: { realdebrid: true } })))).toBe(
      "instant",
    );
    expect(deriveSpeedTier(extractReleaseMeta(makeStream({ seeders: 80 })))).toBe("fast");
    expect(deriveSpeedTier(extractReleaseMeta(makeStream({ seeders: 22 })))).toBe("steady");
    expect(deriveSpeedTier(extractReleaseMeta(makeStream({ seeders: 3 })))).toBe("slow");
    expect(deriveSpeedTier(extractReleaseMeta(makeStream({ seeders: null, infoHash: undefined, url: "https://cdn.example/video.mp4" })))).toBe(
      "direct",
    );
  });
});

describe("collapseCloneClusters", () => {
  it("groups exact infoHash mirrors and identical cross-addon release clones with ordered backups", () => {
    const hashA = makeStream({
      addonName: "Torrentio",
      infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      title: "Movie.2024.2160p.WEB-DL.DV.x265-FLUX.mkv\n👤 90 💾 12.00 GB",
      resolution: "4K",
      size: 12 * 1024 ** 3,
      score: 180,
    });
    const hashAClone = makeStream({
      addonName: "Comet",
      infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      title: "Movie.2024.2160p.WEB-DL.DV.x265-FLUX.mkv\n⚡ RD 💾 12.00 GB",
      resolution: "4K",
      cached: { realdebrid: true },
      size: 12 * 1024 ** 3,
      score: 170,
    });
    const sameReleaseDifferentHash = makeStream({
      addonName: "MediaFusion",
      infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      title: "Movie.2024.2160p.WEB-DL.DV.x265-FLUX.mkv\n👤 40 💾 12.00 GB",
      resolution: "4K",
      size: 12 * 1024 ** 3,
      score: 150,
    });
    const distinct1080 = makeStream({
      addonName: "Torrentio",
      infoHash: "cccccccccccccccccccccccccccccccccccccccc",
      title: "Movie.2024.1080p.WEB-DL.x265-NTb.mkv\n👤 55 💾 3.80 GB",
      resolution: "1080p",
      size: Math.round(3.8 * 1024 ** 3),
      score: 140,
    });

    const clusters = collapseCloneClusters([hashA, hashAClone, sameReleaseDifferentHash, distinct1080]);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].primary).toBe(hashAClone);
    expect(clusters[0].backups).toEqual([hashA, sameReleaseDifferentHash]);
    expect(clusters[1].primary).toBe(distinct1080);
    expect(clusters[1].backups).toEqual([]);
  });
});

describe("pickSmartIntents", () => {
  it("picks Cinema + Smooth & fast + French audio when French is preferred and Cinema is VO", () => {
    const cinema4k = makeStream({
      infoHash: "1".repeat(40),
      resolution: "4K",
      audioLanguages: ["English"],
      size: 18 * 1024 ** 3,
      seeders: 110,
      score: 260,
    });
    const fast1080 = makeStream({
      infoHash: "2".repeat(40),
      resolution: "1080p",
      audioLanguages: ["English"],
      cached: { alldebrid: true },
      size: 4 * 1024 ** 3,
      seeders: 75,
      score: 210,
    });
    const french1080 = makeStream({
      infoHash: "3".repeat(40),
      resolution: "1080p",
      audioLanguages: ["French", "English"],
      size: 5 * 1024 ** 3,
      seeders: 40,
      score: 190,
    });

    const picks = pickSmartIntents(collapseCloneClusters([cinema4k, fast1080, french1080]), {
      preferredLanguages: ["French"],
      uiLanguage: "fr",
    });

    expect(picks.map((p) => p.intent)).toEqual(["cinema", "fast", "french"]);
    expect(picks.map((p) => p.cluster.primary)).toEqual([cinema4k, fast1080, french1080]);
  });

  it("picks Cinema + Smooth & fast + Compact when Cinema already provides French audio", () => {
    const cinema4kFr = makeStream({
      infoHash: "1".repeat(40),
      resolution: "4K",
      audioLanguages: ["French", "English"],
      size: 16 * 1024 ** 3,
      seeders: 120,
      score: 260,
    });
    const fast1080 = makeStream({
      infoHash: "2".repeat(40),
      resolution: "1080p",
      cached: { realdebrid: true },
      size: 6 * 1024 ** 3,
      seeders: 90,
      score: 210,
    });
    const light720 = makeStream({
      infoHash: "3".repeat(40),
      resolution: "720p",
      size: Math.round(1.4 * 1024 ** 3),
      seeders: 25,
      score: 130,
    });

    const picks = pickSmartIntents(collapseCloneClusters([cinema4kFr, fast1080, light720]), {
      preferredLanguages: ["French"],
      uiLanguage: "fr",
    });

    expect(picks.map((p) => p.intent)).toEqual(["cinema", "fast", "compact"]);
    expect(picks[2].cluster.primary).toBe(light720);
  });

  it("deprioritizes failed streams when healthy alternatives exist and handles single streams", () => {
    const bad = makeStream({ infoHash: "a".repeat(40), score: 300 });
    const good = makeStream({ infoHash: "b".repeat(40), score: 150 });
    const failed = new Map<ScoredStream, string | null>([[bad, "Timeout"]]);

    const picks = pickSmartIntents(collapseCloneClusters([bad, good]), { failedStreams: failed });
    expect(picks).toHaveLength(1);
    expect(picks[0].intent).toBe("cinema");
    expect(picks[0].cluster.primary).toBe(good);
  });
});
