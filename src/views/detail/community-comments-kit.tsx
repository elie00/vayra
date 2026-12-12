import { useState, type ReactNode } from "react";
import { Loader2, Send } from "lucide-react";

export function formatTimeAgo(ms: number): string {
  const mins = Math.floor((Date.now() - ms) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

export function CommentAvatar({
  src,
  name,
  size = "sm",
}: {
  src: string | null;
  name: string;
  size?: "xs" | "sm" | "md";
}) {
  const [error, setError] = useState(false);
  const dim = size === "xs" ? "h-6 w-6" : size === "sm" ? "h-8 w-8" : "h-9 w-9";
  const font = size === "xs" ? "text-[10px]" : size === "sm" ? "text-[12px]" : "text-[14px]";
  const initial = (name || "?").charAt(0).toUpperCase();

  if (error || !src) {
    return (
      <div
        className={`flex ${dim} shrink-0 items-center justify-center rounded-full bg-ink-muted/20 ${font} font-semibold text-ink-muted`}
      >
        {initial}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={name}
      className={`${dim} shrink-0 rounded-full object-cover`}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setError(true)}
    />
  );
}

export function CommentSkeletonList({ short = false }: { short?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {[1, 2, 3].map((i) => (
        <div key={i} className="flex gap-3 rounded-xl bg-elevated/80 p-4 ring-1 ring-edge/70">
          <div className="h-9 w-9 animate-pulse rounded-full bg-ink-muted/20" />
          <div className="flex-1">
            <div className={`mb-2 h-3 animate-pulse rounded bg-ink-muted/20 ${short ? "w-1/2" : "w-24"}`} />
            <div className={`mb-1 h-3 animate-pulse rounded bg-ink-muted/20 ${short ? "w-1/3" : "w-full"}`} />
            {!short && <div className="h-3 w-3/4 animate-pulse rounded bg-ink-muted/20" />}
          </div>
        </div>
      ))}
    </div>
  );
}

export function CommentBlurBox({
  blurred,
  revealLabel,
  hiddenLabel,
  onReveal,
  children,
}: {
  blurred: boolean;
  revealLabel: string;
  hiddenLabel: string;
  onReveal: () => void;
  children: ReactNode;
}) {
  return (
    <div className={`relative rounded-xl ${blurred ? "overflow-hidden" : ""}`}>
      {blurred && (
        <div
          className="absolute inset-0 z-10 flex flex-col items-center gap-3 pt-16 backdrop-blur-sm"
          style={{
            background:
              "linear-gradient(to bottom, color-mix(in srgb, var(--color-canvas) 5%, transparent) 0%, color-mix(in srgb, var(--color-canvas) 78%, transparent) 40%, color-mix(in srgb, var(--color-canvas) 95%, transparent) 100%)",
          }}
        >
          <button
            onClick={onReveal}
            className="rounded-xl bg-accent px-5 py-2.5 text-[13px] font-semibold text-canvas shadow-lg transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97]"
          >
            {revealLabel}
          </button>
          <span className="text-[11px] text-ink-muted/60">{hiddenLabel}</span>
        </div>
      )}
      {children}
    </div>
  );
}

export function CommentComposer({
  avatarSrc,
  avatarName,
  value,
  placeholder,
  posting,
  onChange,
  onSubmit,
}: {
  avatarSrc: string | null;
  avatarName: string;
  value: string;
  placeholder: string;
  posting: boolean;
  onChange: (v: string) => void;
  onSubmit: () => void;
}) {
  const disabled = !value.trim() || posting;
  return (
    <div className="flex items-start gap-3">
      <CommentAvatar src={avatarSrc} name={avatarName} size="sm" />
      <div className="flex flex-1 items-start gap-2">
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={1}
          className="min-h-[36px] max-h-32 flex-1 resize-none overflow-y-auto rounded-xl bg-elevated/80 px-3.5 py-2 text-[13px] text-ink outline-none ring-1 ring-edge/70 placeholder:text-ink-muted/50 focus:ring-2 focus:ring-accent/60"
          onInput={(e) => {
            const el = e.currentTarget;
            el.style.height = "auto";
            el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
          }}
        />
        <button
          onClick={onSubmit}
          disabled={disabled}
          className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold transition-[transform,opacity,background-color,border-color,color] focus-visible:ring-2 focus-visible:ring-accent/60 ${
            disabled
              ? "bg-ink-muted/20 text-ink-muted/50 cursor-not-allowed"
              : "bg-accent text-canvas hover:scale-[1.02]"
          }`}
        >
          {posting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
        </button>
      </div>
    </div>
  );
}
