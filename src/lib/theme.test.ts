import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CUSTOM_COLORS,
  DEFAULT_THEME,
  THEME_PRESETS,
  customColorsToTokens,
  getThemeById,
  isKnownPreset,
  nextColorTheme,
  applyTheme,
  activeFontPair,
  FONT_PAIRS,
} from "./theme";
import { exportThemeJson, parseThemeJson } from "./custom-themes";
import { activeLayout } from "./theme";

describe("theme decisions", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps Mac navigation in the same place for every color theme", () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("navigator", { userAgent: "Macintosh", platform: "MacIntel" });
    for (const preset of Object.values(THEME_PRESETS)) {
      expect(activeLayout({ ...DEFAULT_THEME, preset: preset.id })).toBe("sidebar");
      expect(activeFontPair({ ...DEFAULT_THEME, preset: preset.id })).toBe("google-sans");
      expect(activeFontPair({ ...DEFAULT_THEME, preset: preset.id, fontPairOverride: true, fontPair: "general-sans" })).toBe("general-sans");
    }
  });

  it("sets every palette in Google Sans, phone included", () => {
    expect(THEME_PRESETS["opale-light"].fontPair).toBeUndefined();
    for (const preset of ["opale-light", "obsidian", "sage", "ivory"] as const) {
      expect(activeFontPair({ ...DEFAULT_THEME, preset })).toBe("google-sans");
    }
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) wv", platform: "Linux aarch64" });
    expect(activeFontPair({ ...DEFAULT_THEME, preset: "obsidian" })).toBe("google-sans");
    expect(FONT_PAIRS["google-sans"].display).toMatch(/^"Google Sans"/);
    expect(FONT_PAIRS["google-sans"].sans).toMatch(/^"Google Sans"/);
  });

  it("updates saved implicit defaults to Google Sans and honors explicit choices", () => {
    const savedGeist = { ...DEFAULT_THEME, fontPair: "geist" } as const;
    const savedFraunces = { ...DEFAULT_THEME, fontPair: "fraunces-inter" } as const;
    expect(activeFontPair(savedGeist)).toBe("google-sans");
    expect(activeFontPair(savedFraunces)).toBe("google-sans");
    expect(activeFontPair({ ...savedGeist, fontPairOverride: true })).toBe("geist");
    expect(activeFontPair({ ...savedFraunces, fontPairOverride: true })).toBe("fraunces-inter");
  });

  it("keeps the native system pair one family across sizes", () => {
    // Same family; only Windows 11's Segoe UI Variable picks a display or text optical size.
    expect(FONT_PAIRS.system.display.replace("Segoe UI Variable Display", "Segoe UI Variable Text")).toBe(
      FONT_PAIRS.system.sans,
    );
  });

  it("keeps an explicit font choice when switching palettes", () => {
    for (const preset of ["opale-light", "obsidian", "sage", "ivory"] as const) {
      expect(activeFontPair({ ...DEFAULT_THEME, preset, fontPair: "general-sans", fontPairOverride: true })).toBe("general-sans");
    }
  });

  it("preserves Ivory's light controls when exported and imported", () => {
    const result = parseThemeJson(exportThemeJson(THEME_PRESETS.ivory));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.theme.colorScheme).toBe("light");
      expect(result.theme.tokens).toEqual(THEME_PRESETS.ivory.tokens);
    }
  });

  it("switches native controls to light mode for Ivory and resets on dark themes", () => {
    const root = { style: { setProperty: vi.fn(), colorScheme: "" }, dataset: {} as Record<string, string> };
    vi.stubGlobal("document", { documentElement: root });
    applyTheme({ ...DEFAULT_THEME, preset: "ivory" });
    expect(root.style.colorScheme).toBe("light");
    expect(root.dataset.colorScheme).toBe("light");
    expect(root.style.setProperty).toHaveBeenCalledWith("--color-canvas", "#f4f0e7");
    applyTheme({ ...DEFAULT_THEME, preset: "opale-light" });
    expect(root.style.colorScheme).toBe("light");
    expect(root.dataset.colorScheme).toBe("light");
    expect(root.dataset.themePreset).toBe("opale-light");
    expect(root.style.setProperty).toHaveBeenCalledWith("--color-canvas", "#f5f7fa");
    expect(root.style.setProperty).toHaveBeenCalledWith("--vayra-canvas-bg", "var(--color-canvas)");
    expect(root.style.setProperty).toHaveBeenCalledWith("--vayra-top-bg", "var(--color-canvas)");
    applyTheme({ ...DEFAULT_THEME, preset: "obsidian" });
    expect(root.style.colorScheme).toBe("dark");
    expect(root.dataset.colorScheme).toBe("dark");
    applyTheme({ ...DEFAULT_THEME, preset: "cool-grey" });
    expect(root.style.colorScheme).toBe("dark");
    expect(root.dataset.colorScheme).toBe("dark");
    expect(root.dataset.themePreset).toBe("cool-grey");
    expect(root.style.setProperty).toHaveBeenCalledWith(
      "--vayra-canvas-bg",
      THEME_PRESETS["cool-grey"].background?.image,
    );
    expect(root.style.setProperty).toHaveBeenCalledWith("--vayra-top-bg", "#182b3e");
  });

  it.each(["cool-grey", "opale-light", "obsidian", "sage", "ivory"] as const)("keeps %s readable on every opaque surface", (id) => {
    const theme = THEME_PRESETS[id];
    const luminance = (hex: string) => {
      const rgb = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
        .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    };
    expect(Object.keys(theme.tokens).sort()).toEqual(Object.keys(THEME_PRESETS["cool-grey"].tokens).sort());
    for (const fg of ["ink", "ink-muted", "ink-subtle", "accent", "danger"]) {
      const fgVal = theme.tokens[`--color-${fg}`];
      if (!fgVal.startsWith("#")) continue;
      for (const bg of ["canvas", "surface", "elevated", "raised"]) {
        const a = luminance(fgVal);
        const b = luminance(theme.tokens[`--color-${bg}`]);
        expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), `${id}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it("resolves every built-in preset and rejects unknown identifiers", () => {
    for (const id of Object.keys(THEME_PRESETS)) {
      expect(getThemeById(id)?.id).toBe(id);
      expect(isKnownPreset(id)).toBe(true);
    }
    expect(getThemeById("missing-theme")).toBeNull();
    expect(isKnownPreset("missing-theme")).toBe(false);
  });

  it("cycles only through selectable color themes", () => {
    expect(nextColorTheme("missing-theme")).toBe("cool-grey");
    expect(nextColorTheme("crunch")).toBe("cool-grey");

    let current = nextColorTheme("missing-theme");
    const visited = new Set<string>();
    while (!visited.has(current)) {
      visited.add(current);
      current = nextColorTheme(current);
    }

    expect(current).toBe("cool-grey");
    expect(visited.has("crunch")).toBe(false);
    expect(visited.size).toBe(Object.keys(THEME_PRESETS).length - 1);
  });

  it("derives all CSS tokens from custom colors", () => {
    expect(customColorsToTokens(DEFAULT_CUSTOM_COLORS)).toEqual({
      "--color-canvas": "#0c141b",
      "--color-surface": "#111f2c",
      "--color-elevated": "#182b3e",
      "--color-raised": "#26333d",
      "--color-ink": "#ffffff",
      "--color-ink-muted": "#bfd0df",
      "--color-ink-subtle": "#a4b8ca",
      "--color-edge": "#4a647c8c",
      "--color-edge-soft": "#4a647c40",
      "--color-accent": "#ffffff",
      "--color-accent-soft": "#ffffff2e",
      "--color-danger": "#f87171",
    });
  });
});
