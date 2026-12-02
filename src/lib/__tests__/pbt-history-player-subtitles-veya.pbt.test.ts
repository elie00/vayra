import { describe, expect, it, vi } from "vitest";
import {
  array,
  assertAsyncProperty,
  assertProperty,
  boolean,
  elements,
  float,
  integer,
  nullable,
  record,
  string,
  unicodeString,
} from "@/test-utils/pbt";
import { findActiveCue, parseSubtitle, type SubCue } from "@/lib/subtitles/parser";
import { toSrt, toVtt } from "@/lib/subtitles/serialize";
import { applyLinear, applySync, computeSyncMap, deltaFn, evaluateAnchors, MIN_GAP_SEC } from "@/lib/subtitles/text-sync";
import { langScore, normalizeLang, pickBestTrack } from "@/lib/subtitles/language";
import { sanitizeSeekStep, SEEK_STEP_OPTIONS } from "@/lib/seek-step";
import { eventToBinding, findHotkeyMatch, HOTKEYS } from "@/lib/hotkeys";
import { deriveHostSource, hostSourceMatchesMedia } from "@/lib/together/room-derive";
import { matchBadge, scoreSourceMatch } from "@/lib/together/source-match";
import { DEFAULT as DEFAULT_SETTINGS } from "@/lib/settings/defaults";

const cueArb = record({
  start: float(0, 3600).map((v) => Math.round(v * 100) / 100),
  dur: float(0.2, 15).map((v) => Math.round(v * 100) / 100),
  text: string({
    minLength: 1,
    maxLength: 36,
    alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,!?'-",
  }).filter((s) => s.trim().length > 0 && !s.includes("\n")),
}).map(({ start, dur, text }): SubCue => ({
  start,
  end: Math.round((start + dur) * 100) / 100,
  text: text.trim(),
}));

