import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BACKUP_FORMAT, LEGACY_BACKUP_FORMAT, parseBackup } from "./backup";
import { sanitizeBackupEntry } from "./backup-safety";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("VAYRA branding and backward-compatibility contracts", () => {
  it("keeps app.vayra identifier, minimum desktop window bounds, and dual deep-link schemes", () => {
    const conf = JSON.parse(
      fs.readFileSync(path.join(ROOT, "src-tauri/tauri.conf.json"), "utf8"),
    ) as {
      productName: string;
      identifier: string;
      app: { windows: Array<{ minWidth: number; minHeight: number }> };
      plugins?: {
        "deep-link"?: {
          desktop?: { schemes?: string[] };
          mobile?: Array<{ scheme?: string[] }>;
        };
      };
    };

    expect(conf.productName).toBe("VAYRA");
    expect(conf.identifier).toBe("app.vayra");
    expect(conf.app.windows[0]?.minWidth).toBeGreaterThanOrEqual(960);
    expect(conf.app.windows[0]?.minHeight).toBeGreaterThanOrEqual(600);

    const desktopSchemes = conf.plugins?.["deep-link"]?.desktop?.schemes ?? [];
    expect(desktopSchemes).toContain("vayra");
    expect(desktopSchemes).toContain("harbor");
  });

  it("retains site.vayra.Vayra Flatpak ID, window.harbor alias, and legacy keyring fallback", () => {
    const flatpakManifest = fs.readFileSync(
      path.join(ROOT, "flatpak/site.vayra.Vayra.yml"),
      "utf8",
    );
    expect(flatpakManifest).toContain("app-id: site.vayra.Vayra");

    const appTsx = fs.readFileSync(path.join(ROOT, "src/App.tsx"), "utf8");
    expect(appTsx).toContain("w.harbor = w.vayra");

    const settingsStoreRs = fs.readFileSync(
      path.join(ROOT, "src-tauri/src/settings_store.rs"),
      "utf8",
    );
    expect(settingsStoreRs).toContain('const LEGACY_KEYRING_SERVICE: &str = "app.harbor"');
  });

  it("enforces dual-read backup schema while dropping secrets and obsolete keys", () => {
    const validSettings = sanitizeBackupEntry(
      "harbor.settings",
      JSON.stringify({ uiLanguage: "fr", blurComments: true, authKey: "secret-leak" }),
      false,
    );
    expect(validSettings).toBeDefined();
    expect(JSON.parse(validSettings!)).toEqual({ uiLanguage: "fr", blurComments: true });

    const validLuma = sanitizeBackupEntry(
      "vayra.luma.v1.main",
      JSON.stringify({
        schemaVersion: 1,
        profileId: "main",
        queue: [],
        resumes: [],
        url: "https://leak.invalid/video.mkv",
      }),
      true,
    );
    expect(validLuma).toBeDefined();
    expect(JSON.parse(validLuma!)).not.toHaveProperty("url");

    expect(
      sanitizeBackupEntry("harbor.queue.sleepAtEnd.v1", JSON.stringify({ enabled: true }), true),
    ).toBeUndefined();
    expect(
      sanitizeBackupEntry("harbor.auth", JSON.stringify({ authKey: "top-secret" }), true),
    ).toBeUndefined();
    expect(
      sanitizeBackupEntry("__proto__", JSON.stringify({ admin: true }), true),
    ).toBeUndefined();
    expect(
      sanitizeBackupEntry("https://user:SECRET@evil.invalid/leak", JSON.stringify({ x: 1 }), true),
    ).toBeUndefined();

    // Future-version check must take precedence over missing data, and prototype keys never pollute
    const futureNoData = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 99 }));
    expect(futureNoData).toEqual({ ok: false, error: "This backup needs a newer version of VAYRA." });

    const protoLegacy = parseBackup(
      JSON.stringify({
        format: LEGACY_BACKUP_FORMAT,
        version: 2,
        data: {
          "__proto__": '{"polluted":true}',
          "harbor.settings": '{"uiLanguage":"fr"}',
        },
      }),
    );
    expect(protoLegacy.ok).toBe(true);
    if (protoLegacy.ok) {
      expect(Object.prototype.hasOwnProperty.call(protoLegacy.backup.data, "__proto__")).toBe(false);
    }
  });
});
