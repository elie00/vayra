// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  categoryForMeta,
  readPlayerPrefs,
  resetPlayerPrefsCache,
  resolveEffectivePrefs,
  writeCategoryPrefs,
  writeEpisodeDelayPrefs,
  writePlayerPrefs,
} from "@/lib/player-prefs";
import { MAX_STARTUP_VOLUME, readPlayerVolume, readStartupPlayerVolume, writePlayerVolume } from "@/lib/player-volume";
import { parseAudioTag, parseLanguages, parseSubtitleLanguages } from "@/lib/streams/parser/parser-language";
import { isAuxiliaryAudioTrack, isForcedTrack, pickBestTrack } from "@/lib/subtitles/language";
import { emptySnapshot, type PlayerBridge, type PlayerSnapshot, type TrackInfo } from "@/lib/player/bridge";
import { DEFAULT as DEFAULT_SETTINGS } from "@/lib/settings/defaults";
import type { Settings } from "@/lib/settings";
import type { PlayerSrc } from "@/lib/view";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/subtitles/search", () => ({ searchSubtitles: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/subtitles/addon-source", () => ({ gatherSubtitleAddons: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/providers/tmdb", () => ({ tmdbImdbId: vi.fn().mockResolvedValue(null) }));

import { useTrackAutoload } from "./hooks/use-track-autoload";
import { useSubStyleApply } from "./hooks/use-sub-style-apply";
import {
  clearTemporarySubtitleState,
  TEMP_SUB_SKIP_BACK_MS,
  useContextualSubs,
} from "./hooks/use-contextual-subs";

function makeBridge() {
  return {
    attach: vi.fn(),
    detach: vi.fn(),
    load: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    setRate: vi.fn(),
    setAudioTrack: vi.fn(),
    setSubtitleTrack: vi.fn(),
    setSubVisible: vi.fn(),
    setSubStyle: vi.fn(),
    setSubDelay: vi.fn(),
    setAudioDelay: vi.fn(),
    setAudioNormalize: vi.fn(),
    setAudioProfile: vi.fn(),
    setAudioDevice: vi.fn(),
    addSubtitle: vi.fn().mockResolvedValue(true),
    getSelectedTrackCues: vi.fn().mockReturnValue(null),
    getSelectedTrackUrl: vi.fn().mockReturnValue(null),
    requestPiP: vi.fn(),
    exitPiP: vi.fn(),
    requestFullscreen: vi.fn(),
    exitFullscreen: vi.fn(),
    capabilities: () => ({ engine: "exo" as const, pictureInPicture: true, airplay: false, chromecast: false, hardwareDecode: true }),
    subscribe: vi.fn(() => () => {}),
    destroy: vi.fn(),
  } as unknown as PlayerBridge & {
    setAudioTrack: ReturnType<typeof vi.fn>;
    setSubtitleTrack: ReturnType<typeof vi.fn>;
    setSubStyle: ReturnType<typeof vi.fn>;
    setSubDelay: ReturnType<typeof vi.fn>;
    setAudioDelay: ReturnType<typeof vi.fn>;
  };
}

let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  resetPlayerPrefsCache();
  clearTemporarySubtitleState();
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = null;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("P1-B 5-level preferences, VOSTFR parsing, track ranking & startup volume safety", () => {
  it("cascades Category -> Series -> Episode/Edition delays -> Session without bleeding S1E1 delay to S1E2", () => {
    expect(categoryForMeta({ id: "kitsu:123", type: "series" })).toBe("anime");
    expect(categoryForMeta({ id: "tt0141842", type: "series" })).toBe("series");
    expect(categoryForMeta({ id: "tt0133093", type: "movie" })).toBe("movie");

    writeCategoryPrefs("anime", { audioLang: "ja", subLang: "fr", rate: 1.0 });
    writePlayerPrefs("tt0141842", { audioLang: "en", subLang: "fr" });
    writeEpisodeDelayPrefs("tt0141842", { subDelaySec: 0.25, audioDelaySec: -0.1 }, { season: 1, episode: 1 });

    // S1E1 gets its +0.25s sub delay and -0.1s audio delay.
    expect(resolveEffectivePrefs({ metaId: "tt0141842", category: "series", season: 1, episode: 1 })).toMatchObject({
      audioLang: "en",
      subLang: "fr",
      subDelaySec: 0.25,
      audioDelaySec: -0.1,
    });

    // S1E2 inherits series language prefs but NOT S1E1's timing delays!
    const ep2 = resolveEffectivePrefs({ metaId: "tt0141842", category: "series", season: 1, episode: 2 });
    expect(ep2.audioLang).toBe("en");
    expect(ep2.subLang).toBe("fr");
    expect(ep2.subDelaySec).toBeUndefined();
    expect(ep2.audioDelaySec).toBeUndefined();

    // Category defaults apply to another anime with no show override.
    expect(resolveEffectivePrefs({ metaId: "kitsu:999", category: "anime", season: 1, episode: 1 })).toMatchObject({
      audioLang: "ja",
      subLang: "fr",
    });

    // Temporary session overrides everything cleanly.
    expect(
      resolveEffectivePrefs({
        metaId: "tt0141842",
        category: "series",
        season: 1,
        episode: 1,
        session: { audioLang: "fr", subDelaySec: 0 },
      }),
    ).toMatchObject({ audioLang: "fr", subDelaySec: 0 });
  });

  it("does not misclassify VOSTFR as French audio", () => {
    expect(parseLanguages("Solo.Leveling.S01E01.1080p.VOSTFR-GRP")).toEqual([]);
    expect(parseLanguages("Solo.Leveling.S01E01.1080p.ENG.VOSTFR-GRP")).toEqual(["English"]);
    expect(parseSubtitleLanguages("Solo.Leveling.S01E01.1080p.VOSTFR-GRP")).toEqual(["French"]);
    expect(parseAudioTag("Solo.Leveling.S01E01.1080p.VOSTFR-GRP")).toBe("VOSTFR");
  });

  it("checks TrackInfo.forced and avoids selecting Commentary / Audio Description over main audio", () => {
    expect(isForcedTrack({ forced: true, title: "English" })).toBe(true);
    expect(isForcedTrack({ forced: false, title: "English Forced" })).toBe(true);
    expect(isAuxiliaryAudioTrack({ title: "English (Audio Description)" })).toBe(true);
    expect(isAuxiliaryAudioTrack({ title: "Director's Commentary" })).toBe(true);
    expect(isAuxiliaryAudioTrack({ title: "English 5.1" })).toBe(false);

    const audioTracks: TrackInfo[] = [
      { id: "1", label: "English · Director's Commentary", title: "Director's Commentary", lang: "en", kind: "audio", selected: false, default: true },
      { id: "2", label: "English · Audio Description", title: "Audio Description", lang: "en", kind: "audio", selected: false },
      { id: "3", label: "English 5.1", title: "English 5.1", lang: "en", kind: "audio", selected: false },
    ];
    expect(pickBestTrack(audioTracks, ["English"])?.id).toBe("3");

    const subTracks: TrackInfo[] = [
      { id: "10", label: "French", lang: "fr", kind: "subtitle", selected: false, forced: true },
      { id: "11", label: "French SDH", lang: "fr", kind: "subtitle", selected: false, hearingImpaired: true },
      { id: "12", label: "French Full", lang: "fr", kind: "subtitle", selected: false },
    ];
    expect(pickBestTrack(subTracks, ["French"])?.id).toBe("12");
  });

  it("caps cold-start startup volume at <= 100% while keeping runtime boost readable", () => {
    writePlayerVolume({ volume: 4.5, muted: false });
    expect(readPlayerVolume()).toEqual({ volume: 4.5, muted: false });
    expect(readStartupPlayerVolume()).toEqual({ volume: MAX_STARTUP_VOLUME, muted: false });
    writePlayerVolume({ volume: 0.6, muted: true });
    expect(readStartupPlayerVolume()).toEqual({ volume: 0.6, muted: true });
  });
});

describe("P1-B Android Exo subtitle styling, episode delay reset & contextual temp subtitles", () => {
  it("applies SubtitleStyle to ExoPlayer bridge when engine is exo", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const bridge = makeBridge();
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      subFontColor: "#FFEE00",
      subOpacity: 0.9,
      subStyle: "box",
      subBoxColor: "#111111",
      subBoxOpacity: 0.5,
      subFontSize: 40,
    };
    function Probe() {
      useSubStyleApply({
        engine: "exo",
        bridgeRef: { current: bridge },
        settings,
        assNativeActive: false,
        imageNativeActive: false,
        bridgeReady: true,
        mediaReady: true,
        bridgeKey: "exo-1",
      });
      return null;
    }
    root = createRoot(document.createElement("div"));
    act(() => root!.render(<Probe />));
    expect(bridge.setSubStyle).toHaveBeenCalledWith(
      expect.objectContaining({
        fgColor: "#E6FFEE00",
        edge: "none",
      }),
    );
  });

  it("waits for the first P2P frame before selecting embedded subtitles, even with an unchanged track list", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const bridge = makeBridge();
    const src: PlayerSrc = {
      meta: { id: "tt0141842", type: "series", name: "Test" },
      episode: { season: 1, episode: 1 }, title: "S1E1", url: "http://127.0.0.1:61992/stream/test/0",
    };
    writePlayerPrefs(src.meta.id, { audioLang: "en", subLang: "fr" });
    const tracks: TrackInfo[] = [
      { id: "1", label: "English", lang: "en", kind: "subtitle", selected: false },
      { id: "12", label: "French", lang: "fr", kind: "subtitle", selected: false },
    ];
    function Probe({ rendered }: { rendered: boolean }) {
      useTrackAutoload({
        bridgeRef: { current: bridge }, src, engine: "mpv", settings: DEFAULT_SETTINGS, authKey: null,
        snap: { ...emptySnapshot, status: "playing", durationSec: 3599, rendered, subtitleTracks: tracks },
      });
      return null;
    }
    root = createRoot(document.createElement("div"));
    act(() => root!.render(<Probe rendered={false} />));
    expect(bridge.setSubtitleTrack).not.toHaveBeenCalled();
    act(() => root!.render(<Probe rendered />));
    act(() => root!.render(<Probe rendered />));
    expect(bridge.setSubtitleTrack).toHaveBeenCalledExactlyOnceWith("12");
  });

  it("resets subDelaySec to 0 when advancing from S1E1 (saved +0.25s) to S1E2", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    writeEpisodeDelayPrefs("tt0141842", { subDelaySec: 0.25 }, { season: 1, episode: 1 });
    const bridge = makeBridge();
    const audioTracks: TrackInfo[] = [{ id: "a1", label: "English", lang: "en", kind: "audio", selected: true }];

    function Probe({ ep, delay }: { ep: number; delay: number }) {
      const src = {
        meta: { id: "tt0141842", type: "series", name: "The Sopranos" },
        episode: { season: 1, episode: ep },
        url: `https://example.invalid/s1e${ep}.mkv`,
        title: `S01E0${ep}`,
      } as PlayerSrc;
      const snap: PlayerSnapshot = {
        ...emptySnapshot,
        status: "playing",
        durationSec: 3600,
        subDelaySec: delay,
        audioTracks,
      };
      useTrackAutoload({
        bridgeRef: { current: bridge },
        src,
        snap,
        engine: "mpv",
        settings: DEFAULT_SETTINGS,
        authKey: null,
      });
      return null;
    }

    root = createRoot(document.createElement("div"));
    act(() => root!.render(<Probe ep={1} delay={0} />));
    expect(bridge.setSubDelay).toHaveBeenCalledWith(0.25);
    bridge.setSubDelay.mockClear();

    // Advance to S1E2 while mpv still reports the previous 0.25s delay: must reset to 0.
    act(() => root!.render(<Probe ep={2} delay={0.25} />));
    expect(bridge.setSubDelay).toHaveBeenCalledWith(0);
  });

  it("enables temporary subtitles on mute (restoring on unmute) and for 15s on skip-back without altering saved prefs", () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const bridge = makeBridge();
    const settings: Settings = { ...DEFAULT_SETTINGS, preferredSubLangs: ["French"], subtitlesOffByDefault: true };
    const subTracks = (selectedId: string | null): TrackInfo[] => [
      { id: "s-en", label: "English", lang: "en", kind: "subtitle", selected: selectedId === "s-en" },
      { id: "s-fr", label: "French", lang: "fr", kind: "subtitle", selected: selectedId === "s-fr" },
    ];
    let skipBackFn!: (delta: number) => void;

    function Probe({ muted, selectedSub }: { muted: boolean; selectedSub: string | null }) {
      const snap: PlayerSnapshot = {
        ...emptySnapshot,
        status: "playing",
        muted,
        subtitleTracks: subTracks(selectedSub),
      };
      const ctx = useContextualSubs({
        bridgeRef: { current: bridge },
        snap,
        settings,
        isLive: false,
        resetKey: "tt0141842|1|1",
      });
      skipBackFn = ctx.onSkipBack;
      return null;
    }

    root = createRoot(document.createElement("div"));
    act(() => root!.render(<Probe muted={false} selectedSub={null} />));

    // 1. Mute -> activates preferred French subtitle without persisting prefs.
    act(() => root!.render(<Probe muted={true} selectedSub={null} />));
    expect(bridge.setSubtitleTrack).toHaveBeenCalledWith("s-fr");
    expect(readPlayerPrefs("tt0141842")).toBeNull();
    bridge.setSubtitleTrack.mockClear();

    // 2. Unmute -> turns subtitles back off.
    act(() => root!.render(<Probe muted={false} selectedSub="s-fr" />));
    expect(bridge.setSubtitleTrack).toHaveBeenCalledWith(null);
    bridge.setSubtitleTrack.mockClear();

    // 3. Skip-back (-10s) -> turns on French subtitle for 15s, then turns off.
    act(() => root!.render(<Probe muted={false} selectedSub={null} />));
    act(() => skipBackFn(-10));
    expect(bridge.setSubtitleTrack).toHaveBeenCalledWith("s-fr");
    bridge.setSubtitleTrack.mockClear();

    act(() => vi.advanceTimersByTime(TEMP_SUB_SKIP_BACK_MS - 1000));
    expect(bridge.setSubtitleTrack).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1500));
    expect(bridge.setSubtitleTrack).toHaveBeenCalledWith(null);
  });
});
