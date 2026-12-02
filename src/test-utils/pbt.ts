/**
 * Deterministic, zero-dependency Property-Based Testing (PBT) engine for VAYRA.
 *
 * Features:
 * - Seeded PRNGs (`mulberry32` and `xoshiro128`) for 100% reproducible runs.
 * - Composable generators (`integer`, `float`, `string`, `unicodeString`, `oneOf`,
 *   `array`, `record`, `date`, `url`, `filepath`, etc.) with integrated shrinkers.
 * - Deterministic greedy shrinking reporting `seed`, `run`, `shrinkSteps`,
 *   original counterexample, and minimal counterexample on failure.
 */

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform 32-bit unsigned integer. */
  nextUint32(): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Uniform boolean with optional true probability p (default 0.5). */
  bool(p?: number): boolean;
  /** Pick one element from a non-empty readonly array. */
  pick<T>(items: readonly T[]): T;
}

/**
 * Mulberry32 seeded 32-bit PRNG. Fast, deterministic, zero-dependency.
 */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  if (state === 0) state = 0x6d2b79f5;

  const nextUint32 = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };

  return makeRng(nextUint32);
}

/**
 * Xoshiro128** seeded 128-bit PRNG (seeded via SplitMix32 from a single 32-bit seed).
 */
export function xoshiro128(seed: number): Rng {
  let s = seed >>> 0;
  const splitmix32 = (): number => {
    s = (s + 0x9e3779b9) | 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };

  let s0 = splitmix32() || 1;
  let s1 = splitmix32() || 2;
  let s2 = splitmix32() || 3;
  let s3 = splitmix32() || 4;

  const rotl = (x: number, k: number): number => ((x << k) | (x >>> (32 - k))) >>> 0;

  const nextUint32 = (): number => {
    const result = Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl(s3, 11);
    return result;
  };

  return makeRng(nextUint32);
}

function makeRng(nextUint32: () => number): Rng {
  const next = (): number => nextUint32() / 4294967296;
  const int = (min: number, max: number): number => {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    if (lo === hi) return lo;
    const span = hi - lo + 1;
    return lo + Math.floor(next() * span);
  };
  const bool = (p = 0.5): boolean => next() < p;
  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error("Rng.pick called with empty array");
    }
    return items[int(0, items.length - 1)]!;
  };
  return { next, nextUint32, int, bool, pick };
}

export interface Arbitrary<T> {
  generate(rng: Rng, size: number): T;
  shrink?(value: T): Iterable<T>;
  map<U>(fn: (value: T) => U): Arbitrary<U>;
  filter(pred: (value: T) => boolean, maxAttempts?: number): Arbitrary<T>;
}

function createArbitrary<T>(
  generate: (rng: Rng, size: number) => T,
  shrink?: (value: T) => Iterable<T>,
): Arbitrary<T> {
  const arb: Arbitrary<T> = {
    generate,
    shrink,
    map<U>(fn: (value: T) => U): Arbitrary<U> {
      return createArbitrary<U>((rng, size) => fn(generate(rng, size)));
    },
    filter(pred: (value: T) => boolean, maxAttempts = 64): Arbitrary<T> {
      return createArbitrary<T>(
        (rng, size) => {
          for (let i = 0; i < maxAttempts; i++) {
            const candidate = generate(rng, size);
            if (pred(candidate)) return candidate;
          }
          throw new Error(`Arbitrary.filter exceeded ${maxAttempts} attempts`);
        },
        shrink
          ? function* (val: T) {
              for (const s of shrink(val)) {
                if (pred(s)) yield s;
              }
            }
          : undefined,
      );
    },
  };
  return arb;
}

export const constant = <T>(value: T): Arbitrary<T> =>
  createArbitrary(() => value, function* () {});

export const boolean = (): Arbitrary<boolean> =>
  createArbitrary(
    (rng) => rng.bool(0.5),
    function* (val) {
      if (val) yield false;
    },
  );

