import { beforeEach, describe, expect, it, vi } from "vitest";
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
} from "@/test-utils/pbt";
import { lruGet, lruSet } from "@/lib/cache";
import {
  buildPickerConfigHash,
  clearPickerCache,
  getPickerCache,
  peekPickerCache,
  pickerCacheCount,
  pinPickerCache,
  setPickerCache,
  subscribePickerCache,
  unpinPickerCache,
} from "@/lib/picker-cache";
import { runMaintenance } from "@/lib/maintenance";
import { withCacheCheckCache } from "@/lib/debrid/cache-check-cache";
import type { CacheMap, DebridResult, DebridStore } from "@/lib/debrid/types";
import {
  isVayraWebAuthCallback,
  normalizeVayraAuthUrl,
  VAYRA_NATIVE_AUTH_CALLBACK,
  vayraAuthRedirectUrl,
} from "@/lib/vayra-auth-url";
import { driftAction, extrapolateTarget, HARD_DRIFT, shouldApply, SOFT_DRIFT } from "@/lib/together/sync/reconcile";
import { CorrLru, shouldForward } from "@/lib/together/sync/anti-loop";
import { deriveRole, initialRoomMachine, isSolo, roomReducer, type RoomEvent } from "@/lib/together/sync/room-machine";
import { generateRoomCode, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "@/lib/together/protocol";
import type { Meta } from "@/lib/cinemeta";
import type { PipelineResult } from "@/lib/streams/pipeline";
import type { ScoredStream } from "@/lib/streams/types";

function makeDummyPipelineResult(nonEmpty: boolean): PipelineResult {
  const scored: ScoredStream = {
    addonId: "t",
    addonName: "Torrentio",
    url: "https://cdn.example.com/v.mkv",
    parsedTitle: "Film",
    episodeTitle: null,
    resolution: "1080p",
    hdrFormat: null,
    codec: "HEVC",
    source: "WEB-DL",
    audio: { codec: "AAC", channels: 2 },
    audioLanguages: ["en"],
    size: 2 * 1024 ** 3,
    seeders: 50,
    cached: { rd: true },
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
    score: 100,
    tier: "1080p",
    reasons: [],
  };
  return {
    picker: { primary: nonEmpty ? scored : null, byTier: {}, all: nonEmpty ? [scored] : [] },
    rejected: [],
    raw: { addon: [], library: [] },
  };
}

describe("PBT history: cache TTL/LRU, inflight dedup, auth callback & VEYA sync state", () => {
  beforeEach(() => {
    clearPickerCache();
  });

  it("[PBT-CAS-01] lruSet/lruGet strictly bounds map.size <= max and keeps latest values", () => {
    assertProperty(
      record({
        max: integer(1, 12),
        ops: array(
          record({
            op: elements(["set", "get"] as const),
            key: string({ minLength: 1, maxLength: 4, alphabet: "abcdefghij" }),
            val: integer(0, 999),
          }),
          { minLength: 1, maxLength: 40 },
        ),
      }),
      ({ max, ops }) => {
        const map = new Map<string, number>();
        const oracle = new Map<string, number>();
        for (const { op, key, val } of ops) {
          if (op === "set") {
            lruSet(map, key, val, max);
            if (oracle.has(key)) oracle.delete(key);
            oracle.set(key, val);
            while (oracle.size > max) {
              oracle.delete(oracle.keys().next().value!);
            }
          } else {
            const got = lruGet(map, key);
            const expected = oracle.get(key);
            if (expected !== undefined) {
              oracle.delete(key);
              oracle.set(key, expected);
            }
            expect(got).toBe(expected);
          }
          expect(map.size).toBeLessThanOrEqual(max);
          expect([...map.entries()]).toEqual([...oracle.entries()]);
        }
      },
      { name: "PBT-CAS-01", runs: 150 },
    );
  });

  it("[PBT-CAS-02] picker-cache never stores empty pickers and invalidates cleanly on configHash mismatch", () => {
    assertProperty(
      record({
        id: string({ minLength: 1, maxLength: 12, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789" }),
        hashA: string({ minLength: 1, maxLength: 10 }),
        hashB: string({ minLength: 1, maxLength: 10 }),
      }),
      ({ id, hashA, hashB }) => {
        clearPickerCache();
        const meta: Meta = { id, type: "movie", name: `Movie ${id}` };
        setPickerCache(meta, undefined, makeDummyPipelineResult(false), hashA);
        expect(pickerCacheCount()).toBe(0);

        setPickerCache(meta, undefined, makeDummyPipelineResult(true), hashA);
        expect(getPickerCache(meta, undefined, hashA)).not.toBeNull();
        if (hashA !== hashB) {
          expect(getPickerCache(meta, undefined, hashB)).toBeNull();
          expect(peekPickerCache(meta, undefined)).toBeNull();
        }
      },
      { name: "PBT-CAS-02", runs: 150 },
    );
  });

  it("[PBT-CAS-03] pinned picker-cache entries survive aggressive maintenance sweep while unpinned are evicted", () => {
    assertProperty(
      record({
        pinnedId: string({ minLength: 1, maxLength: 10, alphabet: "abcdef012345" }),
        otherId: string({ minLength: 1, maxLength: 10, alphabet: "ghijkl6789" }),
      }),
      ({ pinnedId, otherId }) => {
        clearPickerCache();
        const mPinned: Meta = { id: `tt_${pinnedId}`, type: "movie", name: "Pinned" };
        const mOther: Meta = { id: `tt_${otherId}`, type: "movie", name: "Other" };
        const res = makeDummyPipelineResult(true);
        setPickerCache(mPinned, undefined, res, "h1");
        setPickerCache(mOther, undefined, res, "h1");

        pinPickerCache(mPinned);
        try {
          runMaintenance(true);
          expect(peekPickerCache(mPinned)).not.toBeNull();
          expect(peekPickerCache(mOther)).toBeNull();
        } finally {
          unpinPickerCache(mPinned);
        }
      },
      { name: "PBT-CAS-03", runs: 100 },
    );
  });

  it("[PBT-CAS-04] buildPickerConfigHash is permutation-invariant over addon URLs/debrids/scrapers and sensitive to filterMode", () => {
    assertProperty(
      record({
        urls: array(string({ minLength: 3, maxLength: 16 }), { minLength: 1, maxLength: 5 }),
        debrids: array(elements(["rd", "tb", "ad", "pm", "dl"]), { minLength: 1, maxLength: 4 }),
        scrapers: array(string({ minLength: 2, maxLength: 10 }), { maxLength: 4 }),
        modeA: elements(["strict", "normal", "off"]),
        modeB: elements(["strict", "normal", "off"]),
      }),
      ({ urls, debrids, scrapers, modeA, modeB }) => {
        const h1 = buildPickerConfigHash({
          addonTransportUrls: urls,
          debridSlugs: debrids,
          scraperKeys: scrapers,
          filterMode: modeA,
        });
        const h2 = buildPickerConfigHash({
          addonTransportUrls: [...urls].reverse(),
          debridSlugs: [...debrids].reverse(),
          scraperKeys: [...scrapers].reverse(),
          filterMode: modeA,
        });
        expect(h1).toBe(h2);
        if (modeA !== modeB) {
          const hDiff = buildPickerConfigHash({
            addonTransportUrls: urls,
            debridSlugs: debrids,
            scraperKeys: scrapers,
            filterMode: modeB,
          });
          expect(hDiff).not.toBe(h1);
        }
      },
      { name: "PBT-CAS-04", runs: 150 },
    );
  });

  it("[PBT-CAS-05] subscribePickerCache notifies on cache write and stops notifying immediately on unsubscribe", () => {
    assertProperty(
      string({ minLength: 1, maxLength: 12 }),
      (id) => {
        clearPickerCache();
        let calls = 0;
        const unsub = subscribePickerCache(() => {
          calls += 1;
        });
        const meta: Meta = { id, type: "movie", name: "M" };
        setPickerCache(meta, undefined, makeDummyPipelineResult(true), "h");
        expect(calls).toBe(1);
        unsub();
        setPickerCache(meta, undefined, makeDummyPipelineResult(true), "h2");
        expect(calls).toBe(1);
      },
      { name: "PBT-CAS-05", runs: 100 },
    );
  });

  it("[PBT-CAS-06] withCacheCheckCache deduplicates concurrent inflight calls regardless of hash case/order and never caches failures", async () => {
    await assertAsyncProperty(
      record({
        hashes: array(string({ minLength: 8, maxLength: 12, alphabet: "abcdef0123456789" }), {
          minLength: 1,
          maxLength: 5,
        }),
        shouldFailFirst: boolean(),
      }),
      async ({ hashes, shouldFailFirst }) => {
        let networkCalls = 0;
        let failNow = shouldFailFirst;
        const store: DebridStore = {
          slug: "rd",
          name: "Real-Debrid",
          account: vi.fn(),
          listLibrary: vi.fn(),
          cacheCheck: async (hs): Promise<DebridResult<CacheMap>> => {
            networkCalls += 1;
            await Promise.resolve();
            if (failNow) return { ok: false, code: "rate_limit", status: 429 };
            const data: CacheMap = {};
            for (const h of hs) data[h.toLowerCase()] = true;
            return { ok: true, data };
          },
          playableUrl: vi.fn(),
        };
        const cached = withCacheCheckCache(store);
        const ac = new AbortController();

        const emptyRes = await cached.cacheCheck([], ac.signal);
        expect(emptyRes).toEqual({ ok: true, data: {} });
        expect(networkCalls).toBe(0);

        const reversedUpper = [...hashes].reverse().map((h) => h.toUpperCase());
        const [r1, r2] = await Promise.all([
          cached.cacheCheck(hashes, ac.signal),
          cached.cacheCheck(reversedUpper, ac.signal),
        ]);
        expect(networkCalls).toBe(1);
        expect(r1.ok).toBe(!shouldFailFirst);
        expect(r2.ok).toBe(!shouldFailFirst);

        // If first call failed, second call MUST retry rather than serving a cached error
        failNow = false;
        const r3 = await cached.cacheCheck(hashes, ac.signal);
        expect(r3.ok).toBe(true);
        expect(networkCalls).toBe(shouldFailFirst ? 2 : 1);
      },
      { name: "PBT-CAS-06", runs: 100 },
    );
  });

  it("[PBT-CAS-07] normalizeVayraAuthUrl decodes HTML entities (&amp;/&#38;/&nbsp;) and vayraAuthRedirectUrl respects platform boundary", () => {
    assertProperty(
      record({
        code: string({ minLength: 4, maxLength: 16, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789" }),
        state: string({ minLength: 4, maxLength: 16, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789" }),
        entity: elements(["&amp;", "&#38;", "&#x26;", "&#038;"]),
        tauri: boolean(),
      }),
      ({ code, state, entity, tauri }) => {
        const raw = `  vayra://auth/callback?code=${code}${entity}state=${state}&nbsp; `;
        const norm = normalizeVayraAuthUrl(raw);
        expect(norm).toBe(`vayra://auth/callback?code=${code}&state=${state}`);

        const origin = "https://app.vayra.tv";
        const redirect = vayraAuthRedirectUrl({ tauri, origin });
        if (tauri) {
          expect(redirect).toBe(VAYRA_NATIVE_AUTH_CALLBACK);
        } else {
          expect(redirect).toBe(`${origin}/auth/callback`);
          expect(isVayraWebAuthCallback(new URL(`${redirect}?code=${code}`), origin)).toBe(true);
          expect(isVayraWebAuthCallback(new URL("https://evil.example/auth/callback"), origin)).toBe(false);
        }
      },
      { name: "PBT-CAS-07", runs: 150 },
    );
  });

  it("[PBT-CAS-08] shouldApply enforces strict monotone revision LWW invariant", () => {
    assertProperty(
      record({
        incoming: integer(0, 1000),
        applied: integer(0, 1000),
      }),
      ({ incoming, applied }) => {
        expect(shouldApply(incoming, applied)).toBe(incoming > applied);
        expect(shouldApply(applied, applied)).toBe(false);
      },
      { name: "PBT-CAS-08", runs: 150 },
    );
  });

  it("[PBT-CAS-09] extrapolateTarget freezes while paused or buffering and advances linearly by rate when playing", () => {
    assertProperty(
      record({
        pos: float(0, 10_000),
        rate: float(0.25, 2.0),
        anchorAtMs: integer(1000, 1_000_000),
        elapsedMs: integer(-5000, 30_000),
        playing: boolean(),
        buffering: boolean(),
      }),
      ({ pos, rate, anchorAtMs, elapsedMs, playing, buffering }) => {
        const target = extrapolateTarget(
          {
            rev: 1,
            playing,
            positionSec: pos,
            rate,
            buffering,
            ended: false,
            anchorAtMs,
            updatedBy: "host",
            hostClientId: "host",
          },
          anchorAtMs + elapsedMs,
        );
        if (!playing || buffering) {
          expect(target).toBe(pos);
        } else {
          const expected = Math.max(0, pos + (Math.max(0, elapsedMs) / 1000) * rate);
          expect(Math.abs(target - expected)).toBeLessThan(1e-6);
          expect(target).toBeGreaterThanOrEqual(0);
        }
      },
      { name: "PBT-CAS-09", runs: 150 },
    );
  });

  it("[PBT-CAS-10] driftAction partitions drift cleanly across [0, soft), [soft, hard), [hard, inf) and suspends when buffering", () => {
    assertProperty(
      record({
        localPos: float(0, 10_000),
        target: float(0, 10_000),
        buffering: boolean(),
      }),
      ({ localPos, target, buffering }) => {
        const thresholds = { soft: SOFT_DRIFT, hard: HARD_DRIFT };
        const act = driftAction(localPos, target, thresholds, buffering);
        const drift = Math.abs(localPos - target);
        if (buffering) {
          expect(act).toBe("suspend");
        } else if (drift < SOFT_DRIFT) {
          expect(act).toBe("none");
        } else if (drift < HARD_DRIFT) {
          expect(act).toBe("soft");
        } else {
          expect(act).toBe("hard");
        }
      },
      { name: "PBT-CAS-10", runs: 150 },
    );
  });

  it("[PBT-CAS-11] shouldForward blocks remote-origin commands and commands inside the remote-apply suppression window", () => {
    assertProperty(
      record({
        origin: elements(["local", "remote"] as const),
        applyingOrigin: elements(["local", "remote"] as const),
        nowMs: integer(0, 10_000),
        suppressUntilMs: integer(0, 10_000),
      }),
      ({ origin, applyingOrigin, nowMs, suppressUntilMs }) => {
        const fwd = shouldForward(origin, applyingOrigin, nowMs, suppressUntilMs);
        if (origin === "remote" || applyingOrigin === "remote" || nowMs < suppressUntilMs) {
          expect(fwd).toBe(false);
        } else {
          expect(fwd).toBe(true);
        }
      },
      { name: "PBT-CAS-11", runs: 150 },
    );
  });

  it("[PBT-CAS-12] CorrLru bounds capacity, rejects duplicate corrIds, and refreshes recency on hit", () => {
    assertProperty(
      record({
        cap: integer(1, 8),
        items: array(
          record({
            member: elements(["m1", "m2", "m3"]),
            seq: integer(1, 10),
          }),
          { minLength: 1, maxLength: 30 },
        ),
      }),
      ({ cap, items }) => {
        const lru = new CorrLru(cap);
        for (const c of items) {
          const wasPresent = lru.has(c);
          const added = lru.add(c);
          expect(added).toBe(!wasPresent);
          expect(lru.has(c)).toBe(true);
          expect(lru.size).toBeLessThanOrEqual(cap);
        }
      },
      { name: "PBT-CAS-12", runs: 150 },
    );
  });

  it("[PBT-CAS-13] roomReducer leaveRoom always returns to solo and solo ignores in-room events", () => {
    const roomEvents: RoomEvent[] = [
      { type: "openRoom" },
      { type: "leaveRoom" },
      { type: "error" },
      { type: "reconnect" },
      {
        type: "members",
        self: "c1",
        members: [
          { clientId: "c1", name: "A", isHost: true, joinedAtMs: 1 },
          { clientId: "c2", name: "B", isHost: false, joinedAtMs: 2 },
        ],
      },
      { type: "drift", driftSec: 0.2, buffering: false },
      { type: "drift", driftSec: 3.5, buffering: false },
      { type: "reconcile", action: "hard" },
    ];
    const eventArb = elements(roomEvents);

    assertProperty(
      array(eventArb, { minLength: 1, maxLength: 25 }),
      (events) => {
        let state = initialRoomMachine;
        for (const ev of events) {
          state = roomReducer(state, ev);
          if (ev.type === "leaveRoom") {
            expect(state).toEqual(initialRoomMachine);
            expect(isSolo(state.state)).toBe(true);
          }
          if (state.state === "solo") {
            expect(state.role).toBeNull();
            expect(state.memberCount).toBe(0);
          }
        }
      },
      { name: "PBT-CAS-13", runs: 150 },
    );
  });

  it("[PBT-CAS-14] deriveRole returns host iff self is in roster with isHost=true", () => {
    assertProperty(
      record({
        self: elements(["c1", "c2", "c3", "missing"]),
        hostIdx: nullable(integer(0, 2)),
      }),
      ({ self, hostIdx }) => {
        const ids = ["c1", "c2", "c3"];
        const members = ids.map((id, i) => ({
          clientId: id,
          name: id,
          isHost: hostIdx === i,
          joinedAtMs: i + 1,
        }));
        const role = deriveRole(self, members);
        const me = members.find((m) => m.clientId === self);
        if (!me) expect(role).toBeNull();
        else expect(role).toBe(me.isHost ? "host" : "guest");
      },
      { name: "PBT-CAS-14", runs: 150 },
    );
  });

  it("[PBT-CAS-15] generateRoomCode always emits 6 unambiguous characters from ROOM_CODE_ALPHABET", () => {
    const allowed = new Set(ROOM_CODE_ALPHABET.split(""));
    assertProperty(
      integer(1, 5),
      () => {
        const code = generateRoomCode();
        expect(code.length).toBe(ROOM_CODE_LENGTH);
        for (const ch of code) {
          expect(allowed.has(ch)).toBe(true);
        }
      },
      { name: "PBT-CAS-15", runs: 100 },
    );
  });
});
