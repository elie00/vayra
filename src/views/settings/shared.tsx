import { Check, ExternalLink, Eye, Key, Lock } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { openUrl } from "@/lib/window";
import { useT } from "@/lib/i18n";
import { HoverPreviewCard } from "./setting-preview";

export type SectionId =
  | "downloads"
  | "connections"
  | "privacy"
  | "basics"
  | "account"
  | "cira"
  | "library"
  | "trakt"
  | "anilist"
  | "mal"
  | "simkl"
  | "letterboxd"
  | "relay"
  | "streaming"
  | "streamFilters"
  | "p2p"
  | "language"
  | "player"
  | "mpv"
  | "anime"
  | "playerLayout"
  | "hotkeys"
  | "theme"
  | "webhooks"
  | "bug"
  | "advanced";

export const SettingsActiveContext = createContext<{ setActive: (s: SectionId) => void } | null>(null);

export function useSettingsActiveContext() {
  const v = useContext(SettingsActiveContext);
  if (!v) throw new Error("SettingsActiveContext missing");
  return v;
}

export function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <button
      onClick={() => openUrl(href)}
      className="inline-flex items-center gap-1 text-ink underline-offset-4 hover:underline"
    >
      {children} <ExternalLink size={12} />
    </button>
  );
}

export function settingsAnchor(title: string): string {
  return (
    "set-" +
    title
      .normalize("NFKC")
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/(^-+|-+$)/g, "")
  );
}

