// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { Meta } from "./cinemeta";
import type { PipelineResult } from "./streams/pipeline";
import {
  buildPickerConfigHash,
  clearPickerCache,
  getPickerCache,
  setPickerCache,
} from "./picker-cache";

const meta: Meta = {
  id: "tt1375666",
  type: "movie",
  name: "Inception",
};

const fakeResult = {
  picker: {
    all: [{ url: "https://example.com/stream.mkv" }],
    best: null,
    groups: [],
  },
  rejected: [],
  raw: { addon: [], library: [] },
} as unknown as PipelineResult;

beforeEach(() => {
  clearPickerCache();
});

describe("picker-cache", () => {
  it("only invalidates a reordered list if the user sorts by addon", () => {
    const hash = (streamSort: string, addonTransportUrls: string[]) => buildPickerConfigHash({
      streamSort, addonTransportUrls, debridSlugs: [], scraperKeys: [], filterMode: "balanced",
    });
    expect(hash("harbor", ["a", "b"])).toBe(hash("harbor", ["b", "a"]));
    expect(hash("addon", ["a", "b"])).not.toBe(hash("addon", ["b", "a"]));
  });

  it("invalidates config hash when playback or language preferences change", () => {
    const base = {
      addonTransportUrls: ["https://addon.example/manifest.json"],
      debridSlugs: ["torbox"],
      scraperKeys: [],
      filterMode: "balanced",
      preferredLanguages: ["fr"],
      preferredAudioLangs: ["fr"],
      requirePreferredLanguage: false,
      bandwidthMbps: 50,
      streamSort: "quality",
      playerEngine: "mpv",
    };

    const h0 = buildPickerConfigHash(base);
    expect(buildPickerConfigHash({ ...base, preferredLanguages: ["en"] })).not.toBe(h0);
    expect(buildPickerConfigHash({ ...base, preferredAudioLangs: ["ja"] })).not.toBe(h0);
    expect(buildPickerConfigHash({ ...base, requirePreferredLanguage: true })).not.toBe(h0);
    expect(buildPickerConfigHash({ ...base, bandwidthMbps: 15 })).not.toBe(h0);
    expect(buildPickerConfigHash({ ...base, streamSort: "addon" })).not.toBe(h0);
    expect(buildPickerConfigHash({ ...base, playerEngine: "html5" })).not.toBe(h0);
  });

  it("tracks partial vs complete entries and evicts on config hash mismatch", () => {
    const hash = buildPickerConfigHash({
      addonTransportUrls: ["https://addon.example/manifest.json"],
      debridSlugs: [],
      scraperKeys: [],
      filterMode: "balanced",
    });
    setPickerCache(meta, undefined, fakeResult, hash, false);
    const entry = getPickerCache(meta, undefined, hash);
    expect(entry?.complete).toBe(false);

    expect(getPickerCache(meta, undefined, "different-hash")).toBeNull();
  });
});