export function integer(min = -1000, max = 1000): Arbitrary<number> {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return createArbitrary(
    (rng, size) => {
      // Bias slightly toward boundary values on early/small sizes, otherwise full range
      if (size === 0) return lo <= 0 && hi >= 0 ? 0 : lo;
      const roll = rng.next();
      if (roll < 0.08) return lo;
      if (roll < 0.16) return hi;
      if (roll < 0.22 && lo <= 0 && hi >= 0) return 0;
      return rng.int(lo, hi);
    },
    function* (val) {
      const target = lo <= 0 && hi >= 0 ? 0 : lo;
      if (val === target) return;
      yield target;
      let cur = val;
      while (cur !== target) {
        const diff = cur - target;
        const step = diff > 0 ? Math.ceil(diff / 2) : Math.floor(diff / 2);
        const next = cur - step;
        if (next === cur || next < lo || next > hi) break;
        if (next !== target) yield next;
        cur = next;
      }
    },
  );
}

export interface FloatOptions {
  allowNaN?: boolean;
  allowInfinity?: boolean;
}

export function float(min = -1000, max = 1000, opts: FloatOptions = {}): Arbitrary<number> {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return createArbitrary(
    (rng) => {
      const roll = rng.next();
      if (opts.allowNaN && roll < 0.05) return Number.NaN;
      if (opts.allowInfinity && roll >= 0.05 && roll < 0.1) {
        return rng.bool() ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      }
      if (roll < 0.15) return lo;
      if (roll < 0.2) return hi;
      if (roll < 0.25 && lo <= 0 && hi >= 0) return 0;
      return lo + rng.next() * (hi - lo);
    },
    function* (val) {
      if (!Number.isFinite(val)) {
        yield lo <= 0 && hi >= 0 ? 0 : lo;
        return;
      }
      const target = lo <= 0 && hi >= 0 ? 0 : lo;
      if (val === target) return;
      yield target;
      const rounded = Math.trunc(val);
      if (rounded !== val && rounded >= lo && rounded <= hi) {
        yield rounded;
      }
      const half = target + (val - target) / 2;
      if (Math.abs(half - val) > 1e-6 && half >= lo && half <= hi) {
        yield half;
      }
    },
  );
}

const ASCII_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ._-/[](){}:@!?";

export interface StringOptions {
  minLength?: number;
  maxLength?: number;
  alphabet?: string;
}

export function string(opts: StringOptions = {}): Arbitrary<string> {
  const minLen = Math.max(0, opts.minLength ?? 0);
  const maxLen = Math.max(minLen, opts.maxLength ?? 48);
  const alphabet = opts.alphabet && opts.alphabet.length > 0 ? opts.alphabet : ASCII_ALPHABET;

  return createArbitrary(
    (rng, size) => {
      const cappedMax = Math.max(minLen, Math.min(maxLen, minLen + Math.ceil(((maxLen - minLen) * Math.max(size, 10)) / 100)));
      const len = rng.int(minLen, cappedMax);
      let out = "";
      for (let i = 0; i < len; i++) {
        out += alphabet[rng.int(0, alphabet.length - 1)]!;
      }
      return out;
    },
    function* (val) {
      if (val.length <= minLen) return;
      if (minLen === 0) yield "";
      const half = Math.max(minLen, Math.floor(val.length / 2));
      if (half < val.length) yield val.slice(0, half);
      for (let i = 0; i < val.length; i++) {
        if (val.length - 1 >= minLen) {
          yield val.slice(0, i) + val.slice(i + 1);
        }
      }
    },
  );
}

const UNICODE_POOL = [
  ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ..."éèêëàâäîïôöùûüçñß",
  ..."أإآبتثجحخدذرزسشصضطظعغفقكلمنهوي",
  ..."日本語テスト映画字幕",
  ..."🎬🍿🔥✨🏴‍☠️",
  "\u200B", // ZWSP
  "\u200C", // ZWNJ
  "\u200D", // ZWJ
  "\uFEFF", // BOM
  "\u200E", // LRM
  "\u200F", // RLM
  "\u202E", // RLO
  "\u0301", // combining acute
  " ",
  ".",
  "-",
  "_",
  "[",
  "]",
];