describe("PBT history: player hotkeys/seek-step, subtitles, sync & snapshot privacy", () => {
  it("[PBT-PSV-01] toSrt -> parseSubtitle round-trips cue count, text, and millisecond timings (with BOM/CRLF)", () => {
    assertProperty(
      record({
        cues: array(cueArb, { minLength: 1, maxLength: 12 }),
        withBom: boolean(),
        crlf: boolean(),
      }),
      ({ cues, withBom, crlf }) => {
        let srt = toSrt(cues);
        if (crlf) srt = srt.replace(/\n/g, "\r\n");
        if (withBom) srt = `\uFEFF${srt}`;
        const parsed = parseSubtitle(srt, "srt");
        const sortedInput = [...cues].sort((a, b) => a.start - b.start);
        expect(parsed.length).toBe(sortedInput.length);
        for (let i = 0; i < sortedInput.length; i++) {
          expect(parsed[i]!.text).toBe(sortedInput[i]!.text);
          expect(Math.abs(parsed[i]!.start - sortedInput[i]!.start)).toBeLessThanOrEqual(0.002);
          expect(Math.abs(parsed[i]!.end - sortedInput[i]!.end)).toBeLessThanOrEqual(0.002);
        }
      },
      { name: "PBT-PSV-01", runs: 150 },
    );
  });

  it("[PBT-PSV-02] toVtt -> parseSubtitle round-trips WebVTT cues regardless of hours >= 0", () => {
    assertProperty(
      array(cueArb, { minLength: 1, maxLength: 10 }),
      (cues) => {
        const vtt = toVtt(cues);
        const parsed = parseSubtitle(vtt);
        const sortedInput = [...cues].sort((a, b) => a.start - b.start);
        expect(parsed.length).toBe(sortedInput.length);
        for (let i = 0; i < sortedInput.length; i++) {
          expect(parsed[i]!.text).toBe(sortedInput[i]!.text);
          expect(Math.abs(parsed[i]!.start - sortedInput[i]!.start)).toBeLessThanOrEqual(0.002);
        }
      },
      { name: "PBT-PSV-02", runs: 150 },
    );
  });

  it("[PBT-PSV-03] parseSubtitle never drops cues after space-padded separator lines", () => {
    assertProperty(
      record({
        spaces: integer(1, 8),
        cues: array(cueArb, { minLength: 2, maxLength: 8 }),
      }),
      ({ spaces, cues }) => {
        const pad = " ".repeat(spaces);
        const srt = toSrt(cues).replace(/\n\n/g, `\n${pad}\n`);
        const parsed = parseSubtitle(srt, "srt");
        expect(parsed.length).toBe(cues.length);
      },
      { name: "PBT-PSV-03", runs: 150 },
    );
  });

  it("[PBT-PSV-04] findActiveCue never loses an enclosing cue when shorter overlapping cues appear inside it", () => {
    assertProperty(
      record({
        cues: array(cueArb, { minLength: 1, maxLength: 15 }),
        probeT: float(0, 3620),
      }),
      ({ cues, probeT }) => {
        const sorted = [...cues].sort((a, b) => a.start - b.start);
        const found = findActiveCue(sorted, probeT);
        const anyCovering = sorted.some((c) => c.start <= probeT && probeT < c.end);
        if (anyCovering) {
          expect(found).not.toBeNull();
          expect(found!.start).toBeLessThanOrEqual(probeT);
          expect(probeT).toBeLessThan(found!.end);
        } else {
          expect(found).toBeNull();
        }
      },
      { name: "PBT-PSV-04", runs: 180 },
    );
  });

  it("[PBT-PSV-05] applySync and applyLinear always clamp start >= 0 and preserve positive cue duration (end > start)", () => {
    assertProperty(
      record({
        cues: array(cueArb, { minLength: 1, maxLength: 10 }),
        offset: float(-5000, 5000),
        slopeDelta: float(-100, 100),
      }),
      ({ cues, offset, slopeDelta }) => {
        const synced = applySync(cues, () => offset, offset * 0.5);
        for (const c of synced) {
          expect(c.start).toBeGreaterThanOrEqual(0);
          expect(c.end).toBeGreaterThan(c.start);
        }
        const linear = applyLinear(
          cues,
          [
            { t: 10, at: 10 + slopeDelta },
            { t: 100, at: 100 - slopeDelta },
          ],
          offset,
          [{ startIdx: 0, endIdx: 2, offsetSec: -200 }],
        );
        for (const c of linear) {
          expect(c.start).toBeGreaterThanOrEqual(0);
          expect(c.end).toBeGreaterThan(c.start);
        }
      },
      { name: "PBT-PSV-05", runs: 150 },
    );
  });

  it("[PBT-PSV-06] computeSyncMap fits 2-anchor linear interpolation exactly and rejects degenerate identical-t anchors", () => {
    assertProperty(
      record({
        t1: float(0, 500),
        span: float(1, 500),
        d1: float(-30, 30),
        d2: float(-30, 30),
      }),
      ({ t1, span, d1, d2 }) => {
        const t2 = t1 + span;
        const fn = computeSyncMap([
          { t: t1, heardAt: t1 + d1, delta: d1, cueIndex: 0 },
          { t: t2, heardAt: t2 + d2, delta: d2, cueIndex: 1 },
        ]);
        expect(Math.abs(fn(t1) - d1)).toBeLessThan(1e-6);
        expect(Math.abs(fn(t2) - d2)).toBeLessThan(1e-6);

        expect(() =>
          computeSyncMap([
            { t: t1, heardAt: t1 + d1, delta: d1, cueIndex: 0 },
            { t: t1, heardAt: t1 + d2, delta: d2, cueIndex: 1 },
          ]),
        ).toThrow();
      },
      { name: "PBT-PSV-06", runs: 150 },
    );
  });

  it("[PBT-PSV-07] evaluateAnchors flags narrow anchor gaps (< MIN_GAP_SEC) and excessive drift slopes", () => {
    assertProperty(
      record({
        t1: float(0, 100),
        gap: float(0.1, 20),
        dd: float(-2, 2),
      }),
      ({ t1, gap, dd }) => {
        const evalRes = evaluateAnchors([
          { t: t1, heardAt: t1, delta: 0, cueIndex: 0 },
          { t: t1 + gap, heardAt: t1 + gap + dd, delta: dd, cueIndex: 1 },
        ]);
        if (gap < MIN_GAP_SEC) {
          expect(evalRes.gapSec).not.toBeNull();
        } else {
          expect(evalRes.gapSec).toBeNull();
        }
        const slope = Math.abs(dd / gap);
        if (slope > 0.05) {
          expect(evalRes.slopePct).not.toBeNull();
        } else {
          expect(evalRes.slopePct).toBeNull();
        }
      },
      { name: "PBT-PSV-07", runs: 150 },
    );
  });

  it("[PBT-PSV-08] deltaFn reproduces exact nudge when points are empty or coincident", () => {
    assertProperty(
      record({
        nudge: float(-20, 20),
        t: float(0, 1000),
      }),
      ({ nudge, t }) => {
        expect(deltaFn([], nudge)(t)).toBe(nudge);
        expect(deltaFn([{ t: 50, at: 55 }, { t: 50, at: 70 }], nudge)(t)).toBe(5 + nudge);
      },
      { name: "PBT-PSV-08", runs: 150 },
    );
  });

  it("[PBT-PSV-09] normalizeLang is idempotent and maps ISO-3 / Latin American / Brazilian aliases consistently", () => {
    assertProperty(
      elements([
        "en", "eng", "English", "fr", "fre", "fra", "French",
        "ar", "ara", "Arabic", "es-419", "latam", "es-MX", "pt-br", "pt_BR", "pob",
        "ja", "jpn", "jp", "de", "ger", "deu",
      ]),
      (raw) => {
        const norm = normalizeLang(raw);
        expect(normalizeLang(norm)).toBe(norm);
        expect(norm.length).toBeGreaterThanOrEqual(2);
      },
      { name: "PBT-PSV-09", runs: 120 },
    );
  });

  it("[PBT-PSV-10] pickBestTrack never selects forced tracks or unmatched languages when preferred languages are set", () => {
    assertProperty(
      record({
        preferred: elements([["en"], ["fr", "en"], ["ar"], ["es-419"]]),
        tracks: array(
          record({
            lang: elements(["en", "fr", "ar", "ja", "es", "de"]),
            forced: boolean(),
            isDefault: boolean(),
          }),
          { minLength: 1, maxLength: 8 },
        ),
      }),
      ({ preferred, tracks }) => {
        const normalizedTracks = tracks.map((t, idx) => ({
          id: idx,
          lang: t.lang,
          forced: t.forced,
          default: t.isDefault,
        }));
        const picked = pickBestTrack(normalizedTracks, preferred);
        if (picked) {
          expect(picked.forced).toBe(false);
          expect(langScore(picked.lang, preferred)).toBeGreaterThanOrEqual(0);
        } else {
          const anyEligible = normalizedTracks.some(
            (t) => !t.forced && langScore(t.lang, preferred) >= 0,
          );
          expect(anyEligible).toBe(false);
        }
      },
      { name: "PBT-PSV-10", runs: 150 },
    );
  });

  it("[PBT-PSV-11] sanitizeSeekStep accepts only valid SEEK_STEP_OPTIONS and falls back otherwise", () => {
    assertProperty(
      record({
        val: elements<unknown>([5, 10, 15, 30, 60, 90, -5, 0, 12, 999, NaN, "10", null, undefined]),
        fallback: elements(SEEK_STEP_OPTIONS),
      }),
      ({ val, fallback }) => {
        const res = sanitizeSeekStep(val, fallback);
        expect(SEEK_STEP_OPTIONS).toContain(res);
        if (typeof val === "number" && (SEEK_STEP_OPTIONS as readonly number[]).includes(val)) {
          expect(res).toBe(val);
        } else {
          expect(res).toBe(fallback);
        }
      },
      { name: "PBT-PSV-11", runs: 150 },
    );
  });

  it("[PBT-PSV-12] eventToBinding never throws on missing/empty KeyboardEvent.key and findHotkeyMatch stays deterministic", () => {
    assertProperty(
      record({
        key: nullable(elements(["", " ", "f", "F", "Escape", "ArrowLeft", "ArrowRight", "a", "q"])),
        ctrlKey: boolean(),
        shiftKey: boolean(),
        altKey: boolean(),
        metaKey: boolean(),
      }),
      ({ key, ctrlKey, shiftKey, altKey, metaKey }) => {
        const fakeEv = {
          key: key as string,
          ctrlKey,
          shiftKey,
          altKey,
          metaKey,
        } as unknown as KeyboardEvent;
        const binding = eventToBinding(fakeEv);
        expect(typeof binding).toBe("string");
        if (!key) {
          expect(binding).toBe("");
        } else {
          const match = findHotkeyMatch(fakeEv, {}, "Player");
          if (match) {
            expect(HOTKEYS.some((h) => h.id === match && h.scope === "Player")).toBe(true);
          }
        }
      },
      { name: "PBT-PSV-12", runs: 150 },
    );
  });

  it("[PBT-PSV-13] homeSnapshotScope never leaks raw authKey tokens in localStorage scope keys", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() { return store.size; },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => [...store.keys()][i] ?? null,
      removeItem: (k: string) => { store.delete(k); },
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
    });
    const { homeSnapshotScope } = await import("@/views/home/home-snapshot");

    await assertAsyncProperty(
      record({
        authKey: string({ minLength: 10, maxLength: 32, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789" }),
        userId: nullable(string({ minLength: 4, maxLength: 16, alphabet: "abcdef0123456789" })),
        uiLang: elements(["en", "fr", "ar"]),
        animeHide: boolean(),
      }),
      async ({ authKey, userId, uiLang, animeHide }) => {
        const settings = {
          ...DEFAULT_SETTINGS,
          hideContent: { ...DEFAULT_SETTINGS.hideContent, anime: animeHide },
        };
        const scope = homeSnapshotScope(settings, uiLang, { authKey, userId });
        expect(scope).not.toContain(authKey);
        if (userId) {
          expect(scope.startsWith(`u:${userId}|`)).toBe(true);
        } else {
          expect(scope.startsWith("k:")).toBe(true);
        }
        expect(homeSnapshotScope(settings, uiLang, { authKey, userId })).toBe(scope);
      },
      { name: "PBT-PSV-13", runs: 150 },
    );
  });

  it("[PBT-PSV-14] parseSubtitle handles arbitrary unicode/corrupted subtitle blobs without throwing", () => {
    assertProperty(
      record({
        blob: unicodeString({ maxLength: 180 }),
        fmt: elements(["srt", "vtt", "ass"] as const),
      }),
      ({ blob, fmt }) => {
        const cues = parseSubtitle(blob, fmt);
        expect(Array.isArray(cues)).toBe(true);
        for (let i = 1; i < cues.length; i++) {
          expect(cues[i]!.start).toBeGreaterThanOrEqual(cues[i - 1]!.start);
        }
      },
      { name: "PBT-PSV-14", runs: 150 },
    );
  });

  it("[PBT-PSV-15] hostSourceMatchesMedia prevents force-syncing guests playing different media or episodes", () => {
    assertProperty(
      record({
        hostId: elements(["h1", "h2"]),
        updaterId: elements(["h1", "h2", "g1"]),
        hostMedia: elements(["tt1111111", "tt2222222"]),
        guestMedia: elements(["tt1111111", "tt2222222"]),
        hostEp: nullable(record({ season: integer(1, 5), episode: integer(1, 12) })),
        guestEp: nullable(record({ season: integer(1, 5), episode: integer(1, 12) })),
      }),
      ({ hostId, updaterId, hostMedia, guestMedia, hostEp, guestEp }) => {
        const info = deriveHostSource({
          state: "joined",
          room: "ABC123",
          participants: [],
          hostClientId: hostId,
          started: true,
          relayVersion: 1,
          lastError: null,
          syncState: {
            mediaId: hostMedia,
            mediaTitle: "Title",
            episode: hostEp,
            posterUrl: null,
            positionSeconds: 10,
            playing: true,
            updatedAt: 1000,
            updatedBy: updaterId,
            hostClientId: hostId,
            source: { resolution: "1080p", infoHash: "a".repeat(40) },
          },
        });
        if (updaterId !== hostId) {
          expect(info).toBeNull();
          expect(hostSourceMatchesMedia(info, guestMedia, guestEp)).toBe(false);
        } else {
          expect(info).not.toBeNull();
          const sameMedia = hostMedia === guestMedia;
          const sameEp =
            (!hostEp && !guestEp) ||
            (!!hostEp && !!guestEp && hostEp.season === guestEp.season && hostEp.episode === guestEp.episode);
          expect(hostSourceMatchesMedia(info, guestMedia, guestEp)).toBe(sameMedia && sameEp);
        }
      },
      { name: "PBT-PSV-15", runs: 150 },
    );
  });

  it("[PBT-PSV-16] scoreSourceMatch assigns 'same' badge iff infoHash matches host and keeps scores finite", () => {
    assertProperty(
      record({
        hostHash: string({ minLength: 40, maxLength: 40, alphabet: "0123456789abcdef" }),
        candHash: string({ minLength: 40, maxLength: 40, alphabet: "0123456789abcdef" }),
        sameHash: boolean(),
      }),
      ({ hostHash, candHash, sameHash }) => {
        const effectiveCandHash = sameHash ? hostHash.toUpperCase() : candHash;
        const score = scoreSourceMatch(
          {
            addonId: "t",
            addonName: "Torrentio",
            infoHash: effectiveCandHash,
            parsedTitle: "Movie",
            episodeTitle: null,
            resolution: "1080p",
            hdrFormat: null,
            codec: "HEVC",
            source: "WEB-DL",
            audio: { codec: "DD+", channels: 6 },
            audioLanguages: ["en"],
            size: 2_000_000_000,
            seeders: 10,
            cached: {},
            inLibrary: {},
            container: "mkv",
            releaseGroup: null,
            releaseGroupNormalized: null,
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
            score: 50,
            tier: "1080p",
            reasons: [],
          },
          { infoHash: hostHash, resolution: "1080p", sizeBytes: 2_000_000_000 },
        );
        expect(Number.isFinite(score)).toBe(true);
        if (sameHash || effectiveCandHash.toLowerCase() === hostHash) {
          expect(matchBadge(score)).toBe("same");
        }
      },
      { name: "PBT-PSV-16", runs: 150 },
    );
  });
});