export function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={settingsAnchor(title)} className="vayra-surface scroll-mt-28 flex flex-col gap-5 p-6 sm:p-7">
      <div className="flex flex-col gap-1 border-b border-edge-soft/55 pb-4">
        <h2 className="font-display text-[18.5px] font-semibold leading-[1.25] tracking-[-0.015em] text-ink">{title}</h2>
        {subtitle && <p className="text-[13.5px] leading-[1.55] text-ink-muted">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

export function KeyField({
  label,
  placeholder,
  value,
  onChange,
  onSave,
  saved,
  help,
  iconSrc,
  iconBg,
  headerExtra,
  badge,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  saved: boolean;
  help: React.ReactNode;
  iconSrc?: string;
  iconBg?: string;
  headerExtra?: React.ReactNode;
  badge?: string;
}) {
  const t = useT();
  const inputId = useId();
  const [reveal, setReveal] = useState(false);
  const [focused, setFocused] = useState(false);
  const [initialValue, setInitialValue] = useState(value);
  useEffect(() => {
    if (saved) setInitialValue(value);
  }, [saved, value]);
  const dirty = value.trim() !== initialValue.trim();
  const showSave = dirty;

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const stateRef = useRef({ dirty, value });
  stateRef.current = { dirty, value };

  useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => {
      if (stateRef.current.dirty) onSaveRef.current();
    }, 700);
    return () => window.clearTimeout(t);
  }, [dirty, value]);

  useEffect(() => {
    return () => {
      if (stateRef.current.dirty) onSaveRef.current();
    };
  }, []);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label htmlFor={inputId} className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
            {label}
          </label>
          {badge && (
            <span className="rounded-full bg-accent/15 px-2 py-[3px] text-[9.5px] font-semibold uppercase tracking-wider text-accent">
              {badge}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          {headerExtra}
          {!headerExtra && value.length > 0 && !showSave && (
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-accent transition-colors">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              {saved ? t("Saved") : t("Active")}
            </span>
          )}
        </div>
      </div>
      <div
        className={`flex h-14 items-center gap-3 rounded-2xl border bg-elevated px-4 transition-[background-color,border-color,color,opacity,box-shadow] ${
          focused
            ? "border-accent/70 shadow-[0_0_0_3px_var(--color-accent-soft)]"
            : "border-edge hover:border-edge"
        }`}
      >
        {iconSrc ? (
          iconBg ? (
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md p-1"
              style={{ backgroundColor: iconBg }}
            >
              <img src={iconSrc} alt="" draggable={false} className="h-full w-full object-contain" />
            </span>
          ) : (
            <img
              src={iconSrc}
              alt=""
              draggable={false}
              className="h-7 w-7 shrink-0 rounded-md object-contain"
            />
          )
        ) : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-canvas text-ink-subtle ring-1 ring-edge-soft">
            <Key size={14} />
          </span>
        )}
        <input
          id={inputId}
          type={reveal ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (stateRef.current.dirty) onSaveRef.current();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && dirty) {
              e.preventDefault();
              onSave();
            }
          }}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          className="h-full flex-1 bg-transparent text-[15px] tracking-wide text-ink placeholder:text-ink-subtle/55 outline-none"
        />
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => setReveal((v) => !v)}
            aria-label={reveal ? t("Hide") : t("Show")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-canvas/40 hover:text-ink"
          >
            {reveal ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M3 12s3.5-7 9-7 9 7 9 7-3.5 7-9 7-9-7-9-7z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="12" r="2.7" stroke="currentColor" strokeWidth="1.6" />
                <path d="M4 4l16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M3 12s3.5-7 9-7 9 7 9 7-3.5 7-9 7-9-7-9-7z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="12" r="2.7" stroke="currentColor" strokeWidth="1.6" />
              </svg>
            )}
          </button>
        )}
        <div
          className={`flex shrink-0 items-center transition-[background-color,border-color,color,opacity] ${
            showSave || saved ? "ms-1 w-auto opacity-100" : "w-0 overflow-hidden opacity-0"
          }`}
        >
          <button
            type="button"
            onClick={onSave}
            disabled={!showSave && !saved}
            className={`relative flex h-10 items-center justify-center overflow-hidden rounded-xl px-4 text-[13.5px] font-semibold transition-[transform,opacity,background-color,border-color,color] ${
              saved
                ? "bg-accent/15 text-accent"
                : "bg-ink text-canvas hover:scale-[1.02] active:scale-[0.97]"
            }`}
          >
            <span
              className={`flex items-center gap-1.5 transition-[transform,opacity,background-color,border-color,color] ${
                saved ? "translate-y-0 opacity-100" : "absolute translate-y-3 opacity-0"
              }`}
            >
              <Check size={14} strokeWidth={2.6} />
              {t("Saved")}
            </span>
            <span
              className={`flex items-center transition-[transform,opacity,background-color,border-color,color] ${
                saved ? "absolute -translate-y-3 opacity-0" : "translate-y-0 opacity-100"
              }`}
            >
              {t("Save")}
            </span>
          </button>
        </div>
      </div>
      <p className="text-[12.5px] leading-relaxed text-ink-subtle">{help}</p>
    </div>
  );
}

