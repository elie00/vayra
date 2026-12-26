import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerSnapshot } from "./bridge";
import { RESUME_CHECK_MS, RESUME_RECOVERY_MS } from "./resume-recovery";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  feedback: vi.fn(),
  onResized: vi.fn(),
  onMoved: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onResized: mocks.onResized,
    onMoved: mocks.onMoved,
  }),
}));
vi.mock("@/lib/app-feedback", () => ({ emitAppFeedback: mocks.feedback }));
vi.mock("@/lib/i18n", () => ({ t: (text: string) => text }));
import { createMpvBridge } from "./mpv";

let event: (payload: Record<string, unknown>) => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  mocks.invoke.mockReset().mockResolvedValue(undefined);
  mocks.feedback.mockReset();
  mocks.onResized.mockReset().mockResolvedValue(() => {});
  mocks.onMoved.mockReset().mockResolvedValue(() => {});
  mocks.listen.mockImplementation(async (name, listener) => {
    if (name === "mpv://event") event = (payload) => listener({ payload });
    return () => {};
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function loaded(isLive = false) {
  const bridge = createMpvBridge();
  let snapshot!: PlayerSnapshot;
  bridge.subscribe((value) => { snapshot = value; });
  await bridge.load({ url: "https://example.invalid/film.mkv", headers: { Authorization: "fake" }, isLive });
  event({ event: "file-loaded" });
  property("duration", 3600);
  property("time-pos", 1800);
  event({ event: "playback-restart" });
  mocks.invoke.mockClear();
  return { bridge, snapshot: () => snapshot };
}
function property(name: string, data: unknown) { event({ event: "property-change", name, data }); }
function reloadCalls() {
  return mocks.invoke.mock.calls.filter(([name, args]) => name === "mpv_command" && args.cmd[0] === "loadfile");
}

describe("mpv resume integration", () => {
  it("switches an exact downloaded copy at the bookmark without recreating the window", async () => {
    const { bridge } = await loaded();
    await bridge.load({ url: "https://example.invalid/film.mkv", resolveLocalResume: async () => "/Downloads/film.mkv" });
    event({ event: "file-loaded" }); property("time-pos", 1800);
    bridge.pause(); mocks.invoke.mockClear();
    await bridge.play();
    await vi.advanceTimersByTimeAsync(0);
    expect(reloadCalls()[0][1].cmd).toEqual(["loadfile", "/Downloads/film.mkv", "replace", 0, expect.stringContaining("start=1800")]);
    expect(mocks.invoke.mock.calls.some(([name]) => /fullscreen|mpv_start/.test(name))).toBe(false);
  });
  it("does not switch to a local file after the viewer cancels the pending check", async () => {
    const { bridge } = await loaded();
    let resolve!: (url: string) => void;
    await bridge.load({ url: "https://example.invalid/film.mkv", resolveLocalResume: () => new Promise((done) => { resolve = done; }) });
    event({ event: "file-loaded" }); bridge.pause(); mocks.invoke.mockClear();
    const playing = bridge.play(); bridge.pause(); resolve("/Downloads/film.mkv"); await playing;
    expect(reloadCalls()).toHaveLength(0);
  });
  it("exposes reconnection and lets Cancel keep the current video paused", async () => {
    const { bridge, snapshot } = await loaded();
    bridge.pause();
    await bridge.play();
    await vi.advanceTimersByTimeAsync(RESUME_CHECK_MS);
    expect(snapshot().resumeRecovery).toBe("reconnecting");
    bridge.pause();
    expect(snapshot().resumeRecovery).toBeNull();
    await vi.advanceTimersByTimeAsync(RESUME_RECOVERY_MS);
    expect(snapshot().status).toBe("paused");
    expect(mocks.invoke.mock.calls.some(([name]) => name === "window_fullscreen_exit")).toBe(false);
  });
  it("honors unpause events from native media controls", async () => {
    const { bridge, snapshot } = await loaded();
    bridge.pause();
    property("pause", false);
    expect(snapshot().status).toBe("playing");
  });

  it("does not reissue the startup prompt pause when file-loaded arrives during resume", async () => {
    const bridge = createMpvBridge();
    let snapshot!: PlayerSnapshot;
    bridge.subscribe((value) => { snapshot = value; });
    await bridge.load({ url: "http://127.0.0.1:8000/stream/abc/0" });
    bridge.pause();
    property("pause", true);
    property("duration", 3601.557);
    event({ event: "file-loaded" });
    expect(snapshot.status).toBe("paused");
    bridge.seek(34.68);
    await bridge.play();
    property("pause", false);
    property("time-pos", 34.701);
    event({ event: "playback-restart" });
    expect(snapshot.status).toBe("playing");
    const requests = mocks.invoke.mock.calls.filter(([name, args]) =>
      name === "mpv_set_property" && args.name === "pause");
    expect(requests.map(([, args]) => args.value)).toEqual([true, false]);
  });

  it("keeps a new user pause while recovery is still loading", async () => {
    const { bridge, snapshot } = await loaded();
    bridge.pause();
    await bridge.play();
    await vi.advanceTimersByTimeAsync(RESUME_CHECK_MS);
    bridge.pause();
    property("pause", false);
    event({ event: "file-loaded" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(snapshot().status).toBe("paused");
    expect(reloadCalls()).toHaveLength(1);
    expect(mocks.invoke).toHaveBeenLastCalledWith("mpv_set_property", { name: "pause", value: true });
  });

  it("resumes from the existing cache without reloading when the clock advances", async () => {
    const { bridge } = await loaded();
    bridge.pause();
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    await bridge.play();
    property("pause", false);
    property("time-pos", 1801);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reloadCalls()).toHaveLength(0);
  });

  it("recovers a stalled mid-film resume without touching fullscreen or recreating mpv", async () => {
    const { bridge, snapshot } = await loaded();
    bridge.pause();
    await bridge.play();
    property("pause", false); // not proof of real playback
    await vi.advanceTimersByTimeAsync(RESUME_CHECK_MS);
    expect(reloadCalls()).toEqual([["mpv_command", { cmd: ["loadfile", "https://example.invalid/film.mkv", "replace", 0, "start=1800,pause=no,aid=auto,sid=no"] }]]);
    property("time-pos", 0);
    expect(snapshot().positionSec).toBe(1800);
    event({ event: "file-loaded" });
    property("time-pos", 1801);
    property("time-pos", 1802);
    await vi.advanceTimersByTimeAsync(0);
    expect(snapshot()).toMatchObject({ status: "playing", buffering: false });
    expect(mocks.invoke.mock.calls.some(([name, args]) => /fullscreen|mpv_start|mpv_stop/.test(name) || args?.name === "fullscreen")).toBe(false);
  });

  it("keeps an expired connection during pause from ending the film", async () => {
    const { bridge, snapshot } = await loaded();
    bridge.pause();
    event({ event: "end-file", reason: "error" });
    property("eof-reached", true);
    expect(snapshot()).toMatchObject({ status: "paused", positionSec: 1800, errorCode: null });
    await bridge.play();
    await vi.advanceTimersByTimeAsync(RESUME_CHECK_MS);
    expect(reloadCalls()).toHaveLength(1);
  });

  it("reports a bounded failure and leaves Play available", async () => {
    const { bridge, snapshot } = await loaded();
    bridge.pause();
    await bridge.play();
    await vi.advanceTimersByTimeAsync(RESUME_CHECK_MS + RESUME_RECOVERY_MS);
    expect(snapshot()).toMatchObject({ status: "paused", buffering: false, positionSec: 1800, errorCode: null });
    expect(mocks.feedback).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "error" }));
    event({ event: "file-loaded" }); // late loading completion must stay paused
    expect(snapshot().status).toBe("paused");
  });

  it("recovers immediately when the unpause command fails", async () => {
    const { bridge } = await loaded();
    bridge.pause();
    mocks.invoke.mockRejectedValueOnce(new Error("unpause failed"));
    await bridge.play();
    expect(reloadCalls()).toHaveLength(1);
  });

  it.each(["pause", "seek", "destroy"] as const)("cancels pending recovery on %s", async (action) => {
    const { bridge } = await loaded();
    bridge.pause();
    await bridge.play();
    if (action === "seek") bridge.seek(100);
    else bridge[action]();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reloadCalls()).toHaveLength(0);
  });

  it("does not reload the previous source after switching", async () => {
    const { bridge } = await loaded();
    bridge.pause();
    await bridge.play();
    await bridge.load({ url: "https://example.invalid/next.mkv" });
    mocks.invoke.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reloadCalls()).toHaveLength(0);
  });

  it("restores external subtitles and audio after reload", async () => {
    const { bridge } = await loaded();
    property("track-list", [
      { type: "audio", id: 2, selected: true },
      { type: "sub", id: 3, selected: true, external: true, "external-filename": "/tmp/test.srt", lang: "fr" },
    ]);
    bridge.pause();
    await bridge.play();
    await vi.advanceTimersByTimeAsync(RESUME_CHECK_MS);
    expect(reloadCalls()[0][1].cmd[4]).toContain("aid=2,sid=no");
    event({ event: "file-loaded" });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.invoke).toHaveBeenCalledWith("mpv_sub_add", { url: "/tmp/test.srt", lang: "fr", title: null, select: true });
  });

  it("does not apply VOD recovery to live TV", async () => {
    const { bridge } = await loaded(true);
    bridge.pause();
    await bridge.play();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reloadCalls()).toHaveLength(0);
  });

  it("does not block warm loadfile on slow external subtitles and drops stale downloads on switch", async () => {
    const { bridge } = await loaded();
    let resolveSub!: (path: string) => void;
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "sub_download") {
        return new Promise<string>((r) => { resolveSub = r; });
      }
      return undefined;
    });

    await bridge.load({
      url: "https://example.invalid/ep1.mkv",
      subtitles: [{ url: "https://subs.example.invalid/ep1.srt", lang: "fr" }],
    });
    expect(reloadCalls()).toHaveLength(1);
    expect(mocks.invoke).toHaveBeenCalledWith("sub_download", {
      url: "https://subs.example.invalid/ep1.srt",
    });

    // Switch episodes before the slow subtitle finishes; the late download must not attach to ep2.
    await bridge.load({ url: "https://example.invalid/ep2.mkv" });
    resolveSub("/tmp/ep1.srt");
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      "mpv_sub_add",
      expect.objectContaining({ url: "/tmp/ep1.srt" }),
    );
  });

  it("keeps loading external subtitles across pause and seek on the same load", async () => {
    const { bridge } = await loaded();
    let resolveSub!: (path: string) => void;
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "sub_download") {
        return new Promise<string>((r) => { resolveSub = r; });
      }
      return undefined;
    });

    await bridge.load({
      url: "https://example.invalid/ep1.mkv",
      subtitles: [{ url: "https://subs.example.invalid/ep1.srt", lang: "fr" }],
    });

    // Pause and seek while sub_download is in flight must not cancel subtitle attachment.
    bridge.pause();
    bridge.seek(120);
    resolveSub("/tmp/ep1.srt");
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.invoke).toHaveBeenCalledWith("mpv_sub_add", {
      url: "/tmp/ep1.srt",
      lang: "fr",
      title: null,
      select: false,
    });
  });

  it("drops in-flight external subtitles on destroy", async () => {
    let resolveSub!: (path: string) => void;
    const { bridge } = await loaded();
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "sub_download") {
        return new Promise<string>((r) => { resolveSub = r; });
      }
      return undefined;
    });

    await bridge.load({
      url: "https://example.invalid/ep1.mkv",
      subtitles: [{ url: "https://subs.example.invalid/ep1.srt", lang: "fr" }],
    });
    bridge.destroy();
    resolveSub("/tmp/ep1.srt");
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.invoke).not.toHaveBeenCalledWith(
      "mpv_sub_add",
      expect.objectContaining({ url: "/tmp/ep1.srt" }),
    );
  });

  it("clears geomKickHandler timeouts and unregisters late window listeners when destroyed", async () => {
    const listeners = new Map<string, EventListener>();
    vi.stubGlobal("window", {
      dispatchEvent: vi.fn((ev: Event) => { listeners.get(ev.type)?.(ev); }),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: vi.fn((name: string, fn: EventListener) => {
        listeners.set(name, fn);
      }),
      removeEventListener: vi.fn(),
    });

    const unlistenResize = vi.fn();
    let resolveOnResized!: (u: () => void) => void;
    mocks.onResized.mockImplementation(
      () => new Promise<() => void>((r) => { resolveOnResized = r; }),
    );
    mocks.onMoved.mockImplementation(async () => vi.fn());

    let rectCount = 0;
    const bridge = createMpvBridge({
      anime4k: false,
      hdrToSdr: true,
      embed: true,
      getEmbedRect: () => ({
        cssLeft: 0,
        cssTop: 0,
        cssWidth: 100 + rectCount++,
        cssHeight: 100,
        cssViewW: 100,
        cssViewH: 100,
      }),
    });

    const loadPromise = bridge.load({ url: "https://example.invalid/embed.mkv" });
    await vi.advanceTimersByTimeAsync(0);
    // Trigger geomKickHandler (schedules 60..1800ms timeouts) before onResized resolves.
    listeners.get("vayra:mpv-refresh-geom")?.(new Event("vayra:mpv-refresh-geom"));
    const geomBeforeDestroy = mocks.invoke.mock.calls.filter(([c]) => c === "mpv_set_geometry").length;
    bridge.destroy();
    resolveOnResized(unlistenResize);
    await loadPromise;
    await vi.advanceTimersByTimeAsync(2000);

    const geomAfterDestroy = mocks.invoke.mock.calls.filter(([c]) => c === "mpv_set_geometry").length;
    expect(geomAfterDestroy).toBe(geomBeforeDestroy);
    expect(unlistenResize).toHaveBeenCalledOnce();
    expect(mocks.onMoved).not.toHaveBeenCalled();
  });

  it("marks rendered true when playback clock advances without playback-restart", async () => {
    const bridge = createMpvBridge();
    let snapshot!: PlayerSnapshot;
    bridge.subscribe((value) => { snapshot = value; });

    await bridge.load({ url: "https://example.invalid/torrent.mkv" });
    expect(snapshot.rendered).toBe(false);

    event({ event: "file-loaded" });
    property("time-pos", 0.05);
    expect(snapshot.rendered).toBe(false);

    // Pause for cache must keep rendered false even if clock ticked slightly.
    property("paused-for-cache", true);
    property("time-pos", 0.4);
    expect(snapshot.rendered).toBe(false);

    // Once unbuffered and playing past 0.25s, rendered becomes true even without playback-restart.
    property("paused-for-cache", false);
    expect(snapshot.rendered).toBe(true);
  });

  it("waits for clock advancement past startAtSec before marking rendered without playback-restart", async () => {
    const bridge = createMpvBridge();
    let snapshot!: PlayerSnapshot;
    bridge.subscribe((value) => { snapshot = value; });

    await bridge.load({ url: "https://example.invalid/resume.mkv", startAtSec: 1800 });
    event({ event: "file-loaded" });
    property("time-pos", 1800);
    expect(snapshot.rendered).toBe(false);

    property("time-pos", 1800.4);
    expect(snapshot.rendered).toBe(true);
  });

  it("does not trigger resumeRecovery on initial buffering during load", async () => {
    const bridge = createMpvBridge();
    await bridge.load({ url: "https://example.invalid/torrent.mkv" });
    property("paused-for-cache", true);
    await bridge.play();
    mocks.invoke.mockClear();

    await vi.advanceTimersByTimeAsync(RESUME_CHECK_MS + 1000);
    expect(reloadCalls()).toHaveLength(0);
  });
});

describe("file-scoped P2P startup language", () => {
  const url = "http://127.0.0.1:8000/stream/abc/0";
  it("requests the preferred track with the initial seek and does not leak it into a later file", async () => {
    const bridge = createMpvBridge();
    await bridge.load({ url, startAtSec: 28.737, startupSubtitleLang: "en" });
    expect(mocks.invoke).toHaveBeenCalledWith("mpv_start", {
      args: expect.objectContaining({ startupSubtitleLang: "en", startAtSec: 28.737 }),
    });
    event({ event: "file-loaded" });
    await bridge.load({ url, startAtSec: 28.737, startupSubtitleLang: "fr" });
    expect(reloadCalls()[0][1].cmd[4]).toBe("start=28.737,slang=fr,sid=auto");
    await bridge.load({ url, startupSubtitleLang: "fr,aid=3" });
    expect(reloadCalls()[1][1].cmd[4]).toBe("start=0");
  });
});