export function unicodeString(opts: { minLength?: number; maxLength?: number } = {}): Arbitrary<string> {
  const minLen = Math.max(0, opts.minLength ?? 0);
  const maxLen = Math.max(minLen, opts.maxLength ?? 40);

  return createArbitrary(
    (rng, size) => {
      const cappedMax = Math.max(minLen, Math.min(maxLen, minLen + Math.ceil(((maxLen - minLen) * Math.max(size, 15)) / 100)));
      const len = rng.int(minLen, cappedMax);
      let out = "";
      for (let i = 0; i < len; i++) {
        out += UNICODE_POOL[rng.int(0, UNICODE_POOL.length - 1)]!;
      }
      return out;
    },
    function* (val) {
      const chars = Array.from(val);
      if (chars.length <= minLen) return;
      if (minLen === 0) yield "";
      const half = Math.max(minLen, Math.floor(chars.length / 2));
      if (half < chars.length) yield chars.slice(0, half).join("");
      for (let i = 0; i < chars.length; i++) {
        if (chars.length - 1 >= minLen) {
          yield [...chars.slice(0, i), ...chars.slice(i + 1)].join("");
        }
      }
    },
  );
}

export function oneOf<T>(...gens: Arbitrary<T>[]): Arbitrary<T> {
  if (gens.length === 0) {
    throw new Error("oneOf requires at least one generator");
  }
  return createArbitrary(
    (rng, size) => rng.pick(gens).generate(rng, size),
    function* (val) {
      for (const g of gens) {
        if (g.shrink) {
          for (const candidate of g.shrink(val)) {
            yield candidate;
          }
        }
      }
    },
  );
}

export function elements<T>(items: readonly T[]): Arbitrary<T> {
  if (items.length === 0) {
    throw new Error("elements requires a non-empty array");
  }
  return createArbitrary(
    (rng) => rng.pick(items),
    function* (val) {
      const idx = items.indexOf(val);
      if (idx > 0) yield items[0]!;
    },
  );
}

export function option<T>(gen: Arbitrary<T>, noneProbability = 0.25): Arbitrary<T | undefined> {
  return createArbitrary(
    (rng, size) => (rng.bool(noneProbability) ? undefined : gen.generate(rng, size)),
    function* (val) {
      if (val === undefined) return;
      yield undefined;
      if (gen.shrink) {
        for (const s of gen.shrink(val)) yield s;
      }
    },
  );
}

export function nullable<T>(gen: Arbitrary<T>, nullProbability = 0.25): Arbitrary<T | null> {
  return createArbitrary(
    (rng, size) => (rng.bool(nullProbability) ? null : gen.generate(rng, size)),
    function* (val) {
      if (val === null) return;
      yield null;
      if (gen.shrink) {
        for (const s of gen.shrink(val)) yield s;
      }
    },
  );
}

export interface ArrayOptions {
  minLength?: number;
  maxLength?: number;
}

export function array<T>(gen: Arbitrary<T>, opts: ArrayOptions = {}): Arbitrary<T[]> {
  const minLen = Math.max(0, opts.minLength ?? 0);
  const maxLen = Math.max(minLen, opts.maxLength ?? 16);

  return createArbitrary(
    (rng, size) => {
      const cappedMax = Math.max(minLen, Math.min(maxLen, minLen + Math.ceil(((maxLen - minLen) * Math.max(size, 15)) / 100)));
      const len = rng.int(minLen, cappedMax);
      const out: T[] = [];
      for (let i = 0; i < len; i++) {
        out.push(gen.generate(rng, size));
      }
      return out;
    },
    function* (val) {
      if (val.length <= minLen) return;
      if (minLen === 0) yield [];
      const half = Math.max(minLen, Math.floor(val.length / 2));
      if (half < val.length) yield val.slice(0, half);
      for (let i = 0; i < val.length; i++) {
        if (val.length - 1 >= minLen) {
          yield [...val.slice(0, i), ...val.slice(i + 1)];
        }
      }
      if (gen.shrink) {
        for (let i = 0; i < val.length; i++) {
          for (const shrunkItem of gen.shrink(val[i]!)) {
            const copy = val.slice();
            copy[i] = shrunkItem;
            yield copy;
          }
        }
      }
    },
  );
}

export function record<T extends Record<string, unknown>>(shape: { [K in keyof T]: Arbitrary<T[K]> }): Arbitrary<T> {
  const keys = Object.keys(shape) as Array<keyof T>;
  return createArbitrary(
    (rng, size) => {
      const out = {} as T;
      for (const k of keys) {
        out[k] = shape[k].generate(rng, size);
      }
      return out;
    },
    function* (val) {
      for (const k of keys) {
        const shrinkFn = shape[k].shrink;
        if (!shrinkFn) continue;
        for (const shrunkField of shrinkFn(val[k])) {
          yield { ...val, [k]: shrunkField };
        }
      }
    },
  );
}

