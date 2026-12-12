import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n";

export function Lightbox({
  images,
  startIndex,
  title,
  onClose,
}: {
  images: string[];
  startIndex: number;
  title: string;
  onClose: () => void;
}) {
  const t = useT();
  const [index, setIndex] = useState(startIndex);
  const total = images.length;

  const prev = useCallback(() => setIndex((i) => (i - 1 + total) % total), [total]);
  const next = useCallback(() => setIndex((i) => (i + 1) % total), [total]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, prev, next]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-[#0c141b]/95 p-10 backdrop-blur-2xl"
      role="dialog"
      aria-modal="true"
      aria-label={t("{title} image viewer", { title })}
    >
      <button
        type="button"
        aria-label={t("Close image viewer")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div className="absolute start-8 top-8 z-10 flex flex-col gap-1">
        <span className="font-display text-[18px] font-medium tracking-tight text-white">{title}</span>
        <span className="text-[12px] uppercase tracking-[0.18em] text-white/55">
          {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
        </span>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t("Close image viewer")}
        className="absolute end-8 top-8 z-10 flex h-12 w-12 items-center justify-center rounded-full border border-white/12 bg-[#0e1a26]/88 text-white/85 backdrop-blur-md transition-colors duration-200 hover:bg-[#182b3e] hover:text-white focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <X size={22} />
      </button>
      {total > 1 && (
        <>
          <button
            type="button"
            onClick={prev}
            aria-label={t("Previous image")}
            className="absolute start-8 top-1/2 z-10 flex h-14 w-14 -translate-y-1/2 items-center justify-center rounded-full border border-white/12 bg-[#0e1a26]/88 text-white/85 backdrop-blur-md transition-colors duration-200 hover:bg-[#182b3e] hover:text-white focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <ChevronLeft size={28} className="dir-icon" />
          </button>
          <button
            type="button"
            onClick={next}
            aria-label={t("Next image")}
            className="absolute end-8 top-1/2 z-10 flex h-14 w-14 -translate-y-1/2 items-center justify-center rounded-full border border-white/12 bg-[#0e1a26]/88 text-white/85 backdrop-blur-md transition-colors duration-200 hover:bg-[#182b3e] hover:text-white focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <ChevronRight size={28} className="dir-icon" />
          </button>
        </>
      )}
      <img
        key={images[index]}
        src={images[index]}
        alt={`${title} ${index + 1}`}
        className="relative z-10 max-h-[86vh] max-w-[90vw] rounded-xl border border-white/12 object-contain shadow-2xl"
      />
      {total > 1 && (
        <div className="absolute inset-x-0 bottom-8 z-10 flex justify-center gap-1.5">
          {images.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={t("Image {n}", { n: i + 1 })}
              className={`h-1.5 rounded-full transition-[width,background-color,opacity] duration-200 focus-visible:ring-2 focus-visible:ring-accent/60 ${
                i === index ? "w-7 bg-white" : "w-1.5 bg-white/30 hover:bg-white/60"
              }`}
            />
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
