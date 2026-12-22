// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { SessionHandoffBanner } from "@/components/session-handoff-banner";
import { setLinkStatus, NO_LINK } from "@/lib/connect/link";
import { importConnectHistory } from "@/lib/connect/history";
import { lumaStore, disposeLumaStore } from "@/lib/luma/store";
import { readResumeEntry } from "@/lib/resume";
import { validatedDownloadSource } from "@/lib/download/offline-playback";
import { useBridgeLoad } from "@/views/player/hooks/use-bridge-load";
import { useSceneContinuity } from "@/views/player/hooks/use-scene-continuity";
import { snapChangedIgnoringClock } from "@/views/player/hooks/player-snapshot";
import { emptySnapshot, type PlayerBridge } from "@/lib/player/bridge";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import { resolveDetailSeriesTarget } from "./detail-target";
import {
  clearDialogueAnchors,
  readDialogueAnchor,
  sceneAnchorKey,
} from "./scene-align";
import {
  portableLanguages,
  resetPlayerPrefsCache,
  resolveEffectivePrefs,
  writePlayerPrefs,
  writeEpisodeDelayPrefs,
} from "@/lib/player-prefs";
import { playedSeconds } from "@/lib/viewing-progress";
import type { PlayerSrc } from "@/lib/view";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd) => (cmd === "download_file_valid" ? true : null)),
}));
const open = vi.hoisted(() => vi.fn());
vi.mock("@/lib/view", () => ({
  useView: () => ({
    openPicker: open,
    openPlayer: vi.fn(),
    openMeta: vi.fn(),
  }),
}));
vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: { resumePlayback: true, resumePrompt: false },
  }),
}));
vi.mock("@/lib/subtitles/parser", () => ({
  fetchAndParse: vi.fn(async () => [
    { start: 9, end: 11, text: "Voici le premier dialogue" },
    { start: 69, end: 71, text: "Voici le dernier dialogue" },
  ]),
}));
const meta = { id: "tt0141842", type: "series" as const, name: "Les Soprano" };
const episode = { season: 1, episode: 1 };
const base = {
  metaId: meta.id,
  mediaType: meta.type,
  title: meta.name,
  ...episode,
  durationMs: 3_600_000,
  positionMs: 1_394_000,
};
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  disposeLumaStore("default");
  resetPlayerPrefsCache();
  clearDialogueAnchors();
  setPlaybackClock(0, 0);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  setLinkStatus(NO_LINK);
  vi.unstubAllGlobals();
});
it("fiche — retrouver un spécial de saison zéro après import", () => {
  expect(
    importConnectHistory([{ ...base, season: 0, updatedAt: Date.now() }]),
  ).toBe(1);
  expect(readResumeEntry(meta.id, 0, 1)?.ms).toBe(1_394_000);
  expect(
    resolveDetailSeriesTarget({
      metaId: meta.id,
      metaName: meta.name,
      isAnime: false,
      lumaDocument: lumaStore().getSnapshot().document,
    }),
  ).toEqual({ season: 0, episode: 1 });
});
it("mode privé — le bouton Continuer ici doit transmettre la position sans l'enregistrer", async () => {
  lumaStore().setRememberActivity(false);
  expect(lumaStore().getSnapshot().document.preferences.rememberActivity).toBe(
    false,
  );
  setLinkStatus({
    mac: { name: "Mac", address: "127.0.0.1" },
    connected: true,
    state: {
      status: "paused",
      positionSec: 1394.8,
      durationSec: 3600,
      rate: 1,
      volume: 0.8,
      muted: false,
      title: meta.name,
      meta,
      episode,
      at: Date.now(),
    },
  });
  await act(async () => root.render(<SessionHandoffBanner />));
  const btn = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Continue here"),
  );
  expect(btn).toBeTruthy();
  await act(async () => btn!.click());
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: meta.id }), episode,
    expect.objectContaining({ handoffSec: 1394.8 }));
  expect(readResumeEntry(meta.id, 1, 1)).toBeNull();
});
it.each([meta.id, "tmdb:tv:1398"])(
  "copie hors ligne ouverte via %s — transmettre 1394 secondes au lecteur",
  async (id) => {
    expect(importConnectHistory([{ ...base, updatedAt: Date.now() }])).toBe(1);
    const source = await validatedDownloadSource(
      {
        id: "dl-test",
        metaId: meta.id,
        aliases: ["tmdb:tv:1398"],
        title: meta.name,
        subtitle: "S01E01",
        poster: null,
        ...episode,
        streamLabel: "1080p",
        url: "https://example.invalid/1.mkv",
        path: "/storage/test.mkv",
        status: "done",
        receivedBytes: 100,
        totalBytes: 100,
        ratio: 1,
        bytesPerSec: 0,
        error: null,
        startedAt: Date.now(),
      },
      { ...meta, id },
      episode,
    );
    expect(source?.url).toBe("/storage/test.mkv");
    const load = vi.fn(async () => {});
    const bridgeRef = {
      current: {
        load,
        play: vi.fn(async () => {}),
        subscribe: vi.fn(() => () => {}),
        seek: vi.fn(),
      } as unknown as PlayerBridge,
    };
    function Player() {
      useBridgeLoad({
        bridgeRef,
        inRoomRef: { current: false },
        isHostRef: { current: false },
        bridgeReady: true,
        bridgeKey: "exo",
        src: source!,
        transcodedUrl: null,
        ...episode,
        authKey: null,
      });
      return null;
    }
    await act(async () => root.render(<Player />));
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ startAtSec: 1394 }),
    );
  },
);
it("la mémoire des scènes doit suivre l'horloge pendant une lecture continue", async () => {
  const snap = {
    ...emptySnapshot,
    status: "playing" as const,
    positionSec: 10,
    durationSec: 3600,
  };
  const src: PlayerSrc = {
    meta,
    episode,
    url: "/storage/test.mkv",
    title: meta.name,
    subtitles: [{ lang: "fr", id: "a", url: "/storage/test.srt" }],
  };
  function Player() {
    useSceneContinuity({
      src,
      snap,
      liveUrl: src.url,
      isLiveLike: false,
      soloMismatch: null,
    });
    return null;
  }
  const key = sceneAnchorKey(meta.id, 1, 1);
  setPlaybackClock(10, 30);
  await act(async () => root.render(<Player />));
  await vi.waitFor(() => expect(readDialogueAnchor(key)?.positionSec).toBe(10));
  await act(async () => {
    for (let pos = 11; pos <= 70; pos++) {
      expect(
        snapChangedIgnoringClock(snap, {
          ...snap,
          positionSec: pos,
          bufferedSec: pos + 20,
        }),
      ).toBe(false);
      setPlaybackClock(pos, pos + 20);
    }
  });
  expect(readDialogueAnchor(key)?.positionSec).toBe(70);
});
it("témoin — langues portables, délai propre à S1E1 et aucun crédit pour un saut", () => {
  writePlayerPrefs(meta.id, { audioLang: "en", subLang: "fr", subsOff: false });
  writeEpisodeDelayPrefs(meta.id, { subDelaySec: 1.5 }, episode);
  expect(portableLanguages(meta.id)).toMatchObject({
    audioLang: "en",
    subLang: "fr",
    subsOff: false,
  });
  expect(portableLanguages(meta.id)).not.toHaveProperty("subDelaySec");
  expect(
    resolveEffectivePrefs({ metaId: meta.id, ...episode }).subDelaySec,
  ).toBe(1.5);
  expect(
    resolveEffectivePrefs({ metaId: meta.id, season: 1, episode: 2 })
      .subDelaySec,
  ).toBeUndefined();
  expect(playedSeconds(1394, 1)).toBe(0);
});
