import { useT } from "@/lib/i18n";
import { useEffect } from "react";
import { useTogether } from "@/lib/together/provider";

export function TogetherParticipantLeftToast() {
  const t = useT();
  const { incomingParticipantLeft, dismissParticipantLeft, snapshot } = useTogether();

  useEffect(() => {
    if (!incomingParticipantLeft) return;
    const timer = window.setTimeout(dismissParticipantLeft, 4000);
    return () => window.clearTimeout(timer);
  }, [incomingParticipantLeft, dismissParticipantLeft]);

  if (!incomingParticipantLeft || snapshot.state !== "joined") return null;
  const { name } = incomingParticipantLeft;
  const hue = nameHue(name);
  const tint = `oklch(0.78 0.13 ${hue})`;
  const initial = (name.trim()[0] || "?").toUpperCase();

  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-6 z-[125] flex justify-center px-6">
      <div className="harbor-together-pill pointer-events-auto flex items-center gap-3 rounded-full border border-edge/70 bg-surface/95 py-2 ps-2 pe-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.75)] backdrop-blur-xl animate-popover-in">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-canvas"
          style={{ backgroundColor: tint }}
        >
          {initial}
        </span>
        <span className="text-[13.5px] font-semibold text-ink">{t("{name} left the room", { name })}</span>
      </div>
    </div>
  );
}

function nameHue(name: string): number {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
