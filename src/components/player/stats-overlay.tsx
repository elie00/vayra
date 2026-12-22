import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { useT } from "@/lib/i18n";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type MpvStats = {
  videoBitrate: number | null;
  audioBitrate: number | null;
  frameDropDecoder: number | null;
  frameDropOutput: number | null;
  estimatedFps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hwdec: string | null;
  containerFps: number | null;
  cacheBufferingState: number | null;
};

const EMPTY_STATS: MpvStats = {
  videoBitrate: null,
  audioBitrate: null,
  frameDropDecoder: null,
  frameDropOutput: null,
  estimatedFps: null,
  videoCodec: null,
  audioCodec: null,
  hwdec: null,
  containerFps: null,
  cacheBufferingState: null,
};

async function getProp<T = unknown>(name: string): Promise<T | null> {
  if (!isTauri) return null;
  try {
    const v = await invoke<T>("mpv_get_property", { name });
    return v ?? null;
  } catch {
    return null;
  }
}

export function engineDisplayName(engine: "html5" | "mpv" | "exo"): string {
  if (engine === "mpv") return "libmpv";
  if (engine === "exo") return "ExoPlayer";
  return "HTML5";
}

type StartupMetric = {
  engine: string;
  cacheState: string;
  openMs: number | null;
  firstFrameMs: number;
  peakMemoryMb: number | null;
  recordedAtMs: number;
};

export function StatsOverlay({
  snap,
  engine,
}: {
  snap: PlayerSnapshot;
  engine: "html5" | "mpv" | "exo";
}) {
  const tr = useT();
  const [stats, setStats] = useState<MpvStats>(EMPTY_STATS);
  const [lastStartup, setLastStartup] = useState<StartupMetric | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    void invoke<StartupMetric[]>("playback_metrics_snapshot")
      .then((list) => {
        if (!cancelled && Array.isArray(list) && list.length > 0) {
          setLastStartup(list[list.length - 1]);
        }
      })
      .catch(() => {
        /* command unavailable in older native builds */
      });
    return () => {
      cancelled = true;
    };
  }, [engine]);

  useEffect(() => {
    if (engine !== "mpv") return;
    let cancelled = false;
    const tick = async () => {
      const [vb, ab, fdd, fdo, fps, vc, ac, hw, cfps, cb] = await Promise.all([
        getProp<number>("video-bitrate"),
        getProp<number>("audio-bitrate"),
        getProp<number>("frame-drop-count"),
        getProp<number>("vo-drop-frame-count"),
        getProp<number>("estimated-vf-fps"),
        getProp<string>("video-codec"),
        getProp<string>("audio-codec"),
        getProp<string>("hwdec-current"),
        getProp<number>("container-fps"),
        getProp<number>("cache-buffering-state"),
      ]);
      if (cancelled) return;
      setStats({
        videoBitrate: vb,
        audioBitrate: ab,
        frameDropDecoder: fdd,
        frameDropOutput: fdo,
        estimatedFps: fps,
        videoCodec: vc,
        audioCodec: ac,
        hwdec: hw,
        containerFps: cfps,
        cacheBufferingState: cb,
      });
    };
    void tick();
    const id = window.setInterval(() => void tick(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [engine]);

  const audioTrack = snap.audioTracks.find((t) => t.selected) ?? null;
  const subTrack = snap.subtitleTracks.find((t) => t.selected) ?? null;
  const fps = stats.estimatedFps ?? stats.containerFps;

  const rows: Array<[string, string]> = [];
  rows.push([tr("Engine"), engineDisplayName(engine)]);
  rows.push([
    tr("Resolution"),
    snap.videoWidth && snap.videoHeight ? `${snap.videoWidth}×${snap.videoHeight}` : "—",
  ]);
  if (fps != null) rows.push([tr("Frame rate"), `${fps.toFixed(2)} fps`]);
  if (stats.videoCodec) rows.push([tr("Video codec"), stats.videoCodec]);
  if (stats.audioCodec) rows.push([tr("Audio codec"), stats.audioCodec]);
  if (stats.hwdec) rows.push([tr("HW decode"), stats.hwdec]);
  if (snap.hdrGamma) rows.push(["HDR", snap.hdrGamma]);
  if (stats.videoBitrate != null) rows.push([tr("Video bitrate"), formatBitrate(stats.videoBitrate)]);
  if (stats.audioBitrate != null) rows.push([tr("Audio bitrate"), formatBitrate(stats.audioBitrate)]);
  if (stats.frameDropDecoder != null)
    rows.push([
      tr("Dropped (decode / vo)"),
      `${stats.frameDropDecoder} / ${stats.frameDropOutput ?? 0}`,
    ]);
  if (stats.cacheBufferingState != null)
    rows.push([tr("Cache buffering"), `${stats.cacheBufferingState.toFixed(0)}%`]);
  if (Number.isFinite(snap.bufferedSec) && snap.bufferedSec > 0)
    rows.push([tr("Buffer ahead"), `${snap.bufferedSec.toFixed(1)} s`]);
  if (lastStartup && engine === "mpv")
    rows.push([
      tr("Startup (1st frame)"),
      `${lastStartup.firstFrameMs} ms (${lastStartup.cacheState})`,
    ]);
  rows.push([tr("Audio track"), audioTrack ? audioTrack.title || audioTrack.lang || audioTrack.id : "—"]);
  rows.push([tr("Subtitle track"), subTrack ? subTrack.title || subTrack.lang || subTrack.id : tr("Off")]);
  rows.push([tr("Speed"), `${snap.rate.toFixed(2)}×`]);
  rows.push([tr("Volume"), `${Math.round(snap.volume * 100)}%${snap.muted ? tr(" · muted") : ""}`]);

  return (
    <div className="pointer-events-none absolute start-6 top-20 z-20 max-w-[320px] animate-fade-in rounded-2xl border border-white/12 bg-[#0e1a26]/90 p-4 font-mono text-[11.5px] leading-relaxed text-white shadow-[0_18px_50px_-15px_rgba(0,0,0,0.75)] backdrop-blur-xl">
      <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-white/55">
        {tr("Playback stats · press I to hide")}
      </p>
      <dl className="flex flex-col gap-0.5">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt className="text-white/65">{k}</dt>
            <dd className="truncate text-end text-white">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function formatBitrate(bps: number): string {
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  if (bps >= 1_000) return `${(bps / 1_000).toFixed(0)} kbps`;
  return `${bps.toFixed(0)} bps`;
}
