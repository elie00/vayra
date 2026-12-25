// @vitest-environment jsdom
import { expect, it } from "vitest";
import type { Settings } from "@/lib/settings";
import type { PlayerSrc } from "@/lib/view";
import { startupSubtitleLanguage } from "./startup-subtitles";

const url = "http://127.0.0.1:8000/stream/abc/0";
const src = { meta: { id: "tmdb:tv:1398", type: "series", name: "Les Soprano" }, url } as PlayerSrc;
const settings = { preferredSubLangs: ["English", "French"] } as Settings;
it("hints only a valid P2P language without overriding disabled, forced or manually chosen subtitles", () => {
  expect(startupSubtitleLanguage(src, url, settings)).toBe("en");
  expect(startupSubtitleLanguage(src, "https://example.invalid", settings)).toBeUndefined();
  expect(startupSubtitleLanguage(src, url, { ...settings, subtitlesOffByDefault: true })).toBeUndefined();
  expect(startupSubtitleLanguage(src, url, { ...settings, forcedSubsWhenNativeAudio: true })).toBeUndefined();
  expect(startupSubtitleLanguage({ ...src, subtitlePreselect: { off: true } }, url, settings)).toBeUndefined();
});
