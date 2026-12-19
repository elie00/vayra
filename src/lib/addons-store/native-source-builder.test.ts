import { describe, expect, it } from "vitest";
import { COMET_ID, cometKeyFromUrl } from "@/lib/addon-store";
import { liteHttpStreamTransportUrl } from "@/lib/lite/addon-pack";
import {
  NATIVE_DEBRID_PROVIDERS,
  NATIVE_STARTER_FREE_SOURCES,
  describeNativeDebridSources,
} from "./native-source-builder";

describe("describeNativeDebridSources", () => {
  it("returns an empty list when the API key is empty or whitespace", () => {
    for (const provider of NATIVE_DEBRID_PROVIDERS) {
      expect(describeNativeDebridSources(provider.id, "")).toEqual([]);
      expect(describeNativeDebridSources(provider.id, "   ")).toEqual([]);
    }
  });

  it("builds Torrentio and Comet URLs for Real-Debrid, AllDebrid, Premiumize, and Debrid-Link", () => {
    const expected: Record<string, { torrentio: string; comet: string }> = {
      rd: { torrentio: "realdebrid=KEY123", comet: "realdebrid" },
      ad: { torrentio: "alldebrid=KEY123", comet: "alldebrid" },
      pm: { torrentio: "premiumize=KEY123", comet: "premiumize" },
      dl: { torrentio: "debridlink=KEY123", comet: "debridlink" },
    };

    for (const [id, spec] of Object.entries(expected)) {
      const list = describeNativeDebridSources(
        id as "rd" | "ad" | "pm" | "dl",
        "  KEY123  ",
      );
      expect(list).toHaveLength(2);
      const torrentio = list.find((s) => s.id === "com.stremio.torrentio.addon");
      const comet = list.find((s) => s.id === COMET_ID);
      expect(torrentio?.url).toBe(`https://torrentio.strem.fun/${spec.torrentio}/manifest.json`);
      expect(torrentio?.kind).toBe("debrid");
      expect(comet).toBeDefined();
      expect(cometKeyFromUrl(comet!.url)).toEqual({ service: spec.comet, apiKey: "KEY123" });
    }
  });

  it("includes the official TorBox addon when TorBox is selected", () => {
    const list = describeNativeDebridSources("tb", "TB_SECRET", ["French"]);
    expect(list.map((s) => s.id)).toEqual([
      "com.stremio.torrentio.addon",
      COMET_ID,
      "app.torbox.stremio",
    ]);
    expect(list[0].url).toBe(
      "https://torrentio.strem.fun/language=french|torbox=TB_SECRET/manifest.json",
    );
    expect(cometKeyFromUrl(list[1].url)).toEqual({ service: "torbox", apiKey: "TB_SECRET" });
    expect(list[2].url).toBe("https://stremio.torbox.app/TB_SECRET/manifest.json");
  });
});

describe("NATIVE_STARTER_FREE_SOURCES", () => {
  it("provides zero-config free starter sources reusing repo URLs", () => {
    expect(NATIVE_STARTER_FREE_SOURCES.length).toBeGreaterThanOrEqual(2);
    for (const src of NATIVE_STARTER_FREE_SOURCES) {
      expect(src.kind).toBe("free");
      expect(src.url).toMatch(/^https:\/\/.+\/manifest\.json$/);
    }
    const webstreamr = NATIVE_STARTER_FREE_SOURCES.find((s) => s.id === "webstreamr-mbg");
    expect(webstreamr?.url).toBe(liteHttpStreamTransportUrl());
  });
});
