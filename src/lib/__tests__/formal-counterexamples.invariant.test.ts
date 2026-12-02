// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeBackupSettings, sanitizeBackupEntry } from "../backup-safety";
import { lruGet, lruSet } from "../cache";
import { loadCurfew, saveCurfew } from "../curfew";
import { ParentalProvider, useParental } from "../parental";
import { hashProfilePassword } from "../profile-password";
import { ProfilesProvider, useProfiles } from "../profiles";
import { parseStream } from "../streams/parser";
import { addonPriorityPoints } from "../streams/scoring/scoring-addons";
import { rankAndPick } from "../streams/scoring/scoring-rank";
import { scoreStream } from "../streams/scoring/scoring-stream";
import type { ParsedStream, ScoredStream } from "../streams/types";
import { getCachedMeta, invalidateLetterboxdCache, setCachedMeta } from "../stremboxd/cache";
import { CorrLru, shouldForward } from "../together/sync/anti-loop";
import { driftAction, extrapolateTarget, shouldApply } from "../together/sync/reconcile";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function todayKeyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

describe("Invariants corriges (perimetre exclusif)", () => {
  it("INV-16 [curfew.ts]: borne les secondes accumulees >= 0 et finies meme sur JSON corrompu", () => {
    const today = todayKeyLocal();
    for (const bad of [-500, -1, null, "abc", {}, [999], 1e309]) {
      localStorage.setItem(
        "harbor.curfew.kid1",
        JSON.stringify({ date: today, seconds: bad, unlocked: false }),
      );
      const loaded = loadCurfew("kid1");
      expect(loaded.date).toBe(today);
      expect(Number.isFinite(loaded.seconds)).toBe(true);
      expect(loaded.seconds).toBeGreaterThanOrEqual(0);
      expect(loaded.seconds).toBe(0);
    }

    saveCurfew("kid1", { date: today, seconds: -100, unlocked: false });
    expect(loadCurfew("kid1").seconds).toBe(0);

    saveCurfew("kid1", { date: today, seconds: Number.NaN, unlocked: false });
    expect(loadCurfew("kid1").seconds).toBe(0);

    saveCurfew("kid1", { date: today, seconds: Number.POSITIVE_INFINITY, unlocked: false });
    expect(loadCurfew("kid1").seconds).toBe(0);

    saveCurfew("kid1", { date: today, seconds: 1800, unlocked: false });
    expect(loadCurfew("kid1")).toEqual({ date: today, seconds: 1800, unlocked: false });
  });

  it("INV-17 [curfew.ts]: reinitialise le compteur lors d'un changement de jour / minuit", () => {
    localStorage.setItem(
      "harbor.curfew.kid1",
      JSON.stringify({ date: "1999-1-1", seconds: 7200, unlocked: true }),
    );
    expect(loadCurfew("kid1")).toEqual({
      date: todayKeyLocal(),
      seconds: 0,
      unlocked: false,
    });
  });

  it("INV-18 & INV-19 [parental.tsx]: refuse clearPin/setPin/setTabHidden tant que locked=true et isole entre profils", async () => {
    const pinHash = await hashProfilePassword("4242");
    localStorage.setItem(
      "harbor.profiles.v1",
      JSON.stringify({
        profiles: [
          {
            id: "p_a",
            name: "Profil A",
            avatar: null,
            color: "#7dd3fc",
            isPrimary: true,
            shareStremioWith: null,
            passwordHash: pinHash,
            hideContent: null,
            lockedTabs: { anime: true, liveTv: false, sports: false, adult: false },
            kid: null,
            createdAt: 1,
          },
          {
            id: "p_b",
            name: "Profil B",
            avatar: null,
            color: "#60a5fa",
            isPrimary: false,
            shareStremioWith: "p_a",
            passwordHash: pinHash,
            hideContent: null,
            lockedTabs: { anime: true, liveTv: false, sports: false, adult: false },
            kid: null,
            createdAt: 2,
          },
        ],
        activeId: "p_a",
      }),
    );

    let profilesApi!: ReturnType<typeof useProfiles>;
    let parentalApi!: ReturnType<typeof useParental>;
    function Probe() {
      profilesApi = useProfiles();
      parentalApi = useParental();
      return null;
    }

    const root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(
        createElement(
          ProfilesProvider,
          null,
          createElement(ParentalProvider, null, createElement(Probe)),
        ),
      );
    });

    expect(parentalApi.locked).toBe(true);

    // Z3 counterexample (action = 0/1/2): none of these may bypass lock when locked === true
    await act(async () => {
      parentalApi.setTabHidden("anime", false);
      parentalApi.clearPin();
      await parentalApi.setPin("0000");
    });
    expect(parentalApi.locked).toBe(true);
    expect(parentalApi.hasPin).toBe(true);
    expect(parentalApi.hiddenTabs.anime).toBe(true);

    // Wrong PIN keeps lock; real PIN unlocks only profile A
    expect(await act(async () => parentalApi.unlock("0000"))).toBe(false);
    expect(parentalApi.locked).toBe(true);
    expect(await act(async () => parentalApi.unlock("4242"))).toBe(true);
    expect(parentalApi.locked).toBe(false);

    // INV-19: switching to profile B must NOT inherit A's unlock
    await act(async () => {
      profilesApi.selectProfile("p_b");
    });
    expect(parentalApi.locked).toBe(true);

    await act(async () => root.unmount());
  });

  it("INV-24 [backup-safety.ts]: mergeBackupSettings bloque __proto__/constructor/prototype et patchs non-objets", () => {
    const cleanCurrent = JSON.stringify({ uiLanguage: "en", theme: { preset: "sage" } });

    // Z3 model: patchKey = "__proto__", patchIsPlainObject = true
    const protoPayload = '{"__proto__":{"polluted":true},"theme":{"__proto__":{"x":1},"preset":"nord"},"uiLanguage":"fr"}';
    const mergedRaw = mergeBackupSettings(cleanCurrent, protoPayload);
    const merged = JSON.parse(mergedRaw) as Record<string, unknown>;
    expect(merged.uiLanguage).toBe("fr");
    expect((merged.theme as Record<string, unknown>).preset).toBe("nord");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(merged, "__proto__")).toBe(false);

    // Non-record incoming patches must throw cleanly instead of corrupting settings
    expect(() => mergeBackupSettings(cleanCurrent, "null")).toThrow();
    expect(() => mergeBackupSettings(cleanCurrent, "[1,2,3]")).toThrow();
    expect(() => mergeBackupSettings(cleanCurrent, "42")).toThrow();

    // Excluded credentials never cross sanitizeBackupEntry
    expect(sanitizeBackupEntry("harbor.auth", '{"token":"secret"}', true)).toBeUndefined();
  });
});

