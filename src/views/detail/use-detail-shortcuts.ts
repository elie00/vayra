import { useEffect } from "react";
import { isMobileTauri } from "@/lib/platform";
import { useView } from "@/lib/view";

export function useDetailShortcuts({
  trailerOpen, setTrailerOpen, layoutEdit, setLayoutEdit, smartPlay, handleToggleWatchlist,
}: {
  trailerOpen: boolean;
  setTrailerOpen: (open: boolean) => void;
  layoutEdit: boolean;
  setLayoutEdit: (open: boolean) => void;
  smartPlay: (forcePicker: boolean) => void;
  handleToggleWatchlist: () => void;
}) {
  const { topKind, canGoBack, goBack } = useView();
  useEffect(() => {
    // Detail stays mounted behind the picker and player. Only the visible
    // view may handle Escape, or it can pop back to an auto-playing picker.
    if (topKind !== "meta" || isMobileTauri()) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "Escape") {
        if (trailerOpen) {
          e.preventDefault();
          setTrailerOpen(false);
        } else if (layoutEdit) {
          e.preventDefault();
          setLayoutEdit(false);
        } else if (canGoBack) {
          e.preventDefault();
          goBack();
        }
        return;
      }
      if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        void smartPlay(false);
      } else if (e.key === "w" || e.key === "W") {
        e.preventDefault();
        handleToggleWatchlist();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [topKind, canGoBack, goBack, handleToggleWatchlist, layoutEdit, setLayoutEdit, smartPlay, trailerOpen, setTrailerOpen]);
}
