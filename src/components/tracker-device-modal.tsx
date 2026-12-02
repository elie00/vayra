import { Check, Copy, ExternalLink, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "@/lib/clipboard";
import { useT } from "@/lib/i18n";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { openUrl } from "@/lib/window";

function TrackerModalFrame({
  titleId,
  eyebrow,
  heading,
  onCancel,
  trapFocus = true,
  children,
}: {
  titleId?: string;
  eyebrow: string;
  heading: string;
  onCancel: () => void;
  trapFocus?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, trapFocus);

  return (
    <div className="pointer-events-auto fixed inset-0 z-[120] flex items-center justify-center bg-black/72 backdrop-blur-md animate-in fade-in duration-200">
      <button
        type="button"
        aria-label={t("Close")}
        tabIndex={-1}
        onClick={onCancel}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-label={titleId ? undefined : heading}
        className="relative z-10 flex w-full max-w-[460px] flex-col gap-7 rounded-[24px] border border-edge-soft bg-elevated/95 px-9 py-9 shadow-[0_30px_80px_-25px_rgba(0,0,0,0.85)] animate-in zoom-in-95 fade-in duration-200"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-[11px] font-bold uppercase tracking-[0.32em] text-ink-subtle">
              {eyebrow}
            </span>
            <h2 id={titleId} className="text-[20px] font-medium tracking-tight text-ink">
              {heading}
            </h2>
          </div>
          <button
            onClick={onCancel}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-canvas/40 text-ink-subtle transition-colors hover:bg-canvas/60 hover:text-ink"
            aria-label={t("Cancel")}
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function SuccessBox({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-emerald-400/10 px-4 py-3 ring-1 ring-emerald-400/30">
      <Check size={16} strokeWidth={2.4} className="text-emerald-300" />
      <span className="text-[14px] text-ink">{text}</span>
    </div>
  );
}

function ErrorBox({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-red-400/25 bg-red-400/8 p-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-[14px] font-medium text-ink">{title}</span>
        <span className="text-[12.5px] text-ink-muted">{message}</span>
      </div>
      <button
        onClick={onRetry}
        className="self-start rounded-lg bg-ink px-3.5 py-1.5 text-[12.5px] font-semibold text-canvas transition-transform hover:scale-[1.02] active:scale-[0.97]"
      >
        {t("Try again")}
      </button>
    </div>
  );
}

export function TrackerDeviceModalShell({
  titleId,
  eyebrow,
  authorizeTitle,
  requestingLabel,
  step1Label,
  waitingLabel,
  connectedFallback,
  deniedTitle,
  deniedMessage,
  errorTitle,
  state,
  beginConnect,
  cancelConnect,
  onClose,
}: {
  titleId: string;
  eyebrow: string;
  authorizeTitle: string;
  requestingLabel: string;
  step1Label: string;
  waitingLabel: string;
  connectedFallback: string;
  deniedTitle?: string;
  deniedMessage?: string;
  errorTitle: string;
  state:
    | { kind: "idle" | "starting" }
    | { kind: "awaiting"; userCode: string; verificationUrl: string; openTargetUrl: string }
    | { kind: "success"; connectedText: string | null }
    | { kind: "expired" }
    | { kind: "denied" }
    | { kind: "error"; message: string };
  beginConnect: () => void;
  cancelConnect: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (state.kind === "idle") beginConnect();
  }, [state.kind, beginConnect]);

  useEffect(() => {
    if (state.kind !== "success") return;
    const id = setTimeout(onClose, 1400);
    return () => clearTimeout(id);
  }, [state.kind, onClose]);

  const onCancel = () => {
    cancelConnect();
    onClose();
  };

  const onCopy = async () => {
    if (state.kind !== "awaiting") return;
    if (!(await copyText(state.userCode))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <TrackerModalFrame
      titleId={titleId}
      eyebrow={eyebrow}
      heading={state.kind === "success" ? t("Connected") : authorizeTitle}
      onCancel={onCancel}
    >
      {(state.kind === "starting" || state.kind === "idle") && (
        <div className="flex items-center gap-3 text-[13.5px] text-ink-muted">
          <Loader2 size={14} className="animate-spin" />
          {requestingLabel}
        </div>
      )}

      {state.kind === "awaiting" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2.5">
            <span className="text-[12px] font-medium uppercase tracking-[0.16em] text-ink-subtle">
              {step1Label}
            </span>
            <button
              onClick={() => openUrl(state.openTargetUrl)}
              className="flex h-12 items-center justify-between gap-3 rounded-xl border border-edge bg-canvas/40 px-4 text-[14px] font-medium text-ink transition-colors hover:bg-canvas/60"
            >
              <span className="font-mono text-[13.5px] tracking-tight text-ink-muted">
                {state.verificationUrl}
              </span>
              <ExternalLink size={15} strokeWidth={2.2} className="shrink-0 text-ink-subtle" />
            </button>
          </div>
          <div className="flex flex-col gap-2.5">
            <span className="text-[12px] font-medium uppercase tracking-[0.16em] text-ink-subtle">
              {t("Step 2 · Enter this code")}
            </span>
            <button
              onClick={onCopy}
              className="group flex h-16 items-center justify-between gap-4 rounded-xl border border-edge-soft bg-canvas/55 px-5 transition-colors hover:bg-canvas/75"
            >
              <span className="font-mono text-[28px] font-semibold tracking-[0.18em] text-ink">
                {state.userCode}
              </span>
              <span className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-subtle group-hover:text-ink">
                {copied ? (
                  <>
                    <Check size={13} strokeWidth={2.4} />
                    {t("Copied")}
                  </>
                ) : (
                  <>
                    <Copy size={13} strokeWidth={2.2} />
                    {t("Copy")}
                  </>
                )}
              </span>
            </button>
          </div>
          <p className="flex items-center gap-2 text-[12.5px] text-ink-subtle">
            <Loader2 size={12} className="animate-spin" />
            {waitingLabel}
          </p>
        </div>
      )}

      {state.kind === "success" && <SuccessBox text={state.connectedText ?? connectedFallback} />}

      {state.kind === "expired" && (
        <ErrorBox
          title={t("Code expired")}
          message={t("The authorization code timed out before you finished. Try again.")}
          onRetry={beginConnect}
        />
      )}

      {state.kind === "denied" && deniedTitle && deniedMessage && (
        <ErrorBox title={deniedTitle} message={deniedMessage} onRetry={beginConnect} />
      )}

      {state.kind === "error" && (
        <ErrorBox title={errorTitle} message={state.message} onRetry={beginConnect} />
      )}
    </TrackerModalFrame>
  );
}

/** Shared OAuth code-paste connect modal shell used by AniList and MyAnimeList. */
export function TrackerCodeModalShell({
  titleId,
  eyebrow,
  authorizeTitle,
  openingLabel,
  instructionsLabel,
  placeholderLabel,
  reopenLabel,
  verifyingLabel,
  connectedFallback,
  errorTitle,
  state,
  beginConnect,
  submitCode,
  cancelConnect,
  onClose,
}: {
  titleId?: string;
  eyebrow: string;
  authorizeTitle: string;
  openingLabel: string;
  instructionsLabel: string;
  placeholderLabel: string;
  reopenLabel: string;
  verifyingLabel: string;
  connectedFallback: string;
  errorTitle: string;
  state:
    | { kind: "idle" | "needs-code" | "verifying" }
    | { kind: "success"; connectedText: string | null }
    | { kind: "error"; message: string };
  beginConnect: () => void;
  submitCode: (code: string) => void;
  cancelConnect: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [draftCode, setDraftCode] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    beginConnect();
  }, [beginConnect]);

  useEffect(() => {
    if (state.kind !== "success") return;
    const id = setTimeout(onClose, 1400);
    return () => clearTimeout(id);
  }, [state.kind, onClose]);

  const onCancel = useCallback(() => {
    cancelConnect();
    onClose();
  }, [cancelConnect, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const heading =
    state.kind === "success"
      ? t("Connected")
      : state.kind === "verifying"
        ? t("Verifying")
        : authorizeTitle;

  return (
    <TrackerModalFrame
      titleId={titleId}
      eyebrow={eyebrow}
      heading={heading}
      onCancel={onCancel}
    >
      {state.kind === "idle" && (
        <p className="flex items-center gap-2 text-[12.5px] text-ink-subtle">
          <Loader2 size={13} className="animate-spin" />
          {openingLabel}
        </p>
      )}

      {state.kind === "needs-code" && (
        <div className="flex flex-col gap-5">
          <p className="text-[13px] leading-relaxed text-ink-muted">{instructionsLabel}</p>
          <textarea
            value={draftCode}
            onChange={(e) => setDraftCode(e.target.value)}
            placeholder={placeholderLabel}
            autoFocus
            spellCheck={false}
            rows={3}
            className="resize-none rounded-xl border border-edge bg-elevated px-4 py-3 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-ink-subtle/55 focus:border-ink"
          />
          <button
            onClick={() => draftCode.trim() && submitCode(draftCode)}
            disabled={!draftCode.trim()}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-ink text-[13.5px] font-semibold text-canvas transition-transform hover:scale-[1.02] active:scale-[0.97] disabled:opacity-40 disabled:hover:scale-100"
          >
            {t("Connect")}
          </button>
          <button
            onClick={beginConnect}
            className="flex items-center gap-1.5 self-start text-[12.5px] text-ink-subtle transition-colors hover:text-ink"
          >
            {reopenLabel}
            <ExternalLink size={12} strokeWidth={2.2} />
          </button>
        </div>
      )}

      {state.kind === "verifying" && (
        <p className="flex items-center gap-2 text-[12.5px] text-ink-subtle">
          <Loader2 size={13} className="animate-spin" />
          {verifyingLabel}
        </p>
      )}

      {state.kind === "success" && <SuccessBox text={state.connectedText ?? connectedFallback} />}

      {state.kind === "error" && (
        <ErrorBox title={errorTitle} message={state.message} onRetry={beginConnect} />
      )}
    </TrackerModalFrame>
  );
}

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
      <div className="harbor-together-pill flex items-center gap-2.5 rounded-full border border-edge bg-surface/98 py-2 ps-2.5 pe-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.75)] animate-popover-in">
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
            good
              ? "bg-emerald-400/15 text-emerald-300"
              : syncing
                ? "text-ink-muted"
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