describe("Contre-exemples Z3 corriges en Vague 2", () => {
  it("INV-02 [scoring-rank.ts + scoring-addons.ts]: gere NaN / +Infinity avec un ordre faible strict total", () => {
    const baseParsed: ParsedStream = {
      ...parseStream({
        addonId: "a1",
        addonName: "a1",
        title: "Movie 1080p WEB-DL HEVC",
        infoHash: "a".repeat(40),
      }),
      addonPriority: Number.NEGATIVE_INFINITY,
    };
    const pts = addonPriorityPoints(baseParsed);
    expect(pts.delta).toBe(0);

    const s1 = scoreStream(baseParsed, { activeDebrids: [] });
    const s2 = scoreStream({ ...baseParsed, addonId: "a2", addonName: "a2" }, { activeDebrids: [] });
    const sNan = { ...(s1 as ScoredStream), score: Number.NaN, addonPriority: 1 };
    const sMid = { ...(s1 as ScoredStream), score: 10, addonPriority: 2 };
    expect(Number.isFinite(s1.score)).toBe(true);

    const ranked = rankAndPick([sNan, sMid, s1, s2], []);
    expect(ranked.all).toHaveLength(4);
    expect(ranked.all[3]!.score).toBeNaN();
    expect(ranked.all[0]!.score).toBeGreaterThanOrEqual(ranked.all[1]!.score);
  });

  it("INV-15 [reconcile.ts]: borne extrapolateTarget >= 0 meme sous derive d'horloge (nowMs < anchorAtMs)", () => {
    const target = extrapolateTarget(
      {
        rev: 1,
        playing: true,
        positionSec: 0,
        rate: 1,
        buffering: false,
        ended: false,
        anchorAtMs: 1,
        updatedBy: "host",
        hostClientId: "host",
      },
      0,
    );
    expect(target).toBeGreaterThanOrEqual(0);
    expect(target).toBe(0);
  });

  it("INV-29 [cache.ts]: lruSet evince meme quand maxParam = NaN ou <= 0", () => {
    const m = new Map<string, number>();
    for (let i = 0; i < 10; i += 1) {
      lruSet(m, `k${i}`, i, Number.NaN);
    }
    expect(m.size).toBe(0);
  });
});