export function ToggleRow({
  label,
  sub,
  value,
  onChange,
  leading,
  lockReason,
  note,
  preview,
}: {
  label: string;
  sub?: React.ReactNode;
  value: boolean;
  onChange: (v: boolean) => void;
  leading?: React.ReactNode;
  lockReason?: string;
  note?: string;
  preview?: React.ReactNode;
}) {
  const locked = !!lockReason;
  const effective = value && !locked;
  const subText: React.ReactNode = lockReason ?? note ?? sub;
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [hover, setHover] = useState(false);
  const hoverTimer = useRef<number | null>(null);
  const openPreview = () => {
    if (!preview) return;
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHover(true), 200);
  };
  const closePreview = () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    setHover(false);
  };
  useEffect(() => () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
  }, []);
  return (
    <button
      ref={btnRef}
      type="button"
      role="switch"
      aria-checked={effective}
      onClick={() => !locked && onChange(!value)}
      onMouseEnter={openPreview}
      onMouseLeave={closePreview}
      onFocus={openPreview}
      onBlur={closePreview}
      disabled={locked}
      className={`relative flex items-center justify-between gap-4 rounded-xl border bg-canvas/55 px-4 py-3.5 text-start transition-[border-color,background-color] duration-150 ${
        locked
          ? "cursor-not-allowed border-edge-soft/40 opacity-60"
          : "border-edge-soft/70 hover:border-edge hover:bg-elevated/55"
      }`}
    >
      {preview && <HoverPreviewCard open={hover} anchorRef={btnRef}>{preview}</HoverPreviewCard>}
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <span className={`relative ${locked ? "saturate-50 opacity-70" : ""}`}>
          {leading}
          {locked && (
            <span className="absolute -bottom-1 -end-1 flex h-4 w-4 items-center justify-center rounded-full bg-canvas ring-1 ring-edge text-ink-subtle">
              <Lock size={9} strokeWidth={2.4} />
            </span>
          )}
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[14px] font-medium text-ink">{label}</span>
          {subText && (
            <span
              className={`text-[12.5px] ${
                lockReason ? "text-accent/85" : note ? "text-ink-muted" : "text-ink-subtle"
              }`}
            >
              {subText}
            </span>
          )}
        </div>
      </div>
      <span className="flex shrink-0 items-center gap-2.5">
        {preview && (
          <Eye
            size={13}
            className={`transition-colors ${hover ? "text-accent" : "text-ink-subtle/55"}`}
          />
        )}
        <span
          aria-hidden
          className={`relative h-6 w-10 rounded-full transition-colors ${
            effective ? "bg-accent" : "bg-edge"
          }`}
        >
          <span
            className={`absolute start-[2px] top-0.5 h-5 w-5 rounded-full bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.28)] transition-transform ${
              effective ? "translate-x-4 rtl:-translate-x-4" : "translate-x-0"
            }`}
          />
        </span>
      </span>
    </button>
  );
}

/** One button of a group of choices. It tells assistive technology whether
 *  it is the chosen one (`aria-pressed`) and leaves the look to `className`. */
export function ChoiceButton({
  selected,
  type = "button",
  ...rest
}: { selected: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} aria-pressed={selected} {...rest} />;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  const t = useT();
  return (
    <div className="vayra-pill-track w-fit flex-wrap">
      {options.map((o) => (
        <ChoiceButton
          key={o.value}
          selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium transition-[background-color,color] duration-150 ${
            value === o.value
              ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
              : "text-ink-muted hover:bg-elevated/80 hover:text-ink"
          }`}
        >
          {t(o.label)}
        </ChoiceButton>
      ))}
    </div>
  );
}

export type RadioCardOption<T extends string> = {
  id: T;
  label: string;
  sub: string;
  badge?: string;
};

/** Schema-driven radio option card list or grid; preserves aria-pressed via ChoiceButton. */
export function RadioOptionCards<T extends string>({
  value,
  options,
  onChange,
  variant = "list",
}: {
  value: T;
  options: ReadonlyArray<RadioCardOption<T>>;
  onChange: (id: T) => void;
  variant?: "list" | "grid";
}) {
  const isGrid = variant === "grid";
  return (
    <div className={isGrid ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : "flex flex-col gap-2.5"}>
      {options.map((opt) => {
        const selected = value === opt.id;
        return (
          <ChoiceButton
            key={opt.id}
            selected={selected}
            onClick={() => onChange(opt.id)}
            className={
              isGrid
                ? `flex flex-col items-start gap-0.5 rounded-xl border px-3.5 py-2.5 text-start transition-colors ${
                    selected ? "border-accent/60 bg-accent/10" : "border-edge-soft bg-canvas/40 hover:border-edge"
                  }`
                : `flex items-start gap-3.5 rounded-2xl border px-5 py-4 text-start transition-colors ${
                    selected
                      ? "border-accent/60 bg-accent/10"
                      : "border-edge-soft bg-canvas/40 hover:border-edge hover:bg-canvas/60"
                  }`
            }
          >
            {!isGrid && (
              <span
                className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                  selected ? "border-accent" : "border-edge"
                }`}
              >
                {selected && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
              </span>
            )}
            <div className={isGrid ? "contents" : "flex min-w-0 flex-1 flex-col gap-1"}>
              <div className={isGrid ? "contents" : "flex items-center gap-2"}>
                <span className={isGrid ? "text-[13px] font-semibold text-ink" : "text-[15px] font-semibold text-ink"}>
                  {opt.label}
                </span>
                {opt.badge && (
                  <span className="rounded-md bg-accent/15 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-accent">
                    {opt.badge}
                  </span>
                )}
              </div>
              <span className={isGrid ? "text-[11.5px] leading-snug text-ink-muted" : "text-[12.5px] leading-snug text-ink-muted"}>
                {opt.sub}
              </span>
            </div>
          </ChoiceButton>
        );
      })}
    </div>
  );
}

