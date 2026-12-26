import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { createNowPlaying } from "./now-playing";
import { createResumeRecovery } from "./resume-recovery";
import { localResumeWithin, watchPlaybackWake } from "./wake-monitor";
import { emitAppFeedback } from "@/lib/app-feedback";
import { hasNativeDesktopUx } from "@/lib/platform";
import { t } from "@/lib/i18n";
import { parseInlineCueText } from "@/lib/subtitles/parser";
import { classifyPlayerError } from "./error-classify";
import {
  emptySnapshot,
  type PlayerBridge,
  type PlayerCapabilities,
  type PlayerSnapshot,
  type PlayerSource,
  type TrackInfo,
} from "./bridge";

export type MpvProbe = {
  available: boolean;
  binary: string | null;
  version: string | null;
  error: string | null;
};

export async function probeMpv(): Promise<MpvProbe> {
  try {
    return await invoke<MpvProbe>("mpv_probe");
  } catch (e) {
    return {
      available: false,
      binary: null,
      version: null,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export type MpvAudioDevice = { name: string; description: string };

export async function listMpvAudioDevices(): Promise<MpvAudioDevice[]> {
  try {
    return await invoke<MpvAudioDevice[]>("mpv_audio_devices");
  } catch {
    return [];
  }
}

type MpvEvent =
  | {
      event: "property-change";
      id?: number;
      name: string;
      data: unknown;
    }
  | { event: "end-file"; reason?: string }
  | { event: "playback-restart" }
  | { event: "file-loaded" }
  | { event: string; [k: string]: unknown };

export type MpvRect = {
  cssLeft: number;
  cssTop: number;
  cssWidth: number;
  cssHeight: number;
  cssViewW: number;
  cssViewH: number;
};

export type MpvOptions = {
  anime4k: boolean;
  hdrToSdr: boolean;
  embed?: boolean;
  anime4kShaders?: string[];
  d3d11Flip?: boolean;
  macEdr?: boolean;
  extraOptions?: string;
  getEmbedRect?: () => Promise<MpvRect | null> | MpvRect | null;
};

const AUDIO_PROFILE_AF: Record<string, string> = {
  bass: "lavfi=[bass=g=7:f=110:w=0.6]",
  voice: "lavfi=[equalizer=f=300:t=q:w=1:g=-3,equalizer=f=2800:t=q:w=1:g=5]",
  "bass-reduce": "lavfi=[bass=g=-8:f=110:w=0.6]",
  night: "lavfi=[acompressor=ratio=3:threshold=-20dB:attack=20:release=300:makeup=4dB]",
};

const DEFAULT_UA = "VLC/3.0.20 LibVLC/3.0.20";

async function applyHeaderProps(headers?: Record<string, string>): Promise<void> {
  let ua = DEFAULT_UA;
  const fields: string[] = [];
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() === "user-agent") ua = v;
    else fields.push(`${k}: ${v}`);
  }
  await invoke("mpv_set_property", { name: "user-agent", value: ua }).catch(() => {});
  await invoke("mpv_set_property", { name: "http-header-fields", value: fields.join(",") }).catch(() => {});
}

export function createMpvBridge(mpvOptions?: MpvOptions): PlayerBridge {
  let stopWakeMonitor: (() => void) | undefined;
  let localResumeUrl: string | null = null;
  let host: HTMLElement | null = null;
  let snap: PlayerSnapshot = { ...emptySnapshot };
  let profileAf = "";
  const applyAudioFilters = () => {
    const parts: string[] = [];
    if (snap.audioNormalize) parts.push("dynaudnorm=f=500:g=31:p=0.9:m=4");
    if (profileAf) parts.push(profileAf);
    if (parts.length > 0) parts.push("lavfi=[alimiter=limit=0.97]");
    invoke("mpv_command", { cmd: ["af", "set", parts.join(",")] }).catch(() => {});
  };
  const listeners = new Set<(s: PlayerSnapshot) => void>();
  // mpv draws natively, so the WebView's Media Session never reaches macOS.
  const nowPlaying = hasNativeDesktopUx() ? createNowPlaying() : null;
  let unlistenEvent: UnlistenFn | null = null;
  let unlistenLog: UnlistenFn | null = null;
  let pendingTracks: Record<string, unknown[]> = {};
  let geomTimer: number | null = null;
  const geomKickTimeouts = new Set<number>();
  let geomKickHandler: ((e?: Event) => void) | null = null;
  let geomForceHandler: (() => void) | null = null;
  let geomResizeObserver: ResizeObserver | null = null;
  let geomTauriUnlisten: Array<() => void> = [];
  let mpvStarted = false;
  let destroyed = false;
  let suppressEndFileUntil = 0;
  let svpFilterFailed = false;
  let currentSource: PlayerSource | null = null;
  let viewerPaused = false;
  let playbackGeneration = 0;
  let loadGeneration = 0;
  let resumeReloadPending = false;
  let restoreAfterResume: (() => Promise<void>) | null = null;
  let firstTimePosAfterLoad: number | null = null;
  let lastTimePosAfterLoad: number | null = null;
  let lastSubTextAss = "";
  let lastSubTextPlain = "";
  let lastErrorLog = "";
  const urlByExternalFilename = new Map<string, string>();

  const clearGeomKickTimeouts = () => {
    for (const id of geomKickTimeouts) {
      window.clearTimeout(id);
    }
    geomKickTimeouts.clear();
  };

  const maybeMarkRenderedFromProgress = () => {
    if (snap.rendered) return;
    if (snap.status !== "playing" || snap.buffering || viewerPaused || resumeRecovery.isActive()) {
      return;
    }
    if (lastTimePosAfterLoad == null || !Number.isFinite(lastTimePosAfterLoad)) return;
    const hasStartOffset =
      typeof currentSource?.startAtSec === "number" && currentSource.startAtSec > 0;
    const advancedFromFirst =
      firstTimePosAfterLoad != null && lastTimePosAfterLoad > firstTimePosAfterLoad + 0.25;
    const advancedFromZero = !hasStartOffset && lastTimePosAfterLoad > 0.25;
    if (advancedFromFirst || advancedFromZero) {
      snap.rendered = true;
    }
  };

  const handleSvpFilterFailure = () => {
    if (svpFilterFailed) return;
    if (!(mpvOptions?.extraOptions ?? "").includes("vapoursynth")) return;
    svpFilterFailed = true;
    invoke("mpv_set_property", { name: "vf", value: "" }).catch(() => {});
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("vayra:svp-failed"));
    }
  };

  const emit = () => {
    const next: PlayerSnapshot = { ...snap };
    listeners.forEach((l) => l(next));
    nowPlaying?.update(next);
  };

  const resumeRecovery = createResumeRecovery({
    async reload(position, isCurrent) {
      const source = currentSource;
      if (!source || !mpvStarted) throw new Error("No loaded source");
      const ownGeneration = playbackGeneration;
      const samePlayback = () => ownGeneration === playbackGeneration && !viewerPaused;
      const audio = snap.audioTracks.find((track) => track.selected);
      const subtitle = snap.subtitleTracks.find((track) => track.selected);
      const external = snap.subtitleTracks.filter((track) => track.external && track.externalFilename);
      const saved = { rate: snap.rate, subDelay: snap.subDelaySec, audioDelay: snap.audioDelaySec };
      // Headers are already attached to this mpv instance. Do not recreate the
      // native window or discard the local torrent/cache session.
      restoreAfterResume = async () => {
        for (const track of external) {
          if (!samePlayback()) return;
          await invoke("mpv_sub_add", {
            url: track.externalFilename,
            lang: track.lang ?? null,
            title: track.title ?? null,
            select: track.id === subtitle?.id,
          });
        }
        for (const [name, value] of [
          ["speed", saved.rate], ["sub-delay", saved.subDelay], ["audio-delay", saved.audioDelay],
        ] as const) {
          if (!samePlayback()) return;
          await invoke("mpv_set_property", { name, value });
        }
      };
      const localUrl = localResumeUrl ?? await localResumeWithin(source.resolveLocalResume);
      localResumeUrl = null;
      if (!isCurrent() || !samePlayback()) return;
      if (localUrl) {
        await applyHeaderProps();
        if (!isCurrent() || !samePlayback()) return;
      }
      resumeReloadPending = true;
      const opts = `start=${position},pause=no,aid=${audio?.id ?? "auto"},sid=${subtitle && !subtitle.external ? subtitle.id : "no"}`;
      await invoke("mpv_command", { cmd: ["loadfile", localUrl ?? source.url, "replace", 0, opts] });
      if (localUrl && isCurrent() && samePlayback()) currentSource = { ...source, url: localUrl, headers: undefined, resolveLocalResume: undefined };
    },
    onState(state) {
      snap.resumeRecovery = state === "reloading" ? "reconnecting" : state === "failed" ? "failed" : null;
      snap.buffering = state === "reloading";
      snap.errorCode = null;
      snap.errorMessage = null;
      if (state === "failed") {
        playbackGeneration++;
        restoreAfterResume = null;
        viewerPaused = true;
        snap.status = "paused";
        // Keep the position and the player open; never silently choose another
        // source or mark the film watched because reconnection failed.
        void invoke("mpv_set_property", { name: "pause", value: true }).catch(() => {
          console.warn("[mpv] could not pause after resume failure");
        });
        emitAppFeedback({ kind: "error", text: t("Playback could not resume. Press Play to retry or choose another source."), durationMs: 10_000 });
      } else if (state === "reloading") {
        emitAppFeedback({ kind: "info", text: t("Reconnecting at your paused position…") });
      } else if (!viewerPaused) {
        snap.status = "playing";
      }
      emit();
    },
  });

  const handleEvent = (raw: MpvEvent) => {
    if (raw.event === "log") {
      const prefix = String((raw as { prefix?: unknown }).prefix ?? "");
      const level = String((raw as { level?: unknown }).level ?? "");
      const text = String((raw as { text?: unknown }).text ?? "");
      if (
        text.includes("Creating filter 'vapoursynth' failed") ||
        (prefix.includes("vapoursynth") && (level === "fatal" || level === "error"))
      ) {
        handleSvpFilterFailure();
      } else if ((level === "fatal" || level === "error") && text.trim()) {
        lastErrorLog = prefix ? `[${prefix}] ${text.trim()}` : text.trim();
      }
      return;
    }
    if (raw.event === "property-change") {
      const name = raw.name;
      const data = raw.data;
      if (name === "time-pos" && typeof data === "number") {
        // A reload can report zero before seeking. Keep the user's bookmark.
        if (!resumeRecovery.isActive() || data >= snap.positionSec) snap.positionSec = data;
        if (Number.isFinite(data)) {
          if (firstTimePosAfterLoad == null) firstTimePosAfterLoad = data;
          lastTimePosAfterLoad = data;
          maybeMarkRenderedFromProgress();
        }
        resumeRecovery.observe(data);
      }
      if (name === "duration" && typeof data === "number") snap.durationSec = data;
      if (name === "pause" && typeof data === "boolean") {
        // Also honor playback changes made by native media controls. Only hold
        // a user pause over the transient unpause of an in-flight loadfile.
        viewerPaused = data || (viewerPaused && resumeReloadPending);
        snap.status = viewerPaused ? "paused" : "playing";
        maybeMarkRenderedFromProgress();
      }
      // mpv pauses itself when the buffer runs dry (`cache-pause`). Left unsaid,
      // that reads as a pause the viewer asked for: the play button then sends a
      // pause, and the one thing it was pressed to do is the one thing it does not.
      if (name === "paused-for-cache" && typeof data === "boolean") {
        snap.buffering = data;
        maybeMarkRenderedFromProgress();
      }
      if (name === "eof-reached" && data === true && !viewerPaused) {
        const reallyFinished = snap.durationSec > 0 && snap.positionSec >= snap.durationSec - 1;
        if (!resumeRecovery.isActive() || reallyFinished) {
          resumeRecovery.cancel();
          snap.status = "ended";
        }
      }
      if (name === "volume" && typeof data === "number") snap.volume = data / 100;
      if (name === "mute" && typeof data === "boolean") snap.muted = data;
      if (name === "track-list" && Array.isArray(data)) {
        const list = data as Array<Record<string, unknown>>;
        pendingTracks["track-list"] = list;
        const audio: TrackInfo[] = [];
        const subs: TrackInfo[] = [];
        for (const t of list) {
          const type = String(t.type ?? "");
          const id = String(t.id ?? "");
          const lang = (t.lang ?? t.language) as string | undefined;
          const title = t.title as string | undefined;
          const codecDesc = (t["codec-desc"] as string | undefined) || (t.codec as string | undefined);
          const channels = t["demux-channels"] as string | undefined;
          const channelCount = typeof t["demux-channel-count"] === "number"
            ? (t["demux-channel-count"] as number)
            : undefined;
          const external = t.external === true;
          const externalFilename = t["external-filename"] as string | undefined;
          const forced = t.forced === true;
          const isDefault = t.default === true;
          const hearingImpaired = t["hearing-impaired"] === true;
          const selected = t.selected === true;
          const codec = codecDesc ? codecDesc.toUpperCase() : undefined;
          const baseLabel = title || lang || `${type} ${id}`;
          const tags: string[] = [];
          if (codec) tags.push(codec);
          if (type === "audio" && channels) tags.push(channels);
          if (forced) tags.push("Forced");
          if (hearingImpaired) tags.push("SDH");
          if (external) tags.push("External");
          const label = tags.length > 0 ? `${baseLabel} · ${tags.join(" · ")}` : baseLabel;
          const info: TrackInfo = {
            id,
            label,
            lang,
            kind: type === "audio" ? "audio" : "subtitle",
            selected,
            codec,
            channels,
            channelCount,
            title,
            external,
            externalFilename,
            forced,
            default: isDefault,
            hearingImpaired,
            url: external && externalFilename ? (urlByExternalFilename.get(externalFilename) ?? undefined) : undefined,
          };
          if (type === "audio") audio.push(info);
          else if (type === "sub") subs.push(info);
        }
        snap.audioTracks = audio;
        snap.subtitleTracks = subs;
      }
      if (name === "sub-delay" && typeof data === "number") snap.subDelaySec = data;
      if (name === "audio-delay" && typeof data === "number") snap.audioDelaySec = data;
      if (name === "sub-text/ass") {
        const hadAss = lastSubTextAss !== "";
        lastSubTextAss = typeof data === "string" ? data : "";
        if (lastSubTextAss) {
          const parsed = parseInlineCueText(lastSubTextAss, { isAss: true });
          snap.subText = parsed.text;
          snap.subPosition = parsed.position;
          snap.subRuns = parsed.runs;
        } else if (hadAss || !lastSubTextPlain) {
          snap.subText = "";
          snap.subPosition = undefined;
          snap.subRuns = undefined;
        }
      }
      if (name === "sub-text") {
        lastSubTextPlain = typeof data === "string" ? data : "";
        if (!lastSubTextPlain) {
          lastSubTextAss = "";
          snap.subText = "";
          snap.subPosition = undefined;
          snap.subRuns = undefined;
        } else if (!lastSubTextAss) {
          const parsed = parseInlineCueText(lastSubTextPlain);
          snap.subText = parsed.text;
          snap.subPosition = parsed.position;
          snap.subRuns = parsed.runs;
        }
      }
      if (name === "sub-start" && typeof data === "number") snap.subStartSec = data;
      if (name === "dwidth" && typeof data === "number") snap.videoWidth = data;
      if (name === "dheight" && typeof data === "number") snap.videoHeight = data;
      if (name === "video-params/gamma" && typeof data === "string" && data) snap.hdrGamma = data;
      if (name === "demuxer-cache-duration" && typeof data === "number") snap.bufferedSec = data;
      if (name === "af") {
        const repr = typeof data === "string" ? data : JSON.stringify(data ?? "");
        snap.audioNormalize = repr.includes("dynaudnorm");
      }
      if (name === "chapter-list" && Array.isArray(data)) {
        const list = data as Array<Record<string, unknown>>;
        snap.chapters = list
          .map((c) => ({
            title: typeof c.title === "string" ? c.title : "",
            startSec: typeof c.time === "number" ? c.time : 0,
          }))
          .filter((c) => Number.isFinite(c.startSec) && c.startSec >= 0)
          .sort((a, b) => a.startSec - b.startSec);
      }
      emit();
    } else if (raw.event === "end-file") {
      const reason = (raw as { reason?: string }).reason?.toLowerCase();
      if (reason === "stop" || reason === "quit" || reason === "redirect") return;
      // An expired connection during the user's pause must not advance the
      // episode or close the view. The next explicit Play owns recovery.
      if (viewerPaused || resumeRecovery.isActive()) return;
      if (Date.now() < suppressEndFileUntil) return;
      if (reason && reason !== "eof") {
        snap.status = "error";
        snap.errorCode = classifyPlayerError(lastErrorLog || reason, "decode");
        snap.errorMessage = lastErrorLog
          ? `mpv ended playback (${reason}): ${lastErrorLog}`
          : `mpv ended playback: ${reason}`;
      } else {
        snap.status = "ended";
      }
      emit();
    } else if (raw.event === "file-loaded") {
      // Only a recovery reload explicitly sets pause=no. A normal open already
      // honors the prompt pause. Repeating it here can race the viewer's Play
      // when Tauri delivers the two property writes out of order.
      const reapplyPause = viewerPaused && resumeReloadPending;
      resumeReloadPending = false;
      lastErrorLog = "";
      snap.status = viewerPaused ? "paused" : "playing";
      snap.errorCode = null;
      snap.errorMessage = null;
      maybeMarkRenderedFromProgress();
      const restore = restoreAfterResume;
      restoreAfterResume = null;
      if (reapplyPause) {
        void invoke("mpv_set_property", { name: "pause", value: true }).catch(() => {
          console.warn("[mpv] could not preserve pause after loading");
        });
      } else if (!viewerPaused && restore) {
        void restore().catch(() => {
          emitAppFeedback({ kind: "error", text: t("Could not restore the selected playback tracks.") });
        });
      }
      emit();
    } else if (raw.event === "playback-restart") {
      // Fires once mpv has decoded and displayed the first frame (also after
      // seeks). This is the real "pixels on screen" signal — distinct from the
      // early file-loaded status flip above.
      if (!snap.rendered) {
        snap.rendered = true;
        emit();
      }
    }
  };

  return {
    attach(h) {
      host = h;
      const embed = mpvOptions?.embed === true;
      const placeholder = document.createElement("div");
      placeholder.style.width = "100%";
      placeholder.style.height = "100%";
      if (embed) {
        placeholder.style.background = "transparent";
      } else {
        placeholder.style.background = "black";
        placeholder.style.display = "flex";
        placeholder.style.alignItems = "center";
        placeholder.style.justifyContent = "center";
        placeholder.style.color = "rgba(255,255,255,0.45)";
        placeholder.style.fontFamily = "Inter, system-ui, sans-serif";
        placeholder.style.fontSize = "13px";
        placeholder.textContent = "mpv plays in its own window. Controls remain here.";
      }
      h.appendChild(placeholder);
    },
    detach() {
      if (host) {
        while (host.firstChild) host.removeChild(host.firstChild);
      }
      host = null;
    },
    async load(src: PlayerSource) {
      if (destroyed) return;
      localResumeUrl = null;
      stopWakeMonitor ??= watchPlaybackWake(() => {
        if (!viewerPaused && currentSource && !currentSource.isLive && mpvStarted && (snap.status === "playing" || snap.buffering)) {
          resumeRecovery.start(snap.positionSec);
        }
      });
      snap.resumeRecovery = null;
      playbackGeneration++;
      loadGeneration++;
      const ownLoadGeneration = loadGeneration;
      resumeReloadPending = false;
      resumeRecovery.cancel();
      restoreAfterResume = null;
      viewerPaused = false;
      firstTimePosAfterLoad = null;
      lastTimePosAfterLoad = null;
      currentSource = { ...src, headers: src.headers ? { ...src.headers } : undefined };
      svpFilterFailed = false;
      lastErrorLog = "";
      snap.status = "loading";
      snap.errorCode = null;
      snap.errorMessage = null;
      snap.audioTracks = [];
      snap.subtitleTracks = [];
      lastSubTextAss = "";
      lastSubTextPlain = "";
      snap.subText = "";
      snap.subPosition = undefined;
      snap.subRuns = undefined;
      snap.subStartSec = 0;
      snap.positionSec = 0;
      snap.durationSec = 0;
      snap.bufferedSec = 0;
      snap.hdrGamma = "";
      snap.rendered = false;
      pendingTracks = {};
      urlByExternalFilename.clear();
      emit();
      if (!unlistenEvent) {
        const unlisten = await listen<MpvEvent>("mpv://event", (ev) => handleEvent(ev.payload));
        if (destroyed) {
          unlisten();
          return;
        }
        unlistenEvent = unlisten;
      }
      if (!unlistenLog) {
        const unlisten = await listen<string>("mpv://log", () => {});
        if (destroyed) {
          unlisten();
          return;
        }
        unlistenLog = unlisten;
      }
      if (destroyed || ownLoadGeneration !== loadGeneration) return;
      try {
        const opts = mpvOptions ?? { anime4k: false, hdrToSdr: true };
        const lang = src.startupSubtitleLang;
        const startupSubtitleLang = lang && /^[a-z]{2}$/.test(lang) &&
          !/^\s*(?:--)?(?:slang|sid)[=\s]/m.test(opts.extraOptions ?? "") ? lang : undefined;
        if (mpvStarted) {
          try {
            suppressEndFileUntil = Date.now() + 1500;
            await invoke("mpv_command", { cmd: ["stop"] });
            if (destroyed || ownLoadGeneration !== loadGeneration) return;
            await applyHeaderProps(src.headers);
            if (destroyed || ownLoadGeneration !== loadGeneration) return;
            const startAt =
              typeof src.startAtSec === "number" && src.startAtSec > 0 ? src.startAtSec : 0;
            const hint = startupSubtitleLang ? `,slang=${startupSubtitleLang},sid=auto` : "";
            const cmd: Array<string | number> = ["loadfile", src.url, "replace", 0, `start=${startAt}${hint}`];
            await invoke("mpv_command", { cmd });
            if (destroyed || ownLoadGeneration !== loadGeneration) return;
            window.dispatchEvent(new Event("vayra:mpv-refresh-geom"));
            const subs = src.subtitles ?? [];
            if (subs.length > 0) {
              void Promise.allSettled(
                subs.map(async (s) => {
                  let url = s.url;
                  if (/^https?:/i.test(url)) {
                    try {
                      url = await invoke<string>("sub_download", { url: s.url });
                    } catch {
                      /* fall back to remote URL */
                    }
                  }
                  if (destroyed || ownLoadGeneration !== loadGeneration || !mpvStarted) return;
                  await invoke("mpv_sub_add", {
                    url,
                    lang: s.lang ?? null,
                    title: null,
                    select: false,
                  });
                }),
              );
            }
            return;
          } catch (err) {
            console.warn("[mpv] loadfile reload failed, falling back to recreate", err);
            mpvStarted = false;
          }
        }
        await invoke("mpv_start", {
          args: {
            url: src.url,
            startAtSec: src.startAtSec ?? null,
            startupSubtitleLang,
            subtitles: (src.subtitles ?? []).map((s) => ({ url: s.url, lang: s.lang ?? null })),
            anime4k: opts.anime4k,
            hdrToSdr: opts.hdrToSdr,
            embed: opts.embed === true,
            anime4kShaders: opts.anime4kShaders ?? [],
            d3d11Flip: opts.d3d11Flip === true,
            macEdr: opts.macEdr === true,
            isLive: src.isLive === true,
            headers: src.headers ?? null,
            extraOptions: opts.extraOptions || undefined,
          },
        });
        if (destroyed || ownLoadGeneration !== loadGeneration) {
          if (destroyed) {
            invoke("mpv_stop").catch(() => {});
          }
          return;
        }
        mpvStarted = true;
        if (opts.embed) {
          await invoke("mpv_set_property", { name: "sub-visibility", value: false }).catch(() => {});
          if (destroyed || ownLoadGeneration !== loadGeneration) return;
        }
        if (opts.embed && opts.getEmbedRect && geomTimer == null) {
          let lastRect: MpvRect | null = null;
          const tick = async () => {
            if (destroyed || !mpvStarted) return;
            try {
              const r = await opts.getEmbedRect!();
              if (!r || destroyed || !mpvStarted) return;
              if (
                lastRect &&
                lastRect.cssLeft === r.cssLeft &&
                lastRect.cssTop === r.cssTop &&
                lastRect.cssWidth === r.cssWidth &&
                lastRect.cssHeight === r.cssHeight &&
                lastRect.cssViewW === r.cssViewW &&
                lastRect.cssViewH === r.cssViewH
              ) {
                return;
              }
              lastRect = r;
              await invoke("mpv_set_geometry", { geom: r });
            } catch {}
          };
          tick();
          geomTimer = window.setInterval(() => {
            void tick();
          }, 250);
          geomKickHandler = () => {
            if (destroyed || !mpvStarted) return;
            clearGeomKickTimeouts();
            void tick();
            for (const delay of [60, 200, 500, 1000, 1800]) {
              const id = window.setTimeout(() => {
                geomKickTimeouts.delete(id);
                if (destroyed || !mpvStarted) return;
                void tick();
              }, delay);
              geomKickTimeouts.add(id);
            }
          };
          geomForceHandler = () => {
            lastRect = null;
            geomKickHandler?.();
          };
          window.addEventListener("resize", geomKickHandler);
          window.addEventListener("vayra:mpv-refresh-geom", geomKickHandler);
          window.addEventListener("vayra:mpv-force-geom", geomForceHandler);
          if (host && typeof ResizeObserver !== "undefined") {
            try {
              geomResizeObserver = new ResizeObserver(() => void tick());
              geomResizeObserver.observe(host);
            } catch {
              /* noop */
            }
          }
          try {
            const { getCurrentWindow } = await import("@tauri-apps/api/window");
            if (destroyed) return;
            const win = getCurrentWindow();
            const unResized = await win.onResized(() => geomKickHandler?.());
            if (destroyed) {
              try { unResized(); } catch { /* noop */ }
              return;
            }
            const unMoved = await win.onMoved(() => geomKickHandler?.());
            if (destroyed) {
              try { unResized(); } catch { /* noop */ }
              try { unMoved(); } catch { /* noop */ }
              return;
            }
            geomTauriUnlisten.push(unResized, unMoved);
          } catch {
            /* noop */
          }
        }
      } catch (e) {
        if (destroyed) return;
        snap.status = "error";
        snap.errorCode = "source";
        snap.errorMessage = e instanceof Error ? e.message : String(e);
        emit();
      }
    },
    async play() {
      const resuming =
        viewerPaused ||
        snap.status === "paused" ||
        snap.status === "error" ||
        snap.status === "ended" ||
        (snap.buffering && snap.status !== "loading");
      viewerPaused = false;
      const ownGeneration = playbackGeneration;
      if (resuming && currentSource?.resolveLocalResume && !currentSource.isLive) {
        const local = await localResumeWithin(currentSource.resolveLocalResume);
        if (viewerPaused || ownGeneration !== playbackGeneration) return;
        if (local && local !== currentSource.url) {
          localResumeUrl = local;
          resumeRecovery.start(snap.positionSec);
          resumeRecovery.recover();
          return;
        }
      }
      if (resuming && currentSource && !currentSource.isLive) resumeRecovery.start(snap.positionSec);
      try {
        await invoke("mpv_set_property", { name: "pause", value: false });
      } catch (error) {
        if (resumeRecovery.isActive()) resumeRecovery.recover();
        else {
          emitAppFeedback({ kind: "error", text: t("Playback could not resume. Press Play to retry or choose another source.") });
          throw error;
        }
      }
    },
    pause() {
      localResumeUrl = null;
      snap.resumeRecovery = null;
      playbackGeneration++;
      viewerPaused = true;
      resumeRecovery.cancel();
      restoreAfterResume = null;
      snap.status = "paused";
      snap.buffering = false;
      emit();
      invoke("mpv_set_property", { name: "pause", value: true }).catch(() => {});
    },
    seek(sec) {
      snap.resumeRecovery = null;
      playbackGeneration++;
      resumeRecovery.cancel();
      restoreAfterResume = null;
      if (!snap.rendered) {
        firstTimePosAfterLoad = null;
        lastTimePosAfterLoad = null;
      }
      lastSubTextAss = "";
      lastSubTextPlain = "";
      snap.subText = "";
      snap.subPosition = undefined;
      snap.subRuns = undefined;
      snap.subStartSec = 0;
      emit();
      invoke("mpv_command", { cmd: ["seek", sec, "absolute", "exact"] }).catch(() => {});
    },
    frameStep(dir) {
      invoke("mpv_command", { cmd: [dir > 0 ? "frame-step" : "frame-back-step"] }).catch(() => {});
    },
    setVolume(v) {
      invoke("mpv_set_property", { name: "volume", value: Math.round(v * 100) }).catch(() => {});
    },
    setMuted(m) {
      invoke("mpv_set_property", { name: "mute", value: m }).catch(() => {});
    },
    setRate(r) {
      snap.rate = r;
      emit();
      invoke("mpv_set_property", { name: "speed", value: r }).catch(() => {});
    },
    setAudioTrack(id) {
      invoke("mpv_set_property", { name: "aid", value: Number(id) || id }).catch(() => {});
    },
    setSubtitleTrack(id) {
      lastSubTextAss = "";
      lastSubTextPlain = "";
      if (id == null) {
        invoke("mpv_set_property", { name: "sid", value: "no" }).catch(() => {});
        snap.subText = "";
        snap.subPosition = undefined;
        snap.subRuns = undefined;
        snap.subStartSec = 0;
        emit();
      } else {
        invoke("mpv_set_property", { name: "sid", value: Number(id) || id }).catch(() => {});
        snap.subText = "";
        snap.subPosition = undefined;
        snap.subRuns = undefined;
        snap.subStartSec = 0;
        emit();
      }
    },
    setSubVisible(on) {
      invoke("mpv_set_property", { name: "sub-visibility", value: on }).catch(() => {});
    },
    setSubDelay(sec) {
      invoke("mpv_set_property", { name: "sub-delay", value: sec }).catch(() => {});
    },
    setAudioDelay(sec) {
      invoke("mpv_set_property", { name: "audio-delay", value: sec }).catch(() => {});
    },
    setPanscan(value) {
      const v = Math.max(0, Math.min(1, value));
      invoke("mpv_set_property", { name: "panscan", value: v }).catch(() => {});
    },
    setVideoZoom(log2) {
      invoke("mpv_set_property", { name: "video-zoom", value: log2 }).catch(() => {});
    },
    setAspectOverride(ratio) {
      invoke("mpv_set_property", { name: "video-aspect-override", value: ratio }).catch(() => {});
    },
    setStretch(on) {
      invoke("mpv_set_property", { name: "keepaspect", value: !on }).catch(() => {});
    },
    setVideoEq(name, value) {
      invoke("mpv_set_property", { name, value }).catch(() => {});
    },
    setAnime4kShaders(shaders) {
      const sep = typeof navigator !== "undefined" && navigator.userAgent.toLowerCase().includes("windows") ? ";" : ":";
      invoke("mpv_set_property", { name: "glsl-shaders", value: shaders.filter(Boolean).join(sep) }).catch(() => {});
    },
    async addSubtitle(url, lang, title, select): Promise<boolean> {
      const gen = loadGeneration;
      let mpvUrl = url;
      if (/^https?:/i.test(url)) {
        try {
          mpvUrl = await invoke<string>("sub_download", { url });
        } catch (e) {
          console.warn("[mpv] sub_download failed, falling back to URL", e);
        }
      }
      if (destroyed || gen !== loadGeneration) return false;
      urlByExternalFilename.set(mpvUrl, url);
      try {
        await invoke("mpv_sub_add", {
          url: mpvUrl,
          lang: lang ?? null,
          title: title ?? null,
          select: select ?? true,
        });
        return true;
      } catch (e) {
        console.warn("[mpv] sub-add failed", e);
        return false;
      }
    },
    getSelectedTrackCues() {
      return null;
    },
    getSelectedTrackUrl() {
      const sel = snap.subtitleTracks.find((t) => t.selected);
      if (!sel || !sel.external) return null;
      return sel.url ?? sel.externalFilename ?? null;
    },
    setAudioNormalize(on) {
      snap.audioNormalize = on;
      applyAudioFilters();
      emit();
    },
    setAudioProfile(profile) {
      profileAf = AUDIO_PROFILE_AF[profile] ?? "";
      applyAudioFilters();
    },
    setAudioDevice(name) {
      invoke("mpv_set_property", {
        name: "audio-device",
        value: name && name !== "auto" ? name : "auto",
      }).catch(() => {});
    },
    setMediaInfo(info) {
      invoke("mpv_set_property", { name: "force-media-title", value: info.title }).catch(() => {});
      nowPlaying?.setTitle(info.title);
    },
    async screenshot(path) {
      try {
        const out = await invoke<string>("mpv_save_screenshot", { path });
        return { ok: true, path: out };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    setAbLoop(a, b) {
      invoke("mpv_set_property", { name: "ab-loop-a", value: a == null ? "no" : a }).catch(() => {});
      invoke("mpv_set_property", { name: "ab-loop-b", value: b == null ? "no" : b }).catch(() => {});
    },
    async requestPiP() {},
    async exitPiP() {},
    async requestFullscreen() {
      await invoke("mpv_set_property", { name: "fullscreen", value: true }).catch(() => {});
    },
    async exitFullscreen() {
      await invoke("mpv_set_property", { name: "fullscreen", value: false }).catch(() => {});
    },
    capabilities(): PlayerCapabilities {
      return {
        engine: "mpv",
        pictureInPicture: true,
        airplay: false,
        chromecast: true,
        hardwareDecode: true,
      };
    },
    subscribe(l) {
      listeners.add(l);
      l(snap);
      return () => {
        listeners.delete(l);
      };
    },
    destroy() {
      destroyed = true;
      nowPlaying?.clear();
      stopWakeMonitor?.();
      stopWakeMonitor = undefined;
      playbackGeneration++;
      loadGeneration++;
      resumeReloadPending = false;
      resumeRecovery.cancel();
      restoreAfterResume = null;
      currentSource = null;
      firstTimePosAfterLoad = null;
      lastTimePosAfterLoad = null;
      clearGeomKickTimeouts();
      if (geomTimer != null) {
        window.clearInterval(geomTimer);
        geomTimer = null;
      }
      if (geomKickHandler) {
        window.removeEventListener("resize", geomKickHandler);
        window.removeEventListener("vayra:mpv-refresh-geom", geomKickHandler);
        geomKickHandler = null;
      }
      if (geomForceHandler) {
        window.removeEventListener("vayra:mpv-force-geom", geomForceHandler);
        geomForceHandler = null;
      }
      if (geomResizeObserver) {
        try {
          geomResizeObserver.disconnect();
        } catch {
          /* noop */
        }
        geomResizeObserver = null;
      }
      for (const u of geomTauriUnlisten) {
        try {
          u();
        } catch {
          /* noop */
        }
      }
      geomTauriUnlisten = [];
      mpvStarted = false;
      invoke("mpv_stop").catch(() => {});
      if (unlistenEvent) {
        unlistenEvent();
        unlistenEvent = null;
      }
      if (unlistenLog) {
        unlistenLog();
        unlistenLog = null;
      }
      if (host) {
        while (host.firstChild) host.removeChild(host.firstChild);
      }
      host = null;
      listeners.clear();
    },
  };
}
