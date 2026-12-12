import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFocusTrap } from "@/lib/use-focus-trap";

export function EditFolderImagesModal({
  isOpen,
  onClose,
  initialCover,
  initialGif,
  onSave,
}: {
  isOpen: boolean;
  onClose: () => void;
  initialCover: string | null;
  initialGif: string | null;
  onSave: (cover: string, gif: string) => void;
}) {
  const t = useT();
  const [cover, setCover] = useState(initialCover || "");
  const [gif, setGif] = useState(initialGif || "");
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen);

  useEffect(() => {
    if (isOpen) {
      setCover(initialCover || "");
      setGif(initialGif || "");
    }
  }, [isOpen, initialCover, initialGif]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div className="pointer-events-auto fixed inset-0 z-[120] flex items-center justify-center bg-canvas/80 backdrop-blur-md animate-in fade-in duration-200">
      <button
        type="button"
        aria-label={t("Close")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-folder-images-title"
        className="relative z-10 flex w-full max-w-[420px] flex-col gap-6 rounded-[24px] border border-edge/70 bg-elevated/95 px-8 py-8 shadow-[0_30px_80px_-25px_rgba(0,0,0,0.85)] backdrop-blur-2xl animate-in zoom-in-95 fade-in duration-200"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <h2 id="edit-folder-images-title" className="text-[19px] font-medium tracking-tight text-ink">{t("Edit Folder Images")}</h2>
          </div>
          <button
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-edge/70 bg-surface/80 text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            aria-label={t("Cancel")}
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-ink-muted">{t("Cover Image URL")}</label>
            <input
              type="text"
              className="w-full rounded-lg border border-edge/70 bg-canvas/75 px-4 py-2.5 text-[14px] text-ink outline-none transition-colors focus:border-accent"
              value={cover}
              onChange={(e) => setCover(e.target.value)}
              placeholder="https://example.com/image.png"
              dir="ltr"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-ink-muted">{t("Focus GIF URL")}</label>
            <input
              type="text"
              className="w-full rounded-lg border border-edge/70 bg-canvas/75 px-4 py-2.5 text-[14px] text-ink outline-none transition-colors focus:border-accent"
              value={gif}
              onChange={(e) => setGif(e.target.value)}
              placeholder="https://example.com/animation.gif"
              dir="ltr"
            />
          </div>

          <div className="mt-2 flex justify-end gap-3">
            <button
              onClick={onClose}
              className="rounded-full border border-edge/70 bg-transparent px-5 py-2 text-[13px] font-semibold text-ink-muted transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {t("Cancel")}
            </button>
            <button
              onClick={() => {
                onSave(cover.trim(), gif.trim());
                onClose();
              }}
              className="rounded-full bg-accent px-5 py-2 text-[13px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50"
            >
              {t("Save")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
