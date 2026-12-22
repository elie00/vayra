// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createExoBridge, screenBrightness, setAndroidBackgroundWork, setExoMetadata, setScreenBrightness } from "./bridge";

vi.mock("@/lib/subtitles/parser", () => ({
  fetchAndParse: async (url: string) => url.endsWith("a.srt") ? [{ start: 0, end: 30, text: "first" }] : new Promise(() => {}),
  findActiveCue: (cues: unknown[]) => cues[0],
}));

const IDLE = JSON.stringify({ position: 0, duration: -1, buffered: 0, paused: true, buffering: false, ended: false, error: null });

// Android's Java bridge refuses a method called away from the injected object:
// "Java bridge method can't be invoked on a non-injected object".
function strictBridge() {
  const calls: Array<[string, string | undefined]> = [];
  const api: Record<string, (arg?: string) => string> = {};
  for (const name of [
    "init",
    "setVisible",
    "getState",
    "load",
    "play",
    "pause",
    "stop",
    "destroy",
    "setVolume",
    "setMuted",
    "setResize",
    "setSubTrack",
    "getScreenBrightness",
    "setScreenBrightness",
  ]) {
    api[name] = function (this: unknown, arg?: string) {
      if (this !== api) throw new Error("Java bridge method can't be invoked on a non-injected object");
      calls.push([name, arg]);
      if (name === "getState") return IDLE;
      if (name === "getScreenBrightness") return "0.65";
      return "ok";
    };
  }
  return { api, calls };
}

afterEach(() => {
  delete (window as { HarborExo?: unknown }).HarborExo;
});

it("calls the Java bridge on its own object, so a load reaches ExoPlayer", async () => {
  const { api, calls } = strictBridge();
  (window as { HarborExo?: unknown }).HarborExo = api;
  const bridge = createExoBridge();
  const snaps: string[] = [];
  bridge.subscribe((s) => snaps.push(s.status));
  bridge.attach(document.createElement("div"));
  await bridge.load({ url: "https://media.example.invalid/film.mp4" });
  expect(calls.find(([name]) => name === "load")?.[1]).toContain("film.mp4");
  expect(snaps).not.toContain("error");
  vi.restoreAllMocks();
});

it("maps Fill (panscan) to media3 zoom, Stretch to media3 fill, and Fit to fit", () => {
  const { api, calls } = strictBridge();
  (window as { HarborExo?: unknown }).HarborExo = api;
  const bridge = createExoBridge();
  bridge.attach(document.createElement("div"));

  bridge.setPanscan(1);
  bridge.setStretch(false);
  expect(calls.filter(([n]) => n === "setResize").at(-1)?.[1]).toBe("zoom");

  bridge.setPanscan(0);
  bridge.setStretch(true);
  expect(calls.filter(([n]) => n === "setResize").at(-1)?.[1]).toBe("fill");

  bridge.setStretch(false);
  expect(calls.filter(([n]) => n === "setResize").at(-1)?.[1]).toBe("fit");
});

it("reads and clamps window screen brightness through HarborExo", () => {
  const { api, calls } = strictBridge();
  (window as { HarborExo?: unknown }).HarborExo = api;
  expect(screenBrightness()).toBe(0.65);
  setScreenBrightness(0);
  expect(calls.find(([n]) => n === "setScreenBrightness")?.[1]).toBe("0.01");
  setScreenBrightness(1.5);
  expect(calls.filter(([n]) => n === "setScreenBrightness").at(-1)?.[1]).toBe("1");
});

  it("removes text from the previous subtitle while the next file is pending", async () => {
  (window as { HarborExo?: unknown }).HarborExo = strictBridge().api;
  const bridge = createExoBridge();
  let current = "";
  bridge.subscribe(s => { current = s.subText; });
  bridge.attach(document.createElement("div"));
  try {
    await bridge.load({ url: "https://example.invalid/movie.mp4" });
    await bridge.addSubtitle("https://example.invalid/a.srt", "fr", "A", true);
    await vi.waitFor(() => expect(current).toBe("first"));
    await bridge.addSubtitle("https://example.invalid/b.srt", "en", "B", true);
    expect(current).toBe("");
  } finally {
    bridge.destroy();
  }
});

it("forwards metadata and background work safely to HarborExo", () => {
  // No-op when HarborExo is absent or methods are omitted.
  expect(() => setExoMetadata({ title: "Dune" })).not.toThrow();
  expect(() => setAndroidBackgroundWork(true, "1 download")).not.toThrow();

  const { api, calls } = strictBridge();
  (window as { HarborExo?: unknown }).HarborExo = api;
  expect(() => setExoMetadata({ title: "Dune" })).not.toThrow();
  expect(() => setAndroidBackgroundWork(true, "1 download")).not.toThrow();

  const bgCalls: Array<[boolean, string]> = [];
  api.setMetadata = function (this: unknown, json?: string) {
    if (this !== api) throw new Error("Java bridge method can't be invoked on a non-injected object");
    calls.push(["setMetadata", json]);
    return "ok";
  };
  (api as Record<string, unknown>).setBackgroundWork = function (this: unknown, active: boolean, label: string) {
    if (this !== api) throw new Error("Java bridge method can't be invoked on a non-injected object");
    bgCalls.push([active, label]);
    return "ok";
  };

  setExoMetadata({ title: "Dune", subtitle: "Part Two", artworkUrl: "https://img.invalid/dune.jpg" });
  expect(JSON.parse(calls.find(([n]) => n === "setMetadata")?.[1] ?? "{}")).toEqual({
    title: "Dune",
    subtitle: "Part Two",
    artworkUrl: "https://img.invalid/dune.jpg",
  });

  setAndroidBackgroundWork(true, "2 downloads");
  setAndroidBackgroundWork(false);
  expect(bgCalls).toEqual([
    [true, "2 downloads"],
    [false, ""],
  ]);
});

it("ignores stale loadGen error frames from previous loads", async () => {
  const { api } = strictBridge();
  api.load = function (this: unknown) {
    if (this !== api) throw new Error("Java bridge method can't be invoked on a non-injected object");
    return "ok:2";
  };
  (window as { HarborExo?: unknown }).HarborExo = api;
  const bridge = createExoBridge();
  let lastStatus = "";
  let lastErr: string | null = null;
  bridge.subscribe((s) => {
    lastStatus = s.status;
    lastErr = s.errorCode;
  });
  bridge.attach(document.createElement("div"));
  try {
    await bridge.load({ url: "https://example.invalid/new.m3u8" });
    window.__HARBOR_EXO_EVENT__?.({
      type: "state",
      state: { loadGen: 1, error: "ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED: stale" },
    });
    expect(lastStatus).toBe("loading");
    expect(lastErr).toBeNull();

    window.__HARBOR_EXO_EVENT__?.({
      type: "state",
      state: { loadGen: 2, error: "ERROR_CODE_IO_NETWORK_CONNECTION_FAILED: real" },
    });
    expect(lastStatus).toBe("error");
    expect(lastErr).toBe("network");
  } finally {
    bridge.destroy();
  }
});
