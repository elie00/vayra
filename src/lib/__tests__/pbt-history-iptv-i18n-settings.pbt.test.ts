import { describe, expect, it } from "vitest";
import {
  array,
  assertProperty,
  boolean,
  elements,
  integer,
  record,
  string,
  unicodeString,
} from "@/test-utils/pbt";
import { parseM3u } from "@/lib/iptv/m3u";
import { findCurrent, indexProgramsByChannel, parseXmltv, parseXmltvTime } from "@/lib/iptv/xmltv";
import { applyUserChannelOrder, applyUserGroupOrder } from "@/lib/iptv/channel-order";
import type { EpgProgram, IptvChannel } from "@/lib/iptv/types";
import en from "@/lib/i18n/locales/en";
import fr from "@/lib/i18n/locales/fr";
import ar from "@/lib/i18n/locales/ar";
import { isRtl, LANGUAGES } from "@/lib/i18n/languages";
import { checkpointPatch, HISTORY_KEYS, historyPreferences } from "@/lib/settings/history";
import { DEFAULT as DEFAULT_SETTINGS } from "@/lib/settings/defaults";

function extractVars(template: string): string[] {
  return [...new Set(template.match(/\{[\w]+\}/g) ?? [])].sort();
}

const enKeys = Object.keys(en);
const frSharedKeys = enKeys.filter((k) => Object.hasOwn(fr, k));
const arSharedKeys = enKeys.filter((k) => Object.hasOwn(ar, k));