describe("Invariants prouves (modules TS annexes)", () => {
  it("INV-14 [anti-loop.ts & reconcile.ts]: suppression anti-boucle et convergence", () => {
    expect(shouldForward("local", "remote", 100, 500)).toBe(false);
    expect(shouldForward("local", "local", 100, 500)).toBe(false);
    expect(shouldForward("local", "local", 500, 500)).toBe(true);

    expect(shouldApply(5, 5)).toBe(false);
    expect(shouldApply(6, 5)).toBe(true);
    expect(driftAction(10, 15, { soft: 0.75, hard: 2.0 }, false)).toBe("hard");
    expect(driftAction(10, 15, { soft: 0.75, hard: 2.0 }, true)).toBe("suspend");

    const lru = new CorrLru(2);
    expect(lru.add({ member: "a", seq: 1 })).toBe(true);
    expect(lru.add({ member: "a", seq: 1 })).toBe(false);
  });

  it("INV-21 [web-proxy-policy.js]: rejette IP privees, loopback, link-local et IPv4-mapped IPv6", async () => {
    const policyModule = "../../../api/_lib/web-proxy-policy.js";
    const { webProxyTarget } = (await import(/* @vite-ignore */ policyModule)) as {
      webProxyTarget: (value: string) => URL | null;
    };
    expect(webProxyTarget("https://127.0.0.1/meta")).toBeNull();
    expect(webProxyTarget("https://10.0.0.1/meta")).toBeNull();
    expect(webProxyTarget("https://192.168.1.1/meta")).toBeNull();
    expect(webProxyTarget("https://169.254.169.254/latest/meta-data")).toBeNull();
    expect(webProxyTarget("https://[::1]/meta")).toBeNull();
    expect(webProxyTarget("https://[::ffff:127.0.0.1]/meta")).toBeNull();
    expect(webProxyTarget("https://[::ffff:169.254.169.254]/latest")).toBeNull();
    expect(webProxyTarget("http://v3-cinemeta.strem.io/manifest.json")).toBeNull();
    expect(webProxyTarget("https://v3-cinemeta.strem.io/manifest.json")?.hostname).toBe("v3-cinemeta.strem.io");
  });

  it("INV-28 & INV-30 [cache.ts & stremboxd/cache.ts]: LRU borne (max>=1) et TTL expiration", () => {
    const m = new Map<string, number>();
    lruSet(m, "a", 1, 2);
    lruSet(m, "b", 2, 2);
    expect(lruGet(m, "a")).toBe(1);
    lruSet(m, "c", 3, 2);
    expect([...m.keys()]).toEqual(["a", "c"]);

    invalidateLetterboxdCache();
    vi.spyOn(Date, "now").mockReturnValueOnce(1_000);
    setCachedMeta("tt1", { id: "tt1" });
    vi.spyOn(Date, "now").mockReturnValueOnce(1_000 + 60 * 60 * 1000 + 1);
    expect(getCachedMeta("tt1")).toBeUndefined();
  });
});
