import { describe, expect, it } from "vitest";
import {
  assertProperty,
  boolean,
  elements,
  filepath,
  integer,
  nullable,
  oneOf,
  record,
  string,
  unicodeString,
  url,
} from "@/test-utils/pbt";
import { searchInputKind } from "@/lib/search-input";
import { emptySearchOutcome, type SearchSource, type SearchSourceStatus } from "@/lib/search-context";
import { buildDefaultFilename, extensionFromUrl, sanitizeName } from "@/lib/download/filename";
import {
  isBackupActivityKey,
  isBackupSettingsKey,
  mergeBackupSettings,
  portableBackground,
  sanitizeBackupEntry,
} from "@/lib/backup-safety";

const WINDOWS_ILLEGAL_RX = /[<>:"/\\|?*\x00-\x1F]/;
const WINDOWS_RESERVED_RX = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

describe("PBT history: search filtering/outcomes, Windows filenames & backup safety", () => {
  it("[PBT-SDB-01] searchInputKind never classifies magnet URIs or http(s)/scheme links as 'text'", () => {
    assertProperty(
      oneOf(
        string({ minLength: 10, maxLength: 40, alphabet: "abcdef0123456789" }).map(
          (hex) => `  magnet:?xt=urn:btih:${hex}  `,
        ),
        url({ includeDangerous: false, includePrivateIp: false }),
        elements([
          "https://cdn.example.com/movie.mkv?token=secret",
          "http://192.168.1.2:8080/stream.mp4",
          "vayra://open/something",
          "//cdn.example.com/video.m3u8",
        ]),
      ),
      (linkOrMagnet) => {
        const kind = searchInputKind(linkOrMagnet);
        expect(kind).not.toBe("text");
      },
      { name: "PBT-SDB-01", runs: 150 },
    );
  });

  it("[PBT-SDB-02] searchInputKind keeps ordinary plain-text title queries as 'text'", () => {
    assertProperty(
      string({
        minLength: 1,
        maxLength: 40,
        alphabet: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 '-",
      }).filter((s) => s.trim().length > 0 && !s.includes("://") && !s.trim().startsWith("//")),
      (q) => {
        expect(searchInputKind(q)).toBe("text");
      },
      { name: "PBT-SDB-02", runs: 150 },
    );
  });

  it("[PBT-SDB-03] emptySearchOutcome says 'no-match' if any source answered and 'unavailable' only when all fail", () => {
    const srcKeys: SearchSource[] = ["tmdb", "anime", "catalogs", "groups", "cinemeta"];
    const statuses: SearchSourceStatus[] = ["pending", "ready", "empty", "error", "skipped"];

    assertProperty(
      record({
        topStatus: elements(["idle", "typing", "loading", "done", "error"] as const),
        s0: elements(statuses),
        s1: elements(statuses),
        s2: elements(statuses),
        s3: elements(statuses),
        s4: elements(statuses),
      }),
      ({ topStatus, s0, s1, s2, s3, s4 }) => {
        const map: Partial<Record<SearchSource, SearchSourceStatus>> = {
          [srcKeys[0]]: s0,
          [srcKeys[1]]: s1,
          [srcKeys[2]]: s2,
          [srcKeys[3]]: s3,
          [srcKeys[4]]: s4,
        };
        const out = emptySearchOutcome(topStatus, map);
        if (topStatus === "done") {
          expect(out).toBe("no-match");
        } else if (topStatus !== "error") {
          expect(out).toBeNull();
        } else {
          const anyAnswered = [s0, s1, s2, s3, s4].some((s) => s === "ready" || s === "empty");
          expect(out).toBe(anyAnswered ? "no-match" : "unavailable");
        }
      },
      { name: "PBT-SDB-03", runs: 150 },
    );
  });

  it("[PBT-SDB-04] sanitizeName never emits empty strings, Windows illegal characters, trailing dot/space, or reserved device names", () => {
    assertProperty(
      oneOf(
        unicodeString({ maxLength: 240 }),
        filepath({ windows: true, includeTraversal: true, includeReserved: true }),
        elements([
          "CON",
          "PRN.txt",
          "AUX.",
          "NUL ",
          "COM1",
          "LPT9.mkv",
          "...",
          "   ",
          "a<b:c>d\"e/f\\g|h?i*j\x00k",
        ]),
      ),
      (raw) => {
        const clean = sanitizeName(raw);
        expect(clean.length).toBeGreaterThanOrEqual(1);
        expect(clean.length).toBeLessThanOrEqual(181); // 180 + optional leading '_' for reserved
        expect(WINDOWS_ILLEGAL_RX.test(clean)).toBe(false);
        expect(/[. ]$/.test(clean)).toBe(false);
        expect(WINDOWS_RESERVED_RX.test(clean)).toBe(false);
      },
      { name: "PBT-SDB-04", runs: 180 },
    );
  });

  it("[PBT-SDB-05] buildDefaultFilename produces Windows-safe filenames with padded SxxExx and safe extensions", () => {
    assertProperty(
      record({
        name: unicodeString({ maxLength: 80 }),
        releaseInfo: nullable(string({ maxLength: 10 })),
        season: integer(1, 99),
        episode: integer(1, 99),
        isSeries: boolean(),
        urlStr: oneOf(
          elements([
            "https://cdn.example.com/video.mp4?token=1",
            "https://cdn.example.com/video.exe",
            "not-a-valid-url",
            "https://cdn.example.com/stream.webm",
          ]),
          url(),
        ),
        label: nullable(unicodeString({ maxLength: 60 })),
      }),
      ({ name, releaseInfo, season, episode, isSeries, urlStr, label }) => {
        const out = buildDefaultFilename(
          { id: "tt1", type: isSeries ? "series" : "movie", name, releaseInfo: releaseInfo ?? undefined },
          isSeries ? { season, episode } : undefined,
          urlStr,
          label,
        );
        expect(WINDOWS_ILLEGAL_RX.test(out)).toBe(false);
        expect(out.length).toBeGreaterThan(3);
        const ext = extensionFromUrl(urlStr);
        expect(["mkv", "mp4", "webm", "avi", "mov", "ts", "m4v"]).toContain(ext);
        expect(out.endsWith(`.${ext}`)).toBe(true);
        if (isSeries) {
          expect(out).toContain(`S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`);
        }
      },
      { name: "PBT-SDB-05", runs: 150 },
    );
  });

  it("[PBT-SDB-06] sanitizeBackupEntry rejects auth/session/token/unknown keys regardless of includeActivity", () => {
    assertProperty(
      record({
        key: elements([
          "vayra.auth.session",
          "harbor.trakt.token",
          "harbor.mal.token",
          "harbor.simkl.token",
          "harbor.debrid.keys",
          "harbor.profiles.v1",
          "harbor.curfew.p1",
          "unknown.custom.store",
        ]),
        payload: record({ token: string(), secret: string(), uiScale: integer(50, 150) }),
        includeActivity: boolean(),
      }),
      ({ key, payload, includeActivity }) => {
        expect(isBackupSettingsKey(key)).toBe(false);
        expect(isBackupActivityKey(key)).toBe(false);
        expect(sanitizeBackupEntry(key, JSON.stringify(payload), includeActivity)).toBeUndefined();
      },
      { name: "PBT-SDB-06", runs: 150 },
    );
  });

  it("[PBT-SDB-07] sanitizeBackupEntry strips unknown settings keys and URLs/credentials from text preferences", () => {
    assertProperty(
      record({
        key: elements(["harbor.settings", "harbor.settings.profile-1"]),
        secretUrl: elements([
          "https://secret.example.com/?key=abc",
          "http://127.0.0.1:8080/addon",
          "magnet:?xt=urn:btih:1234",
          "data:text/html,<script>",
          "bearer secret-token",
        ]),
        safeScale: integer(80, 140),
        unknownKey: string({ minLength: 1, maxLength: 12 }),
      }),
      ({ key, secretUrl, safeScale, unknownKey }) => {
        const input = {
          uiScale: safeScale,
          uiLanguage: secretUrl,
          tmdbKey: "my-secret-tmdb-key",
          debridKeys: { rd: "secret" },
          [unknownKey]: "should-drop",
        };
        const out = sanitizeBackupEntry(key, JSON.stringify(input), true);
        expect(out).toBeDefined();
        const parsed = JSON.parse(out!);
        expect(parsed.uiScale).toBe(safeScale);
        expect(parsed.uiLanguage).toBeUndefined();
        expect(parsed.tmdbKey).toBeUndefined();
        expect(parsed.debridKeys).toBeUndefined();
        if (!["uiScale", "uiLanguage"].includes(unknownKey)) {
          // If random key isn't in allowlist, it must not survive
          expect(parsed[unknownKey]).toBeUndefined();
        }
      },
      { name: "PBT-SDB-07", runs: 150 },
    );
  });

  it("[PBT-SDB-08] sanitizeBackupEntry allows Windows local library paths but rejects UNC shares and NUL/query paths", () => {
    assertProperty(
      record({
        drive: elements(["C:\\Movies\\Film.mkv", "D:/Media/Show.mp4", "/Users/eybo/Movies/Film.mkv"]),
        unsafe: elements(["\\\\nas\\share\\Film.mkv", "//server/share/Film.mkv", "/path/with?query", "/path/with\x00nul"]),
      }),
      ({ drive, unsafe }) => {
        const makeItem = (id: string, path: string) => ({
          id,
          path,
          filename: "Film.mkv",
          title: "Film",
          year: 2024,
          type: "movie",
          resolution: "1080p",
          rating: null,
          runtime: 120,
          tmdbId: 123,
          imdbId: "tt123",
          season: null,
          episode: null,
          addedAt: 1700000000,
          needsReview: false,
          source: "tmdb",
        });
        const raw = JSON.stringify([makeItem("ok", drive), makeItem("bad", unsafe)]);
        const cleaned = sanitizeBackupEntry("harbor.library.local.v1", raw, true);
        expect(cleaned).toBeDefined();
        const items = JSON.parse(cleaned!) as Array<{ id: string }>;
        expect(items.map((x) => x.id)).toEqual(["ok"]);
      },
      { name: "PBT-SDB-08", runs: 100 },
    );
  });

  it("[PBT-SDB-09] sanitizeBackupEntry blocks prototype pollution keys (__proto__, constructor, prototype) in dictionaries", () => {
    assertProperty(
      elements(["__proto__", "constructor", "prototype"]),
      (evilKey) => {
        const raw = `{"harbor.resume":1}`;
        void raw;
        const payload = `{"${evilKey}":{"ms":100,"t":200},"tt1234":{"ms":500,"t":600}}`;
        const out = sanitizeBackupEntry("harbor.resume", payload, true);
        expect(out).toBeDefined();
        const parsed = JSON.parse(out!);
        expect(Object.hasOwn(parsed, evilKey)).toBe(false);
        expect(parsed.tt1234).toEqual({ ms: 500, t: 600 });
      },
      { name: "PBT-SDB-09", runs: 50 },
    );
  });

  it("[PBT-SDB-10] mergeBackupSettings preserves current local secrets/fields and throws on invalid current JSON", () => {
    assertProperty(
      record({
        secretKey: string({ minLength: 6, maxLength: 20, alphabet: "abcdefghijklmnopqrstuvwxyz0123456789" }),
        scale: integer(75, 130),
        badCurrent: elements(["null", "[]", "\"str\"", "123"]),
      }),
      ({ secretKey, scale, badCurrent }) => {
        const current = JSON.stringify({ tmdbKey: secretKey, theme: { preset: "obsidian", customCss: "keep" } });
        const incoming = JSON.stringify({ uiScale: scale, theme: { preset: "sage" } });
        const merged = JSON.parse(mergeBackupSettings(current, incoming));
        expect(merged.tmdbKey).toBe(secretKey);
        expect(merged.uiScale).toBe(scale);
        expect(merged.theme.preset).toBe("sage");
        expect(merged.theme.customCss).toBe("keep");

        expect(() => mergeBackupSettings(badCurrent, incoming)).toThrow();
      },
      { name: "PBT-SDB-10", runs: 120 },
    );
  });

  it("[PBT-SDB-11] portableBackground accepts only raster base64 data URIs or null, rejecting SVG/remote/JS URLs", () => {
    assertProperty(
      record({
        mime: elements(["png", "jpeg", "webp", "gif"]),
        b64: string({ minLength: 4, maxLength: 24, alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=" }),
        bad: elements([
          "data:image/svg+xml;base64,PHN2Zz4=",
          "https://cdn.example.com/bg.png?token=secret",
          "javascript:alert(1)",
          "file:///etc/passwd",
        ]),
      }),
      ({ mime, b64, bad }) => {
        const good = `data:image/${mime};base64,${b64}`;
        expect(portableBackground(good)).toBe(good);
        expect(portableBackground(null)).toBeNull();
        expect(portableBackground(bad)).toBeUndefined();
      },
      { name: "PBT-SDB-11", runs: 150 },
    );
  });

  it("[PBT-SDB-12] sanitizeBackupEntry strips activity stores completely when includeActivity=false", () => {
    assertProperty(
      elements([
        "harbor.watchlist.v1",
        "harbor.library.local.v1",
        "harbor.resume",
        "harbor.localcw.v1",
        "vayra.luma.v1.default",
      ]),
      (key) => {
        expect(isBackupActivityKey(key)).toBe(true);
        expect(sanitizeBackupEntry(key, JSON.stringify([]), false)).toBeUndefined();
      },
      { name: "PBT-SDB-12", runs: 50 },
    );
  });
});
