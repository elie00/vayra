import { Delete, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { useFocusTrap } from "@/lib/use-focus-trap";

type Mode =
  | { kind: "unlock"; onUnlock: () => void; onCancel: () => void }
  | { kind: "set"; onSet: (pin: string) => Promise<void>; onCancel: () => void };

export function ParentalPinModal({
  mode,
  verify,
}: {
  mode: Mode;
  verify?: (pin: string) => Promise<boolean>;
}) {
  const t = useT();
  const [stage, setStage] = useState<"enter" | "confirm">("enter");
  const [first, setFirst] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);

  const focus = () => inputRef.current?.focus();

  useEffect(() => {
    const t = setTimeout(focus, 30);
    return () => clearTimeout(t);
  }, [stage]);

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 360);
  };

  useEffect(() => {
    if (pin.length !== 4) return;
    let cancelled = false;
    (async () => {
      if (busy) return;
      if (mode.kind === "unlock") {
        setBusy(true);
        const ok = await verify!(pin);
        if (cancelled) return;
        setBusy(false);
        if (ok) {
          mode.onUnlock();
        } else {
          setError(t("Wrong PIN"));
          setPin("");
          triggerShake();
          focus();
        }
        return;
      }
      if (stage === "enter") {
        setFirst(pin);
        setPin("");
        setStage("confirm");
        setError(null);
        return;
      }
      if (pin !== first) {
        setError(t("PINs didn't match. Start over."));
        setFirst("");
        setPin("");
        setStage("enter");
        triggerShake();
        focus();
        return;
      }
      setBusy(true);
      await mode.onSet(pin);
      if (cancelled) return;
      setBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [busy, first, mode, pin, stage, t, verify]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        mode.onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mode]);

  const headerLabel =
    mode.kind === "unlock"
      ? t("Enter your PIN")
      : stage === "enter"
        ? t("Set a 4-digit PIN")
        : t("Confirm your PIN");
  const headerSub =
    mode.kind === "unlock"
      ? t("Parental controls are on. Enter your PIN to access settings.")
      : stage === "enter"
        ? t("You'll need this to access settings while controls are on.")
        : t("Type the same PIN one more time.");

  const tap = (digit: string) => {
    setError(null);
    setPin((p) => (p.length >= 4 ? p : p + digit));
    focus();
  };
  const backspace = () => {
    setError(null);
    setPin((p) => p.slice(0, -1));
    focus();
  };

  return (
    <div className="pointer-events-auto fixed inset-0 z-[120] flex items-center justify-center bg-canvas/80 backdrop-blur-md animate-in fade-in duration-200">
      <button
        type="button"
        aria-label={t("Close")}
        tabIndex={-1}
        onClick={mode.onCancel}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="parental-pin-title"
        className={`modal-panel relative z-10 flex w-full max-w-[420px] flex-col gap-7 rounded-[24px] border border-edge/70 bg-elevated/95 px-9 py-9 shadow-[0_30px_80px_-25px_rgba(0,0,0,0.85)] backdrop-blur-2xl animate-in zoom-in-95 fade-in duration-200 ${
          shake ? "animate-[pin-shake_0.34s_ease]" : ""
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <h2 id="parental-pin-title" className="text-[19px] font-medium tracking-tight text-ink">{headerLabel}</h2>
            <p className="text-[12.5px] leading-relaxed text-ink-muted">{headerSub}</p>
          </div>
          <button
            onClick={mode.onCancel}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-edge/70 bg-surface/80 text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            aria-label={t("Cancel")}
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col items-center gap-5">
          <div
            onMouseDown={() => focus()}
            className="relative flex cursor-text items-center gap-3 rounded-full px-3 py-2"
          >
            <input
              ref={inputRef}
              type="tel"
              inputMode="numeric"
              pattern="[0-9]*"
              autoFocus
              autoComplete="one-time-code"
              maxLength={4}
              value={pin}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                setError(null);
                setPin(v);
              }}
              className="absolute inset-0 cursor-text rounded-full bg-transparent text-transparent caret-transparent outline-none [-webkit-text-security:disc] selection:bg-transparent"
              aria-label={t("PIN")}
            />
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                aria-hidden="true"
                className={`pointer-events-none h-3.5 w-3.5 rounded-full ring-1 transition-[transform,opacity,background-color,border-color,color,box-shadow] ${
                  pin.length > i ? "scale-110 bg-accent ring-accent" : "bg-transparent ring-edge/70"
                }`}
              />
            ))}
          </div>
          {error && <p role="alert" aria-live="polite" className="text-[12.5px] font-medium text-danger">{error}</p>}
          <div className="grid grid-cols-3 gap-2.5 pt-1">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <PinKey key={d} onClick={() => tap(d)} disabled={busy}>
                {d}
              </PinKey>
            ))}
            <span className="h-12 w-12" />
            <PinKey onClick={() => tap("0")} disabled={busy}>
              0
            </PinKey>
            <PinKey onClick={backspace} disabled={busy || pin.length === 0} aria-label={t("Delete")}>
              <Delete size={18} strokeWidth={1.8} />
            </PinKey>
          </div>
        </div>

        <p className="text-center text-[11.5px] text-ink-subtle">
          {t("Type on your keyboard or tap the digits above.")}
        </p>
      </div>
      <style>{`
        @keyframes pin-shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          40% { transform: translateX(8px); }
          60% { transform: translateX(-5px); }
          80% { transform: translateX(5px); }
        }
      `}</style>
    </div>
  );
}

function PinKey({
  onClick,
  disabled,
  children,
  ...rest
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-12 w-12 items-center justify-center rounded-full bg-surface/80 text-[20px] font-medium tabular-nums text-ink ring-1 ring-edge/70 transition-[transform,opacity,background-color,border-color,color,box-shadow] hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
      {...rest}
    >
      {children}
    </button>
  );
}
