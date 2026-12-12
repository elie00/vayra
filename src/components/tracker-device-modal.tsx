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
    <div className="pointer-events-auto fixed inset-0 z-[120] flex items-center justify-center bg-canvas/80 backdrop-blur-md animate-in fade-in duration-200">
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
        className="relative z-10 flex w-full max-w-[460px] flex-col gap-7 rounded-[24px] border border-edge/70 bg-elevated/95 px-9 py-9 shadow-[0_30px_80px_-25px_rgba(0,0,0,0.85)] backdrop-blur-2xl animate-in zoom-in-95 fade-in duration-200"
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
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-edge/70 bg-surface/80 text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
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
    <div className="flex items-center gap-3 rounded-xl bg-success/12 px-4 py-3 ring-1 ring-success/35">
      <Check size={16} strokeWidth={2.4} className="text-success" />
      <span className="text-[14px] text-ink">{text}</span>
    </div>
  );
}

function ErrorBox({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-danger/35 bg-danger/10 p-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-[14px] font-medium text-ink">{title}</span>
        <span className="text-[12.5px] text-ink-muted">{message}</span>
      </div>
      <button
        onClick={onRetry}
        className="self-start rounded-lg bg-accent px-3.5 py-1.5 text-[12.5px] font-semibold text-canvas transition-transform hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97]"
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
          <Loader2 size={14} className="animate-spin text-accent" />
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
              className="flex h-12 items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/75 px-4 text-[14px] font-medium text-ink transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent/60"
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
              className="group flex h-16 items-center justify-between gap-4 rounded-xl border border-edge/70 bg-surface/75 px-5 transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent/60"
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
            <Loader2 size={12} className="animate-spin text-accent" />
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
          <Loader2 size={13} className="animate-spin text-accent" />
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
            className="resize-none rounded-xl border border-edge/70 bg-canvas/75 px-4 py-3 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:font-sans placeholder:text-ink-subtle/55 focus:border-accent"
          />
          <button
            onClick={() => draftCode.trim() && submitCode(draftCode)}
            disabled={!draftCode.trim()}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-accent text-[13.5px] font-semibold text-canvas transition-transform hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97] disabled:opacity-40 disabled:hover:scale-100"
          >
            {t("Connect")}
          </button>
          <button
            onClick={beginConnect}
            className="flex items-center gap-1.5 self-start rounded-md px-1 py-0.5 text-[12.5px] text-ink-subtle transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            {reopenLabel}
            <ExternalLink size={12} strokeWidth={2.2} />
          </button>
        </div>
      )}

      {state.kind === "verifying" && (
        <p className="flex items-center gap-2 text-[12.5px] text-ink-subtle">
          <Loader2 size={13} className="animate-spin text-accent" />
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
