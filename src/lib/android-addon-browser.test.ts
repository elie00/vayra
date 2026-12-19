import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeAndroidAddonBrowser,
  hasAndroidAddonBrowser,
  isAndroidAddonBrowserOpen,
  normalizeCapturedAddonUrl,
  openAndroidAddonBrowser,
} from "./android-addon-browser";

describe("android-addon-browser bridge", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports unavailable when window.VayraAddonBrowser is missing or incomplete", () => {
    vi.stubGlobal("window", {});
    expect(hasAndroidAddonBrowser()).toBe(false);
    expect(openAndroidAddonBrowser("https://example.com/configure")).toBe(false);
    expect(closeAndroidAddonBrowser()).toBe(false);
    expect(isAndroidAddonBrowserOpen()).toBe(false);

    vi.stubGlobal("window", { VayraAddonBrowser: { open: vi.fn() } });
    expect(hasAndroidAddonBrowser()).toBe(false);
  });

  it("forwards open, close, and isOpen when the native bridge exists", () => {
    const open = vi.fn();
    const close = vi.fn();
    const isOpen = vi.fn(() => true);
    vi.stubGlobal("window", { VayraAddonBrowser: { open, close, isOpen } });

    expect(hasAndroidAddonBrowser()).toBe(true);
    expect(openAndroidAddonBrowser("https://torrentio.strem.fun/configure", "Torrentio")).toBe(
      true,
    );
    expect(open).toHaveBeenCalledWith("https://torrentio.strem.fun/configure", "Torrentio");
    expect(isAndroidAddonBrowserOpen()).toBe(true);
    expect(closeAndroidAddonBrowser()).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("returns false safely if bridge methods throw", () => {
    vi.stubGlobal("window", {
      VayraAddonBrowser: {
        open: () => {
          throw new Error("boom");
        },
        close: () => {
          throw new Error("boom");
        },
        isOpen: () => {
          throw new Error("boom");
        },
      },
    });
    expect(openAndroidAddonBrowser("https://example.com/configure")).toBe(false);
    expect(closeAndroidAddonBrowser()).toBe(false);
    expect(isAndroidAddonBrowserOpen()).toBe(false);
  });
});

describe("normalizeCapturedAddonUrl", () => {
  it("accepts stremio:// addon and detail links", () => {
    expect(normalizeCapturedAddonUrl("stremio://torrentio.strem.fun/manifest.json")).toBe(
      "stremio://torrentio.strem.fun/manifest.json",
    );
    expect(normalizeCapturedAddonUrl("  STREMIO://detail/movie/tt1234567  ")).toBe(
      "stremio://detail/movie/tt1234567",
    );
    expect(normalizeCapturedAddonUrl("stremio://")).toBeNull();
  });

  it("accepts direct http(s) manifest.json URLs and rejects other pages", () => {
    expect(normalizeCapturedAddonUrl("https://comet.elfhosted.com/abc/manifest.json")).toBe(
      "https://comet.elfhosted.com/abc/manifest.json",
    );
    expect(normalizeCapturedAddonUrl("http://localhost:7000/manifest.json?foo=1")).toBe(
      "http://localhost:7000/manifest.json?foo=1",
    );
    expect(normalizeCapturedAddonUrl("https://comet.elfhosted.com/configure")).toBeNull();
    expect(normalizeCapturedAddonUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeCapturedAddonUrl("")).toBeNull();
  });

  it("extracts stremio:// and manifest.json from intent:// URLs", () => {
    expect(
      normalizeCapturedAddonUrl(
        "intent://torrentio.strem.fun/rd=KEY/manifest.json#Intent;scheme=stremio;package=com.stremio.one;end",
      ),
    ).toBe("stremio://torrentio.strem.fun/rd=KEY/manifest.json");

    expect(
      normalizeCapturedAddonUrl(
        "intent://comet.elfhosted.com/manifest.json#Intent;scheme=https;end",
      ),
    ).toBe("https://comet.elfhosted.com/manifest.json");

    expect(
      normalizeCapturedAddonUrl(
        "intent://open#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Fexample.com%2Fmanifest.json;end",
      ),
    ).toBe("https://example.com/manifest.json");

    expect(
      normalizeCapturedAddonUrl(
        "intent://example.com/configure#Intent;scheme=https;package=com.android.chrome;end",
      ),
    ).toBeNull();
  });
});
