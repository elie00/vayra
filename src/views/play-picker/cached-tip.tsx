import { HelpCircle } from "lucide-react";
import { useId, useState } from "react";
import { useT } from "@/lib/i18n";

export function CachedTip() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const tipId = useId();
  return (
    <div className="flex flex-col gap-1.5 self-start">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? tipId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 self-start rounded-md text-[11.5px] font-medium text-ink-subtle/80 transition-colors hover:text-ink-muted focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <HelpCircle size={12} strokeWidth={2} />
        {t("Says “cached” but won’t play?")}
      </button>
      {open && (
        <p id={tipId} className="max-w-lg rounded-xl bg-elevated/80 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink-subtle ring-1 ring-edge/70">
          {t(
            "“Cached” just means your addon thinks that file is already saved on your debrid, ready to play instantly. That flag isn’t always right: sometimes the file isn’t actually there yet. When that happens the source won’t start, or it plays a short broken clip. It’s not a VAYRA problem: pick another source, or give it a minute to finish caching and try again.",
          )}
        </p>
      )}
    </div>
  );
}
