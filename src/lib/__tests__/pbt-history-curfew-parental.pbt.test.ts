import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  array,
  assertAsyncProperty,
  assertProperty,
  boolean,
  elements,
  integer,
  nullable,
  record,
  string,
  unicodeString,
} from "@/test-utils/pbt";
import { loadCurfew, saveCurfew } from "@/lib/curfew";
import {
  hashProfilePassword,
  verifyAndUpgradeProfilePassword,
  verifyProfilePassword,
} from "@/lib/profile-password";
import { anyTabLocked, DEFAULT_HIDDEN, LOCKABLE_TABS, type HiddenTabs, type LockableTab } from "@/lib/lockable-tabs";

function installMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

function todayKeyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

async function sha256Legacy(password: string): Promise<string> {
  const data = new TextEncoder().encode(`harbor-profile-v1|${password}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("PBT history: curfew, parental controls, profile PINs & lockable tabs", () => {
  const originalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: installMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: originalStorage,
      configurable: true,
      writable: true,
    });
  });

  it("[PBT-CUR-01] saveCurfew/loadCurfew round-trips today's record and isolates profiles by ID", () => {
    assertProperty(
      record({
        idA: string({ minLength: 1, maxLength: 16, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789-" }),
        idB: string({ minLength: 1, maxLength: 16, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789-" }),
        seconds: integer(0, 86_400),
        unlocked: boolean(),
      }),
      ({ idA, idB, seconds, unlocked }) => {
        localStorage.clear();
        const today = todayKeyLocal();
        saveCurfew(idA, { date: today, seconds, unlocked });
        const loadedA = loadCurfew(idA);
        expect(loadedA).toEqual({ date: today, seconds, unlocked });
        if (idA !== idB) {
          expect(loadCurfew(idB)).toEqual({ date: today, seconds: 0, unlocked: false });
        }
      },
      { name: "PBT-CUR-01", runs: 150 },
    );
  });

  it("[PBT-CUR-02] loadCurfew resets seconds and unlock state on stale/yesterday date", () => {
    assertProperty(
      record({
        id: string({ minLength: 1, maxLength: 12 }),
        year: integer(2000, 2024),
        month: integer(1, 12),
        day: integer(1, 28),
        seconds: integer(1, 50_000),
        unlocked: boolean(),
      }),
      ({ id, year, month, day, seconds, unlocked }) => {
        const staleDate = `${year}-${month}-${day}`;
        const today = todayKeyLocal();
        if (staleDate === today) return;
        saveCurfew(id, { date: staleDate, seconds, unlocked });
        const loaded = loadCurfew(id);
        expect(loaded).toEqual({ date: today, seconds: 0, unlocked: false });
      },
      { name: "PBT-CUR-02", runs: 150 },
    );
  });

  it("[PBT-CUR-03] loadCurfew never throws on corrupted/malformed localStorage JSON and defaults safely", () => {
    assertProperty(
      record({
        id: string({ minLength: 1, maxLength: 12 }),
        corrupt: unicodeString({ maxLength: 60 }),
      }),
      ({ id, corrupt }) => {
        localStorage.setItem(`harbor.curfew.${id}`, corrupt);
        const rec = loadCurfew(id);
        expect(rec.date).toBe(todayKeyLocal());
        expect(typeof rec.seconds).toBe("number");
        expect(typeof rec.unlocked).toBe("boolean");
      },
      { name: "PBT-CUR-03", runs: 150 },
    );
  });

  it("[PBT-CUR-04] hashProfilePassword/verifyProfilePassword round-trips PBKDF2 v2 hashes and rejects wrong PINs", async () => {
    await assertAsyncProperty(
      record({
        pin: unicodeString({ minLength: 1, maxLength: 24 }),
        wrongPin: unicodeString({ minLength: 1, maxLength: 24 }),
      }),
      async ({ pin, wrongPin }) => {
        const hash = await hashProfilePassword(pin);
        expect(hash.startsWith("pbkdf2-sha256$v2$310000$")).toBe(true);
        const ok = await verifyProfilePassword(pin, hash);
        expect(ok).toBe(true);
        if (wrongPin !== pin) {
          const bad = await verifyProfilePassword(wrongPin, hash);
          expect(bad).toBe(false);
        }
      },
      { name: "PBT-CUR-04", runs: 5 },
    );
  });

  it("[PBT-CUR-05] verifyAndUpgradeProfilePassword upgrades legacy SHA-256 hashes and rejects tampered hashes", async () => {
    await assertAsyncProperty(
      record({
        pin: string({ minLength: 1, maxLength: 16 }),
        wrongPin: string({ minLength: 1, maxLength: 16 }),
      }),
      async ({ pin, wrongPin }) => {
        const legacy = await sha256Legacy(pin);
        const res = await verifyAndUpgradeProfilePassword(pin, legacy);
        expect(res.valid).toBe(true);
        expect(res.upgradedHash).not.toBeNull();
        expect(await verifyProfilePassword(pin, res.upgradedHash!)).toBe(true);

        if (wrongPin !== pin) {
          const fail = await verifyAndUpgradeProfilePassword(wrongPin, legacy);
          expect(fail.valid).toBe(false);
          expect(fail.upgradedHash).toBeNull();
        }
      },
      { name: "PBT-CUR-05", runs: 5 },
    );
  });

  it("[PBT-CUR-06] verifyAndUpgradeProfilePassword rejects arbitrary malformed/truncated/wrong-iteration hash strings", async () => {
    await assertAsyncProperty(
      record({
        pin: string({ minLength: 0, maxLength: 16 }),
        badHash: unicodeString({ maxLength: 90 }),
      }),
      async ({ pin, badHash }) => {
        if (/^[0-9a-f]{64}$/i.test(badHash)) return;
        const res = await verifyAndUpgradeProfilePassword(pin, badHash);
        expect(res.valid).toBe(false);
        expect(res.upgradedHash).toBeNull();
      },
      { name: "PBT-CUR-06", runs: 150 },
    );
  });

  it("[PBT-CUR-07] anyTabLocked is true iff at least one LockableTab is true, and DEFAULT_HIDDEN has all tabs unlocked", () => {
    expect(anyTabLocked(null)).toBe(false);
    expect(anyTabLocked(undefined)).toBe(false);
    expect(anyTabLocked(DEFAULT_HIDDEN)).toBe(false);
    for (const meta of LOCKABLE_TABS) {
      expect(DEFAULT_HIDDEN[meta.key]).toBe(false);
    }

    const tabKeys = LOCKABLE_TABS.map((t) => t.key);
    assertProperty(
      array(elements(tabKeys), { maxLength: 9 }),
      (lockedKeys) => {
        const tabs: HiddenTabs = { ...DEFAULT_HIDDEN };
        for (const k of lockedKeys) tabs[k] = true;
        expect(anyTabLocked(tabs)).toBe(lockedKeys.length > 0);
      },
      { name: "PBT-CUR-07", runs: 150 },
    );
  });

  it("[PBT-CUR-08] merging partial profile lockedTabs with DEFAULT_HIDDEN always yields total boolean map", () => {
    const tabKeys = LOCKABLE_TABS.map((t) => t.key);
    assertProperty(
      nullable(
        record({
          discover: boolean(),
          anime: boolean(),
          addons: boolean(),
        }),
      ),
      (partial) => {
        const merged: HiddenTabs = { ...DEFAULT_HIDDEN, ...(partial ?? {}) };
        for (const k of tabKeys as LockableTab[]) {
          expect(typeof merged[k]).toBe("boolean");
        }
        const expectedAny = partial ? Object.values(partial).some(Boolean) : false;
        expect(anyTabLocked(merged)).toBe(expectedAny);
      },
      { name: "PBT-CUR-08", runs: 150 },
    );
  });
});
