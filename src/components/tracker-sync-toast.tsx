import { Check, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type SyncToastEvent =
  | { kind: "syncing"; title: string; episode: number }
  | { kind: "ok"; title: string; episode: number }
  | { kind: "watching"; title: string }
  | { kind: "error"; message: string };

/** Shared bottom-pill sync status toast for tracker scrobble events. */
export function TrackerSyncToast({
  subscribe,
  labels,
}: {
  subscribe: (cb: (e: SyncToastEvent) => void) => () => void;
  labels: { syncing: string; watching: string; ok: string; error: string };
}) {
  const [event, setEvent] = useState<SyncToastEvent | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const off = subscribe((e) => {
      setEvent(e);
      window.clearTimeout(timerRef.current);
      if (e.kind !== "syncing") {
        timerRef.current = window.setTimeout(() => setEvent(null), 4200);
      }
    });
    return () => {
      off();
      window.clearTimeout(timerRef.current);
    };
  }, [subscribe]);

  if (!event) return null;
  const ok = event.kind === "ok";
  const watching = event.kind === "watching";
  const good = ok || watching;
  const syncing = event.kind === "syncing";

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[130] flex justify-center px-6">
      <div className="harbor-together-pill flex items-center gap-2.5 rounded-full border border-edge/70 bg-elevated/95 py-2 ps-2.5 pe-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.75)] backdrop-blur-2xl animate-popover-in">
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
            good
              ? "bg-accent/16 text-accent"
              : syncing
                ? "text-accent"
                : "bg-info/15 text-info"
          }`}
        >
          {syncing ? (
            <Loader2 size={13} className="animate-spin" />
          ) : good ? (
            <Check size={13} strokeWidth={2.6} />
          ) : (
            <span className="text-[12px] font-bold">!</span>
          )}
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">
            {syncing
              ? labels.syncing
              : watching
                ? labels.watching
                : ok
                  ? labels.ok
                  : labels.error}
          </span>
          <span className="max-w-[300px] truncate text-[12.5px] font-semibold text-ink">
            {event.kind === "error"
              ? event.message
              : event.kind === "watching"
                ? event.title
                : `${event.title} · Episode ${event.episode}`}
          </span>
        </div>
      </div>
    </div>
  );
}
