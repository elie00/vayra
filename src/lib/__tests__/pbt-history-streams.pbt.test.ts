import { describe, expect, it } from "vitest";
import {
  array,
  assertProperty,
  boolean,
  elements,
  integer,
  nullable,
  oneOf,
  option,
  record,
  string,
  unicodeString,
} from "@/test-utils/pbt";
import { parseStream } from "@/lib/streams/parser";
import { hasUncachedMarker } from "@/lib/streams/cached";
import { applyTrust, type TrustOptions } from "@/lib/streams/trust";
import { computeCorpusStats, rankAndPick, scoreStream } from "@/lib/streams/scoring";
import { matchEpisodeFileIndex } from "@/lib/streams/episode-file";
import { canFallBackToLargest } from "@/lib/debrid/pick-file";
import type { DebridSlug, ParsedStream, Resolution, Source, Stream } from "@/lib/streams/types";

const RESOLUTIONS: Resolution[] = ["4K", "1080p", "720p", "480p", "SD"];
const SOURCES: Source[] = [
  "BluRay",
  "REMUX",
  "WEB-DL",
  "WEBRip",
  "BDRip",
  "HDRip",
  "DVDRip",
  "HDTV",
  "CAM",
  "TS",
  "HDTS",
  "TC",
  "SCR",
  "Other",
];
const DEBRIDS: DebridSlug[] = ["rd", "tb", "ad", "pm", "dl"];
const BAD_EXTS = [".exe", ".zip", ".rar", ".lnk", ".scr", ".bat", ".iso", ".img"];

const streamArb = record<Stream>({
  addonId: string({ minLength: 1, maxLength: 16 }),
  addonName: elements(["Torrentio", "MediaFusion", "Comet", "TorBox", "GenericAddon"]),
  name: option(unicodeString({ maxLength: 40 })),
  title: option(unicodeString({ maxLength: 60 })),
  description: option(unicodeString({ maxLength: 80 })),
  url: option(elements(["https://cdn.example.com/video.mkv", "https://cdn.example.com/movie.mp4"])),
  infoHash: option(elements(["0123456789abcdef0123456789abcdef01234567", "fedcba9876543210fedcba9876543210fedcba98"])),
  fileIdx: option(integer(0, 24)),
  addonPriority: option(integer(0, 10)),
  addonReturnIdx: option(integer(0, 50)),
  behaviorHints: option(
    record({
      filename: option(unicodeString({ maxLength: 48 })),
      videoSize: option(integer(-100, 30 * 1024 ** 3)),
    }),
  ),
});

const realisticTitleArb = oneOf(
  elements([
    "Inception.2010.2160p.UHD.BluRay.REMUX.HDR10.DV.TrueHD.7.1.Atmos-FLUX.mkv",
    "Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.H.265-NTb.mkv",
    "Oppenheimer.2023.1080p.HDCAM.x264-GROUP.mp4",
    "Show.Name.S02E05.720p.HDTV.x264-SYNCOPY.mkv",
    "Anime.Title.S01.Complete.1080p.BluRay.x265-SubsPlease",
    "Movie.2025.4K.WEB-DL.AAC2.0-YTS.mp4",
  ]),
  unicodeString({ minLength: 0, maxLength: 80 }),
);

