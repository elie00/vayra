import { Laptop, Play, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { activeProfileIsPrimary } from "@/lib/active-profile-id";
import { fmtTime } from "@/components/player/transport/transport-utils";
import { sendToMac, useLinkStatus, useMacPosition } from "@/lib/connect/link";
import { downloadSnapshot } from "@/lib/download/downloads-store";
import { playableDownload } from "@/lib/download/offline-playback";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import { openMacRemote } from "@/mobile/mac-remote";

/**
 * Proactive session handoff banner: when a paired desktop device is actively
 * playing a title, offers one-tap "Continue here" (pausing remote + resuming
 * locally at the exact second), "Control", or "Dismiss".
 */
export function SessionHandoffBanner() {
  const t = useT();
  const { mac, connected, state } = useLinkStatus();
  const position = useMacPosition(state);
  const { openPicker, openPlayer, openMeta } = useView();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  if (!activeProfileIsPrimary() || !connected || !mac || !state || !state.meta) return null;
  if (state.status !== "playing" && state.status !== "paused") return null;

  const sessionKey = `${mac.address}|${state.meta.id}|${state.episode?.season ?? 0}:${state.episode?.episode ?? 0}`;
  if (dismissedKey === sessionKey) return null;

  const epTag = state.episode ? `S${state.episode.season} E${state.episode.episode}` : null;
  const posSec = Number.isFinite(position) ? Math.max(0, position) : 0;

  const continueHere = () => {
    setDismissedKey(sessionKey);
    // Pause the remote Mac so both devices don't keep advancing the same session.
    void sendToMac({ type: "command", action: "pause" }).catch(() => {
      /* remote may already be paused or unreachable */
    });
    const ep = state.episode
      ? { season: state.episode.season, episode: state.episode.episode }
      : undefined;
    const handoffSec = posSec;
    const meta = {
      id: state.meta.id,
      type: state.meta.type,
      name: state.meta.name || state.title,
      poster: state.meta.poster,
    };
    void playableDownload(downloadSnapshot(), meta, ep)
      .then((localSrc) => {
        if (localSrc && openPlayer) {
          openPlayer({ ...localSrc, resume: true, handoffSec });
        } else if (openPicker) {
          openPicker(meta, ep, { autoPlay: true, resume: true, handoffSec });
        } else {
          openMeta(meta, ep ? { episodeHint: ep } : undefined);
        }
      })
      .catch(() => {
        if (openPicker) openPicker(meta, ep, { autoPlay: true, resume: true, handoffSec });
        else openMeta(meta, ep ? { episodeHint: ep } : undefined);
      });
  };

  return (
    <section
      role="status"
      aria-live="polite"
      data-session-handoff
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 rounded-2xl border border-accent/35 bg-elevated/90 p-3.5 shadow-[0_14px_34px_-16px_rgba(0,0,0,0.65)] backdrop-blur-xl"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/18 text-accent">
        <Laptop size={18} strokeWidth={2.1} aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-accent">
          {t("Playing on {device}", { device: mac.name })}
        </p>
        <p className="truncate text-[14px] font-semibold text-ink" dir="auto">{state.title || state.meta.name}</p>
        <p className="text-xs tabular-nums text-ink-muted">
          {[epTag, posSec > 0 ? fmtTime(posSec) : null].filter(Boolean).join(" · ")}
        </p>
      </div>
      <button
        type="button"
        onClick={() => setDismissedKey(sessionKey)}
        aria-label={t("Dismiss")}
        className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <X size={15} strokeWidth={2.2} />
      </button>
      <div className="col-span-full flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={continueHere}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink px-3.5 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <Play size={12} className="fill-current" strokeWidth={0} />
          {t("Continue here")}
        </button>
        <button
          type="button"
          onClick={openMacRemote}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-edge/70 bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <SlidersHorizontal size={13} strokeWidth={2.1} />
          {t("Control")}
        </button>
      </div>
    </section>
  );
}
