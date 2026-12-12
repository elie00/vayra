import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";

/** Avoid flashing a loader for already cached route modules. */
export function ViewLoading() {
  const [visible, setVisible] = useState(false);
  const t = useT();
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 120);
    return () => window.clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return (
    <div role="status" className="flex h-full min-h-40 items-center justify-center gap-2.5 text-sm text-ink-muted">
      <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-edge/60 border-t-accent" />
      {t("Loading…")}
    </div>
  );
}