const parsedStreamArb = record({
  addonId: elements(["torrentio", "comet", "mediafusion", "custom"]),
  addonName: elements(["Torrentio", "Comet", "MediaFusion", "Unknown"]),
  title: realisticTitleArb,
  name: option(unicodeString({ maxLength: 30 })),
  description: option(unicodeString({ maxLength: 50 })),
  url: option(elements(["https://stream.example.com/file.mkv", "https://stream.example.com/clip.mp4"])),
  infoHash: option(elements(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"])),
  resolution: elements(RESOLUTIONS),
  source: elements(SOURCES),
  size: nullable(integer(100 * 1024 ** 2, 40 * 1024 ** 3)),
  seeders: nullable(integer(0, 500)),
  year: nullable(integer(1950, 2027)),
  season: nullable(integer(1, 10)),
  episode: nullable(integer(1, 30)),
  seasonPack: boolean(),
  scamScore: integer(0, 100),
  isCachedRd: boolean(),
  isCachedTb: boolean(),
  addonPriority: option(integer(0, 8)),
  addonReturnIdx: option(integer(0, 40)),
  releaseGroupNormalized: nullable(elements(["flux", "ntb", "framestor", "yts", "random"])),
}).map((x): ParsedStream => ({
  addonId: x.addonId,
  addonName: x.addonName,
  title: x.title,
  name: x.name,
  description: x.description,
  url: x.url,
  infoHash: x.infoHash,
  addonPriority: x.addonPriority,
  addonReturnIdx: x.addonReturnIdx,
  parsedTitle: "Sample Title",
  episodeTitle: null,
  resolution: x.resolution,
  hdrFormat: null,
  codec: "HEVC",
  source: x.source,
  audio: { codec: "DD+", channels: 6 },
  audioLanguages: ["en"],
  size: x.size,
  seeders: x.seeders,
  cached: { rd: x.isCachedRd, tb: x.isCachedTb },
  inLibrary: {},
  container: "mkv",
  releaseGroup: x.releaseGroupNormalized,
  releaseGroupNormalized: x.releaseGroupNormalized,
  remux: x.source === "REMUX",
  edition: null,
  year: x.year,
  yearRange: null,
  season: x.season,
  episode: x.episode,
  seasonPack: x.seasonPack,
  discIndex: null,
  repackIteration: 0,
  proper: false,
  hardcoded: false,
  animeHash: null,
  scamScore: x.scamScore,
}));

describe("PBT history: streams parser, trust, scoring & episode matching", () => {
  it("[PBT-STR-01] parseStream never throws on adversarial/unicode/corrupted inputs and preserves identity", () => {
    assertProperty(
      streamArb,
      (raw) => {
        const parsed = parseStream(raw);
        expect(parsed.addonId).toBe(raw.addonId);
        expect(parsed.addonName).toBe(raw.addonName);
        expect(parsed.url).toBe(raw.url);
        expect(parsed.infoHash).toBe(raw.infoHash);
        expect(typeof parsed.parsedTitle).toBe("string");
        expect(Number.isFinite(parsed.scamScore)).toBe(true);
        if (parsed.size !== null) {
          expect(Number.isFinite(parsed.size) && parsed.size >= 0).toBe(true);
        }
        if (parsed.seeders !== null) {
          expect(Number.isFinite(parsed.seeders) && parsed.seeders >= 0).toBe(true);
        }
      },
      { name: "PBT-STR-01", runs: 180 },
    );
  });

  it("[PBT-STR-02] parseStream ignores non-positive behaviorHints.videoSize and parses unit sizes monotonically", () => {
    assertProperty(
      record({
        gb: integer(1, 50),
        badHint: integer(-5000, 0),
        title: unicodeString({ maxLength: 20 }),
      }),
      ({ gb, badHint, title }) => {
        const parsedBad = parseStream({
          addonId: "t",
          addonName: "Torrentio",
          title: `${title} 1080p`,
          behaviorHints: { videoSize: badHint },
        });
        expect(parsedBad.size === null || parsedBad.size >= 0).toBe(true);

        const sKb = parseStream({ addonId: "t", addonName: "Torrentio", title: `Film 1080p 💾 ${gb} KB` });
        const sMb = parseStream({ addonId: "t", addonName: "Torrentio", title: `Film 1080p 💾 ${gb} MB` });
        const sGb = parseStream({ addonId: "t", addonName: "Torrentio", title: `Film 1080p 💾 ${gb} GB` });
        if (sKb.size != null && sMb.size != null && sGb.size != null) {
          expect(sGb.size).toBeGreaterThan(sMb.size);
          expect(sMb.size).toBeGreaterThan(sKb.size);
        }
      },
      { name: "PBT-STR-02", runs: 150 },
    );
  });

  it("[PBT-STR-03] parseStream detects CAM/TS markers regardless of surrounding noise", () => {
    assertProperty(
      record({
        marker: elements(["CAM", "HDCAM", "TS", "HDTS", "TELESYNC", "CAMRip"]),
        prefix: string({ minLength: 1, maxLength: 16, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789 " }),
      }),
      ({ marker, prefix }) => {
        const parsed = parseStream({
          addonId: "a",
          addonName: "Torrentio",
          title: `${prefix} 2025 ${marker} 1080p x264.mkv`,
          url: "https://cdn.example.com/a.mkv",
        });
        expect(["CAM", "TS", "HDTS"]).toContain(parsed.source);
      },
      { name: "PBT-STR-03", runs: 150 },
    );
  });

  it("[PBT-STR-04] applyTrust partitions input cleanly (keep + rejected == input) and disabled bypasses all checks", () => {
    assertProperty(
      array(parsedStreamArb, { maxLength: 12 }),
      (streams) => {
        const res = applyTrust(streams, { kind: "movie", strict: true });
        expect(res.keep.length + res.rejected.length).toBe(streams.length);

        const disabledRes = applyTrust(streams, { disabled: true, kind: "movie", strict: true });
        expect(disabledRes.keep.length).toBe(streams.length);
        expect(disabledRes.rejected.length).toBe(0);
      },
      { name: "PBT-STR-04", runs: 150 },
    );
  });

  it("[PBT-STR-05] applyTrust always rejects streams with no playable source", () => {
    assertProperty(
      parsedStreamArb,
      (s) => {
        const noSource: ParsedStream = {
          ...s,
          url: undefined,
          infoHash: undefined,
          ytId: undefined,
          externalUrl: undefined,
          nzbUrl: undefined,
        };
        const res = applyTrust([noSource], {});
        expect(res.keep.length).toBe(0);
        expect(res.rejected[0]?.reason).toBe("no-playable-source");
      },
      { name: "PBT-STR-05", runs: 150 },
    );
  });

  it("[PBT-STR-06] applyTrust always rejects blacklisted executable/archive filename extensions", () => {
    assertProperty(
      record({
        stem: string({ minLength: 1, maxLength: 20, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789_-" }),
        ext: elements(BAD_EXTS),
        base: parsedStreamArb,
      }),
      ({ stem, ext, base }) => {
        const bad: ParsedStream = {
          ...base,
          url: "https://cdn.example.com/payload",
          title: "Clean Title 1080p WEB-DL",
          description: "",
          behaviorHints: { filename: `${stem}${ext}` },
        };
        const res = applyTrust([bad], {});
        expect(res.keep.length).toBe(0);
        expect(res.rejected[0]?.reason).toContain("suspicious-extension");
      },
      { name: "PBT-STR-06", runs: 150 },
    );
  });

  it("[PBT-STR-07] applyTrust always rejects uncached emoji markers and placeholder banners", () => {
    assertProperty(
      record({
        emoji: elements(["⬇", "⏳", "⌛", "⏬", "🔽", "📥", "☁"]),
        base: parsedStreamArb,
      }),
      ({ emoji, base }) => {
        const uncached: ParsedStream = {
          ...base,
          url: "https://cdn.example.com/movie.mkv",
          title: `${emoji} Movie 2024 1080p WEB-DL`,
          description: "",
        };
        const r1 = applyTrust([uncached], {});
        expect(r1.keep.length).toBe(0);

        const banner: ParsedStream = {
          ...base,
          url: "https://cdn.example.com/movie.mkv",
          title: "🚫 No streams found",
          description: "",
        };
        const r2 = applyTrust([banner], {});
        expect(r2.keep.length).toBe(0);
      },
      { name: "PBT-STR-07", runs: 150 },
    );
  });

  it("[PBT-STR-08] applyTrust rejects tiny size stubs (<5 MiB) and movie series-results (non-anime)", () => {
    assertProperty(
      record({
        tinyBytes: integer(0, 5 * 1024 ** 2 - 1),
        season: integer(1, 8),
        episode: integer(1, 24),
        base: parsedStreamArb,
      }),
      ({ tinyBytes, season, episode, base }) => {
        const stub: ParsedStream = {
          ...base,
          url: "https://cdn.example.com/v.mkv",
          title: "Movie 2024 1080p WEB-DL",
          description: "",
          behaviorHints: {},
          size: tinyBytes,
        };
        const r1 = applyTrust([stub], { kind: "movie" });
        expect(r1.keep.length).toBe(0);

        const seriesInMovie: ParsedStream = {
          ...base,
          url: "https://cdn.example.com/v.mkv",
          title: `Show S0${season}E0${episode} 1080p WEB-DL`,
          description: "",
          behaviorHints: {},
          size: 2 * 1024 ** 3,
          season,
          episode,
          seasonPack: false,
        };
        const r2 = applyTrust([seriesInMovie], { kind: "movie", isAnime: false });
        expect(r2.keep.length).toBe(0);
      },
      { name: "PBT-STR-08", runs: 150 },
    );
  });

  it("[PBT-STR-09] applyTrust rejects season/episode mismatches unless fileIdx is provided, and rejects fresh-cinema fakes", () => {
    assertProperty(
      record({
        expectedEpisode: integer(1, 12),
        otherEpisode: integer(13, 24),
        withFileIdx: boolean(),
        base: parsedStreamArb,
      }),
      ({ expectedEpisode, otherEpisode, withFileIdx, base }) => {
        const mismatch: ParsedStream = {
          ...base,
          url: "https://stream.example.com/ep.mkv",
          infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          fileIdx: withFileIdx ? 2 : undefined,
          title: `Show S01E${otherEpisode} 1080p WEB-DL`,
          description: "",
          behaviorHints: {},
          size: 2 * 1024 ** 3,
          season: 1,
          episode: otherEpisode,
          seasonPack: false,
          source: "WEB-DL",
          resolution: "1080p",
          audioLanguages: ["en"],
          scamScore: 0,
        };
        const opts: TrustOptions = {
          kind: "series",
          expectedSeason: 1,
          expectedEpisode,
          strict: true,
        };
        const res = applyTrust([mismatch], opts);
        if (!withFileIdx) {
          expect(res.keep.length).toBe(0);
          expect(res.rejected[0]?.reason).toContain("episode-mismatch");
        } else {
          expect(res.keep.length).toBe(1);
        }

        const todayIso = new Date().toISOString().slice(0, 10);
        const fakeBluray: ParsedStream = {
          ...mismatch,
          fileIdx: undefined,
          season: null,
          episode: null,
          seasonPack: false,
          source: "BluRay",
          year: new Date().getFullYear(),
          size: 8 * 1024 ** 3,
        };
        const rCinema = applyTrust([fakeBluray], {
          kind: "movie",
          releaseDate: todayIso,
          expectedYear: new Date().getFullYear(),
          strict: true,
        });
        expect(rCinema.keep.length).toBe(0);
        expect(rCinema.rejected[0]?.reason).toBe("fresh-cinema-fake-bluray");
      },
      { name: "PBT-STR-09", runs: 150 },
    );
  });

  it("[PBT-STR-10] scoreStream always produces finite non-NaN scores and respects reason delta summation", () => {
    assertProperty(
      record({
        streams: array(parsedStreamArb, { minLength: 1, maxLength: 10 }),
        activeDebrids: array(elements(DEBRIDS), { maxLength: 3 }),
      }),
      ({ streams, activeDebrids }) => {
        const opts = {
          activeDebrids,
          preferredLanguages: ["en"],
          bandwidthMbps: 50,
          releaseDate: "2024-06-01",
          mediaKind: "movie" as const,
          runtimeMinutes: 120,
        };
        const corpus = computeCorpusStats(streams, opts);
        for (const s of streams) {
          const scored = scoreStream(s, opts, corpus);
          expect(Number.isFinite(scored.score)).toBe(true);
          expect(Number.isNaN(scored.score)).toBe(false);
          const sum = scored.reasons.reduce((acc, r) => acc + r.delta, 0);
          expect(Math.abs(scored.score - sum)).toBeLessThan(1e-6);
        }
      },
      { name: "PBT-STR-10", runs: 150 },
    );
  });

  it("[PBT-STR-11] scoreStream penalizes scamScore monotonically and CAM/TS below WEB-DL", () => {
    assertProperty(
      record({
        scam: integer(1, 200),
        base: parsedStreamArb,
      }),
      ({ scam, base }) => {
        const clean: ParsedStream = {
          ...base,
          title: "Clean.Movie.2022.1080p.WEB-DL.x265.mkv",
          name: "Torrentio",
          description: "",
          behaviorHints: {},
          source: "WEB-DL",
          resolution: "1080p",
          scamScore: 0,
          size: 4 * 1024 ** 3,
          year: 2022,
        };
        const scammy: ParsedStream = { ...clean, scamScore: scam };
        const cam: ParsedStream = { ...clean, source: "CAM" };
        const opts = { activeDebrids: ["rd"] as DebridSlug[] };
        const sClean = scoreStream(clean, opts);
        const sScam = scoreStream(scammy, opts);
        const sCam = scoreStream(cam, opts);
        expect(sClean.score).toBeGreaterThan(sScam.score);
        expect(sClean.score).toBeGreaterThan(sCam.score);
      },
      { name: "PBT-STR-11", runs: 150 },
    );
  });

  it("[PBT-STR-12] rankAndPick selects a cached primary whenever any cached stream exists and preserves tier invariants", () => {
    assertProperty(
      record({
        streams: array(parsedStreamArb, { minLength: 1, maxLength: 12 }),
        activeDebrids: elements([["rd"], ["tb"], ["rd", "ad"]] as DebridSlug[][]),
        preferAac: boolean(),
      }),
      ({ streams, activeDebrids, preferAac }) => {
        const scored = streams.map((s) => scoreStream(s, { activeDebrids }));
        const picker = rankAndPick(scored, activeDebrids, preferAac, false);
        expect(picker.all.length).toBe(scored.length);

        const isCached = (st: ParsedStream) =>
          (st.url != null && !hasUncachedMarker(st)) || activeDebrids.some((d) => st.cached[d] === true);
        const anyCached = scored.some(isCached);
        if (anyCached) {
          expect(picker.primary).not.toBeNull();
          expect(isCached(picker.primary!)).toBe(true);
        } else {
          expect(picker.primary).toBeNull();
        }
        for (const [tierKey, item] of Object.entries(picker.byTier)) {
          if (item) expect(item.tier).toBe(tierKey);
        }
      },
      { name: "PBT-STR-12", runs: 150 },
    );
  });

  // Active bug discovered by PBT-STR-12 (seed=0x56415952):
  // `src/lib/streams/cached.ts:1` defines `UNCACHED_MARKER_RX` without the `/u`
  // regex flag, so the surrogate pair emoji `🔽`/`📥` splits into `\uD83D` and
  // falsely matches unrelated high-surrogate emojis like `🔥` (`U+1F525`).
  it.fails("[BUG-ACTIVE-01] hasUncachedMarker must not misclassify non-uncached emojis (🔥/🚀/📺) as uncached", () => {
    assertProperty(
      elements(["🔥", "🚀", "📺", "🎥", "💾", "🔊", "👍"]),
      (emoji) => {
        expect(hasUncachedMarker({ title: `Movie 2024 1080p ${emoji}` })).toBe(false);
      },
      { name: "BUG-ACTIVE-01", runs: 20 },
    );
  });

  it("[PBT-STR-13] rankAndPick descending score order is invariant when respectAddonOrder=false", () => {
    assertProperty(
      array(parsedStreamArb, { minLength: 2, maxLength: 12 }),
      (streams) => {
        const opts = { activeDebrids: ["rd"] as DebridSlug[] };
        const scored = streams.map((s) => scoreStream(s, opts));
        const picker = rankAndPick(scored, opts.activeDebrids, false, false);
        for (let i = 1; i < picker.all.length; i++) {
          expect(picker.all[i - 1]!.score).toBeGreaterThanOrEqual(picker.all[i]!.score);
        }
      },
      { name: "PBT-STR-13", runs: 150 },
    );
  });

  it("[PBT-STR-14] matchEpisodeFileIndex stays within bounds, prefers video files, and rejects ambiguous absolute matches", () => {
    assertProperty(
      record({
        season: integer(1, 9),
        episode: integer(1, 24),
        noiseYear: integer(1999, 2026),
      }),
      ({ season, episode, noiseYear }) => {
        const s = String(season).padStart(2, "0");
        const e = String(episode).padStart(2, "0");
        const names = [
          `Show.S${s}E${e}.nfo`,
          `Show.S${s}E${e}.1080p.WEB-DL.mkv`,
          `Other.S${s}E99.mkv`,
        ];
        const idx = matchEpisodeFileIndex(names, { season, episode });
        expect(idx).toBe(1);

        // Absolute matching must ignore noise numbers like year/1080p/x265
        const absNames = [`Anime - ${episode} [${noiseYear}] [1080p] [x265].mkv`, `Anime - 999 [1080p].mkv`];
        const absIdx = matchEpisodeFileIndex(absNames, { season: null, episode, absolute: episode });
        expect(absIdx).toBe(0);

        // Ambiguous multiple files matching same bare episode -> -1 (no guessing)
        const dupNames = [`Anime - ${episode} v1.mkv`, `Anime - ${episode} v2.mkv`];
        expect(matchEpisodeFileIndex(dupNames, { season: null, episode })).toBe(-1);
      },
      { name: "PBT-STR-14", runs: 150 },
    );
  });

  it("[PBT-STR-15] canFallBackToLargest blocks multi-file pack fallback when an episode is requested", () => {
    assertProperty(
      record({
        poolSize: integer(0, 25),
        episode: nullable(integer(1, 30)),
        season: nullable(integer(1, 10)),
      }),
      ({ poolSize, episode, season }) => {
        const allowed = canFallBackToLargest({ season, episode }, poolSize);
        if (poolSize <= 1) {
          expect(allowed).toBe(true);
        } else if (episode != null) {
          expect(allowed).toBe(false);
        } else {
          expect(allowed).toBe(true);
        }
      },
      { name: "PBT-STR-15", runs: 150 },
    );
  });
});