/** Large card-style switch button preserving role="switch" and aria-checked. */
export function SwitchCard({
  id,
  label,
  sub,
  checked,
  onToggle,
  className = "",
}: {
  id?: string;
  label: string;
  sub: React.ReactNode;
  checked: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`flex items-start gap-3.5 rounded-2xl border border-edge-soft bg-canvas/40 px-5 py-4 text-start transition-colors hover:border-edge hover:bg-canvas/60 ${className}`}
    >
      <span
        className={`mt-0.5 flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${
          checked ? "justify-end bg-accent" : "justify-start bg-edge"
        }`}
      >
        <span className="h-5 w-5 rounded-full bg-canvas shadow-[0_1px_3px_rgba(0,0,0,0.4)]" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[15px] font-semibold text-ink">{label}</span>
        <span className="text-[12.5px] leading-snug text-ink-muted">{sub}</span>
      </div>
    </button>
  );
}

/** Pill/button group preserving aria-pressed via ChoiceButton. */
export function PillChoiceGroup<T extends string | number>({
  value,
  options,
  onChange,
  variant = "pill",
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>;
  onChange: (v: T) => void;
  variant?: "pill" | "chip" | "compact";
}) {
  return (
    <div className={variant === "compact" ? "flex gap-2" : "flex flex-wrap gap-1.5"}>
      {options.map((o) => {
        const selected = !o.disabled && value === o.value;
        const cls =
          variant === "pill"
            ? `rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition-colors ${
                selected
                  ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                  : "bg-raised text-ink-muted hover:bg-elevated hover:text-ink"
              }`
            : variant === "chip"
              ? `h-9 rounded-lg px-3.5 text-[12.5px] font-semibold transition-colors ${
                  selected
                    ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                    : "border border-edge-soft text-ink-muted hover:border-edge hover:text-ink"
                }`
              : `h-9 rounded-lg border px-3 text-[13px] font-semibold transition-colors ${
                  o.disabled
                    ? "cursor-not-allowed border-edge-soft/40 bg-canvas/30 text-ink-subtle/40"
                    : selected
                      ? "border-accent bg-accent/15 text-accent"
                      : "border-edge-soft bg-canvas/60 text-ink-muted hover:border-edge hover:text-ink"
                }`;
        return (
          <ChoiceButton
            key={String(o.value)}
            selected={selected}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cls}
          >
            {o.label}
          </ChoiceButton>
        );
      })}
    </div>
  );
}

export type ToggleItem = {
  key: string;
  label: string;
  sub?: React.ReactNode;
  value: boolean;
  onChange: (v: boolean) => void;
  leading?: React.ReactNode;
  lockReason?: string;
  note?: string;
  preview?: React.ReactNode;
};

/** Renders a schema-driven list of ToggleRow controls. */
export function ToggleList({ items }: { items: ReadonlyArray<ToggleItem> }) {
  return (
    <>
      {items.map(({ key, ...props }) => (
        <ToggleRow key={key} {...props} />
      ))}
    </>
  );
}