export function tuple<T extends unknown[]>(...gens: { [K in keyof T]: Arbitrary<T[K]> }): Arbitrary<T> {
  return createArbitrary(
    (rng, size) => gens.map((g) => g.generate(rng, size)) as T,
    function* (val) {
      for (let i = 0; i < gens.length; i++) {
        const shrinkFn = gens[i]?.shrink;
        if (!shrinkFn) continue;
        for (const s of shrinkFn(val[i])) {
          const copy = val.slice() as T;
          copy[i] = s;
          yield copy;
        }
      }
    },
  );
}

export function date(opts: { min?: number; max?: number } = {}): Arbitrary<Date> {
  const minMs = opts.min ?? Date.UTC(2020, 0, 1);
  const maxMs = opts.max ?? Date.UTC(2030, 11, 31);
  return integer(minMs, maxMs).map((ms) => new Date(ms));
}

export interface UrlOptions {
  includeDangerous?: boolean;
  includePrivateIp?: boolean;
}

export function url(opts: UrlOptions = {}): Arbitrary<string> {
  const safeSchemes = ["https", "http"];
  const dangerousSchemes = ["javascript", "data", "file", "vbscript", "ftp"];
  const publicHosts = ["example.com", "cdn.vayra.app", "media.test.org", "api.trakt.tv"];
  const privateHosts = [
    "127.0.0.1",
    "localhost",
    "10.0.0.1",
    "192.168.1.10",
    "172.16.0.5",
    "169.254.169.254",
    "[::1]",
    "[::ffff:127.0.0.1]",
    "0x7f000001",
    "2130706433",
  ];
  const segGen = string({ minLength: 1, maxLength: 12, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789-_" });

  return createArbitrary(
    (rng, size) => {
      const scheme =
        opts.includeDangerous && rng.bool(0.25) ? rng.pick(dangerousSchemes) : rng.pick(safeSchemes);
      if (scheme === "javascript" || scheme === "data") {
        return `${scheme}:alert(1)`;
      }
      const host =
        opts.includePrivateIp && rng.bool(0.35) ? rng.pick(privateHosts) : rng.pick(publicHosts);
      const pathLen = rng.int(0, 3);
      const parts: string[] = [];
      for (let i = 0; i < pathLen; i++) {
        parts.push(segGen.generate(rng, size));
      }
      const port = rng.bool(0.2) ? `:${rng.int(80, 9999)}` : "";
      const token = rng.bool(0.25) ? `?token=${segGen.generate(rng, size)}&api_key=secret123` : "";
      return `${scheme}://${host}${port}/${parts.join("/")}${token}`;
    },
    function* (val) {
      if (val !== "https://example.com/") yield "https://example.com/";
    },
  );
}

export interface FilepathOptions {
  windows?: boolean;
  includeTraversal?: boolean;
  includeReserved?: boolean;
}

export function filepath(opts: FilepathOptions = {}): Arbitrary<string> {
  const segGen = string({
    minLength: 1,
    maxLength: 16,
    alphabet: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-.<>:\"/\\|?*",
  });
  const winReserved = ["CON", "PRN", "AUX", "NUL", "COM1", "LPT1", "NUL.txt", "CON."];

  return createArbitrary(
    (rng, size) => {
      const sep = opts.windows ? "\\" : "/";
      const depth = rng.int(1, 4);
      const segs: string[] = [];
      for (let i = 0; i < depth; i++) {
        if (opts.includeTraversal && rng.bool(0.25)) {
          segs.push(rng.bool() ? ".." : ".");
        } else if (opts.includeReserved && rng.bool(0.2)) {
          segs.push(rng.pick(winReserved));
        } else {
          segs.push(segGen.generate(rng, size));
        }
      }
      const prefix = opts.windows ? (rng.bool(0.3) ? "C:\\" : "\\\\server\\share\\") : "/";
      return `${prefix}${segs.join(sep)}`;
    },
    function* (val) {
      if (val !== "/file") yield "/file";
    },
  );
}

export interface PropertyOptions {
  name?: string;
  seed?: number;
  runs?: number;
  maxShrinks?: number;
}

export const DEFAULT_PBT_SEED = 0x56415952; // "VAYR"
export const DEFAULT_PBT_RUNS = 150;

function formatValue(val: unknown): string {
  try {
    return JSON.stringify(val, (_k, v) => {
      if (typeof v === "number" && (Number.isNaN(v) || !Number.isFinite(v))) {
        return String(v);
      }
      if (typeof v === "bigint") return `${v}n`;
      if (v instanceof Date) return v.toISOString();
      return v;
    });
  } catch {
    return String(val);
  }
}

function checkResult(fn: () => boolean | void): { ok: boolean; error?: unknown } {
  try {
    const res = fn();
    if (res === false) {
      return { ok: false, error: new Error("Property returned false") };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export function assertProperty<T>(
  arb: Arbitrary<T>,
  predicate: (value: T) => boolean | void,
  options: PropertyOptions = {},
): void {
  const seed = options.seed ?? DEFAULT_PBT_SEED;
  const runs = options.runs ?? DEFAULT_PBT_RUNS;
  const maxShrinks = options.maxShrinks ?? 200;
  const rng = xoshiro128(seed);

  for (let run = 0; run < runs; run++) {
    const size = Math.min(100, Math.floor(((run + 1) * 100) / Math.max(runs, 1)));
    const original = arb.generate(rng, size);
    const outcome = checkResult(() => predicate(original));
    if (!outcome.ok) {
      let minimal = original;
      let minimalError = outcome.error;
      let shrinkSteps = 0;

      if (arb.shrink) {
        let improved = true;
        while (improved && shrinkSteps < maxShrinks) {
          improved = false;
          for (const candidate of arb.shrink(minimal)) {
            if (shrinkSteps >= maxShrinks) break;
            const res = checkResult(() => predicate(candidate));
            if (!res.ok) {
              minimal = candidate;
              minimalError = res.error;
              shrinkSteps++;
              improved = true;
              break;
            }
          }
        }
      }

      const label = options.name ? `[${options.name}] ` : "";
      const errMsg = minimalError instanceof Error ? minimalError.message : String(minimalError);
      throw new Error(
        `${label}Property failed after ${run + 1}/${runs} runs ` +
          `(seed=0x${(seed >>> 0).toString(16)}, shrinkSteps=${shrinkSteps})\n` +
          `  Minimal counterexample: ${formatValue(minimal)}\n` +
          `  Original counterexample: ${formatValue(original)}\n` +
          `  Failure: ${errMsg}`,
      );
    }
  }
}

export async function assertAsyncProperty<T>(
  arb: Arbitrary<T>,
  predicate: (value: T) => Promise<boolean | void>,
  options: PropertyOptions = {},
): Promise<void> {
  const seed = options.seed ?? DEFAULT_PBT_SEED;
  const runs = options.runs ?? DEFAULT_PBT_RUNS;
  const maxShrinks = options.maxShrinks ?? 100;
  const rng = xoshiro128(seed);

  const checkAsync = async (val: T): Promise<{ ok: boolean; error?: unknown }> => {
    try {
      const res = await predicate(val);
      if (res === false) return { ok: false, error: new Error("Property returned false") };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err };
    }
  };

  for (let run = 0; run < runs; run++) {
    const size = Math.min(100, Math.floor(((run + 1) * 100) / Math.max(runs, 1)));
    const original = arb.generate(rng, size);
    const outcome = await checkAsync(original);
    if (!outcome.ok) {
      let minimal = original;
      let minimalError = outcome.error;
      let shrinkSteps = 0;

      if (arb.shrink) {
        let improved = true;
        while (improved && shrinkSteps < maxShrinks) {
          improved = false;
          for (const candidate of arb.shrink(minimal)) {
            if (shrinkSteps >= maxShrinks) break;
            const res = await checkAsync(candidate);
            if (!res.ok) {
              minimal = candidate;
              minimalError = res.error;
              shrinkSteps++;
              improved = true;
              break;
            }
          }
        }
      }

      const label = options.name ? `[${options.name}] ` : "";
      const errMsg = minimalError instanceof Error ? minimalError.message : String(minimalError);
      throw new Error(
        `${label}Async property failed after ${run + 1}/${runs} runs ` +
          `(seed=0x${(seed >>> 0).toString(16)}, shrinkSteps=${shrinkSteps})\n` +
          `  Minimal counterexample: ${formatValue(minimal)}\n` +
          `  Original counterexample: ${formatValue(original)}\n` +
          `  Failure: ${errMsg}`,
      );
    }
  }
}