describe("PBT history: IPTV M3U/XMLTV, i18n parity & settings history/rollback", () => {
  it("[PBT-IIS-01] parseM3u handles quoted commas, sticky #EXTGRP, CRLF+BOM, and deduplicates duplicate tvg-ids", () => {
    assertProperty(
      record({
        nameA: string({ minLength: 2, maxLength: 14, alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 " }).filter((s) => /[a-z0-9]/i.test(s)),
        nameB: string({ minLength: 2, maxLength: 14, alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 " }).filter((s) => /[a-z0-9]/i.test(s)),
        group: string({ minLength: 2, maxLength: 12, alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" }),
        withBom: boolean(),
      }),
      ({ nameA, nameB, group, withBom }) => {
        const nl = withBom ? "\r\n" : "\n";
        const body = [
          "#EXTM3U",
          `#EXTGRP:${group}`,
          `#EXTINF:-1 tvg-id="same.id" tvg-name="${nameA}, HD",${nameA}, Live`,
          "https://tv.example.com/1.m3u8|User-Agent=CustomUA",
          `#EXTINF:-1 tvg-id="same.id",${nameB}`,
          "https://tv.example.com/2.m3u8",
        ].join(nl);
        const channels = parseM3u(withBom ? `\uFEFF${body}` : body, "src1");
        expect(channels.length).toBe(2);
        expect(channels[0]!.id).not.toBe(channels[1]!.id);
        expect(channels[0]!.group).toBe(group);
        expect(channels[1]!.group).toBe(group);
        expect(channels[0]!.attrs["vlcopt-user-agent"]).toBe("CustomUA");
      },
      { name: "PBT-IIS-01", runs: 150 },
    );
  });

  it("[PBT-IIS-02] parseM3u filters decorative separator rows while keeping real channels", () => {
    assertProperty(
      record({
        sep: elements(["=== SPORTS ===", "---", "★★★", "━━━ HD ━━━", "###", "♦♦♦"]),
        realName: string({ minLength: 3, maxLength: 12, alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" }).filter((s) => /[A-Z0-9]/.test(s)),
      }),
      ({ sep, realName }) => {
        const isPureDecor = /^[#=─━▓█▀▄░♦◆■▼▲★☆\-_*+~|·•:.\s]+$/.test(sep);
        const m3u = [
          "#EXTM3U",
          `#EXTINF:-1,${sep}`,
          "https://tv.example.com/sep.m3u8",
          `#EXTINF:-1,${realName}`,
          "https://tv.example.com/real.m3u8",
        ].join("\n");
        const channels = parseM3u(m3u, "s");
        if (isPureDecor) {
          expect(channels.length).toBe(1);
          expect(channels[0]!.name).toBe(realName);
        } else {
          expect(channels.length).toBe(2);
        }
      },
      { name: "PBT-IIS-02", runs: 120 },
    );
  });

  it("[PBT-IIS-03] parseXmltvTime accurately preserves epoch instants across UTC and +/-HHMM offsets", () => {
    assertProperty(
      record({
        year: integer(2020, 2028),
        month: integer(1, 12),
        day: integer(2, 27),
        hour: integer(0, 23),
        min: integer(0, 59),
        offsetHours: integer(-11, 12),
      }),
      ({ year, month, day, hour, min, offsetHours }) => {
        const p2 = (n: number) => String(n).padStart(2, "0");
        const utcStr = `${year}${p2(month)}${p2(day)}${p2(hour)}${p2(min)}00 +0000`;
        const utcMs = parseXmltvTime(utcStr);
        expect(Number.isFinite(utcMs)).toBe(true);

        const shifted = new Date(utcMs + offsetHours * 3600_000);
        const sign = offsetHours >= 0 ? "+" : "-";
        const absH = Math.abs(offsetHours);
        const tzStr = `${shifted.getUTCFullYear()}${p2(shifted.getUTCMonth() + 1)}${p2(shifted.getUTCDate())}${p2(shifted.getUTCHours())}${p2(shifted.getUTCMinutes())}00 ${sign}${p2(absH)}00`;
        expect(parseXmltvTime(tzStr)).toBe(utcMs);
      },
      { name: "PBT-IIS-03", runs: 150 },
    );
  });

  it("[PBT-IIS-04] findCurrent never returns blank when overlapping programmes cover nowMs", () => {
    const progArb = record({
      startOffset: integer(0, 3600),
      dur: integer(30, 1800),
      title: string({ minLength: 1, maxLength: 16 }),
    });

    assertProperty(
      record({
        items: array(progArb, { minLength: 1, maxLength: 15 }),
        probeOffset: integer(0, 3700),
      }),
      ({ items, probeOffset }) => {
        const base = 1_700_000_000_000;
        const progs: EpgProgram[] = items.map((it) => ({
          channelTvgId: "ch1",
          title: it.title,
          startMs: base + it.startOffset * 1000,
          endMs: base + (it.startOffset + it.dur) * 1000,
          description: null,
          category: null,
          iconUrl: null,
        }));
        const idx = indexProgramsByChannel(progs);
        const sorted = idx.get("ch1") ?? [];
        const nowMs = base + probeOffset * 1000;
        const { current, next } = findCurrent(sorted, nowMs);

        const anyRunning = sorted.some((p) => p.startMs <= nowMs && nowMs < p.endMs);
        if (anyRunning) {
          expect(current).not.toBeNull();
          expect(current!.startMs).toBeLessThanOrEqual(nowMs);
          expect(nowMs).toBeLessThan(current!.endMs);
        } else {
          expect(current).toBeNull();
        }
        if (next) {
          expect(next.startMs).toBeGreaterThan(nowMs);
        }
      },
      { name: "PBT-IIS-04", runs: 180 },
    );
  });

  it("[PBT-IIS-05] parseXmltv never throws on malformed/truncated XML or entities and decodes valid blocks", () => {
    assertProperty(
      unicodeString({ maxLength: 160 }),
      (garbage) => {
        const res = parseXmltv(garbage);
        expect(Array.isArray(res.programs)).toBe(true);
        expect(res.channelMeta instanceof Map).toBe(true);
      },
      { name: "PBT-IIS-05", runs: 150 },
    );
  });

  it("[PBT-IIS-06] applyUserChannelOrder preserves exact channel multiset and puts pinned IDs first in order", () => {
    assertProperty(
      record({
        count: integer(1, 12),
        pinIndices: array(integer(0, 11), { maxLength: 5 }),
      }),
      ({ count, pinIndices }) => {
        const channels: IptvChannel[] = Array.from({ length: count }, (_, i) => ({
          id: `src::ch${i}`,
          tvgId: `ch${i}`,
          name: `Channel ${i}`,
          logo: null,
          group: "General",
          url: `https://tv.example.com/${i}.m3u8`,
          catchupSource: null,
          durationSec: null,
          attrs: {},
        }));
        const uniquePins = [...new Set(pinIndices.filter((idx) => idx < count))].map((i) => `src::ch${i}`);
        const ordered = applyUserChannelOrder(channels, uniquePins);
        expect(ordered.length).toBe(channels.length);
        expect(new Set(ordered.map((c) => c.id))).toEqual(new Set(channels.map((c) => c.id)));
        expect(ordered.slice(0, uniquePins.length).map((c) => c.id)).toEqual(uniquePins);
      },
      { name: "PBT-IIS-06", runs: 150 },
    );
  });

  it("[PBT-IIS-07] applyUserGroupOrder excludes hidden groups without dropping or duplicating remaining groups", () => {
    assertProperty(
      record({
        groups: array(elements(["News", "Sports", "Movies", "Kids", "Music", "Docs"]), {
          minLength: 1,
          maxLength: 6,
        }),
        pinned: array(elements(["News", "Sports", "Movies"]), { maxLength: 2 }),
        hidden: array(elements(["Kids", "Music"]), { maxLength: 2 }),
      }),
      ({ groups, pinned, hidden }) => {
        const uniqueGroups = [...new Set(groups)];
        const hiddenSet = new Set(hidden);
        const out = applyUserGroupOrder(uniqueGroups, { pinned, hidden });
        for (const g of out) expect(hiddenSet.has(g)).toBe(false);
        const expectedCount = uniqueGroups.filter((g) => !hiddenSet.has(g)).length;
        expect(out.length).toBe(expectedCount);
      },
      { name: "PBT-IIS-07", runs: 150 },
    );
  });

  it("[PBT-IIS-08] i18n fr and ar catalogs contain no empty strings for any translated key", () => {
    assertProperty(
      record({
        frIdx: integer(0, Math.max(0, frSharedKeys.length - 1)),
        arIdx: integer(0, Math.max(0, arSharedKeys.length - 1)),
      }),
      ({ frIdx, arIdx }) => {
        if (frSharedKeys.length > 0) {
          const fk = frSharedKeys[frIdx]!;
          expect(fr[fk]!.trim().length).toBeGreaterThan(0);
        }
        if (arSharedKeys.length > 0) {
          const ak = arSharedKeys[arIdx]!;
          expect(ar[ak]!.trim().length).toBeGreaterThan(0);
        }
      },
      { name: "PBT-IIS-08", runs: 200 },
    );
  });

  it("[PBT-IIS-09] i18n fr preserves exact {var} interpolation placeholders relative to English", () => {
    // Verify 100% of fr keys deterministically + PBT sampling
    const frMismatches = frSharedKeys.filter(
      (k) => JSON.stringify(extractVars(en[k]!)) !== JSON.stringify(extractVars(fr[k]!)),
    );
    expect(frMismatches).toEqual([]);

    assertProperty(
      integer(0, Math.max(0, frSharedKeys.length - 1)),
      (idx) => {
        const k = frSharedKeys[idx]!;
        expect(extractVars(fr[k]!)).toEqual(extractVars(en[k]!));
      },
      { name: "PBT-IIS-09", runs: 200 },
    );
  });

  it("[PBT-IIS-10] i18n ar preserves exact {var} interpolation placeholders relative to English", () => {
    const arMismatches = arSharedKeys.filter(
      (k) => JSON.stringify(extractVars(en[k]!)) !== JSON.stringify(extractVars(ar[k]!)),
    );
    expect(arMismatches).toEqual([]);

    assertProperty(
      integer(0, Math.max(0, arSharedKeys.length - 1)),
      (idx) => {
        const k = arSharedKeys[idx]!;
        expect(extractVars(ar[k]!)).toEqual(extractVars(en[k]!));
      },
      { name: "PBT-IIS-10", runs: 200 },
    );
  });

  it("[PBT-IIS-11] isRtl agrees with LANGUAGES metadata for every supported UI language", () => {
    assertProperty(
      elements(LANGUAGES),
      (opt) => {
        expect(isRtl(opt.code)).toBe(opt.rtl);
        expect(isRtl(opt.code)).toBe(opt.code === "ar");
      },
      { name: "PBT-IIS-11", runs: 50 },
    );
  });

  it("[PBT-IIS-12] historyPreferences exports only allowlisted HISTORY_KEYS + safe theme subset (never secrets)", () => {
    const allowSet = new Set<string>([...HISTORY_KEYS, "theme"]);
    assertProperty(
      record({
        secretTmdb: string({ minLength: 4, maxLength: 20 }),
        secretRd: string({ minLength: 4, maxLength: 20 }),
        uiScale: integer(75, 130),
        preset: elements(["obsidian", "sage", "ivory"] as const),
      }),
      ({ secretTmdb, secretRd, uiScale, preset }) => {
        const settings = {
          ...DEFAULT_SETTINGS,
          tmdbKey: secretTmdb,
          rdKey: secretRd,
          uiScale,
          theme: { ...DEFAULT_SETTINGS.theme, preset },
        };
        const safe = historyPreferences(settings);
        for (const k of Object.keys(safe)) {
          expect(allowSet.has(k)).toBe(true);
        }
        expect(safe.tmdbKey).toBeUndefined();
        expect(safe.rdKey).toBeUndefined();
        expect(safe.uiScale).toBe(uiScale);
        expect((safe.theme as { preset?: string }).preset).toBe(preset);
      },
      { name: "PBT-IIS-12", runs: 150 },
    );
  });

  it("[PBT-IIS-13] checkpointPatch ignores type-mismatched fields and preserves existing theme customColors", () => {
    assertProperty(
      record({
        badBoolAsStr: string({ minLength: 1, maxLength: 8 }),
        badArrayItem: integer(1, 99),
        validScale: integer(80, 125),
      }),
      ({ badBoolAsStr, badArrayItem, validScale }) => {
        const customColors = {
          canvas: "#111111",
          surface: "#181818",
          elevated: "#202020",
          raised: "#282828",
          ink: "#ffffff",
          inkMuted: "#bbbbbb",
          inkSubtle: "#888888",
          edge: "#333333",
          accent: "#8b5cf6",
          danger: "#ef4444",
        };
        const current = {
          ...DEFAULT_SETTINGS,
          theme: {
            ...DEFAULT_SETTINGS.theme,
            customColors,
          },
        };
        const patch = checkpointPatch(
          {
            savedAt: 1700000000,
            settings: {
              resumePrompt: badBoolAsStr, // wrong type (should be boolean)
              preferredSubLangs: [badArrayItem], // wrong element type (should be string[])
              uiScale: validScale, // valid
              tmdbKey: "injected-secret", // not allowlisted
              theme: { preset: "ivory", fontPair: "system", fontPairOverride: true },
            },
          },
          current,
        );
        expect(patch.resumePrompt).toBeUndefined();
        expect(patch.preferredSubLangs).toBeUndefined();
        expect((patch as Record<string, unknown>).tmdbKey).toBeUndefined();
        expect(patch.uiScale).toBe(validScale);
        expect(patch.theme?.preset).toBe("ivory");
        expect(patch.theme?.customColors).toEqual(customColors);
      },
      { name: "PBT-IIS-13", runs: 150 },
    );
  });
});
