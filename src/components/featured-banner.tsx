import { ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { observe, usePageVisible } from "@/lib/visibility";
import { BigCardStack } from "./featured-banner/big-card-stack";
import { Lightbox } from "./image-lightbox";
import { SidePanel } from "./featured-banner/side-panel";
import { Dots } from "./featured-banner/stepper";
import type { LightboxState } from "./featured-banner/types";

const ROTATE_MS = 14000;

export function FeaturedBanner({ items }: { items: Meta[] }) {
  const t = useT();
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [inView, setInView] = useState(true);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const visible = usePageVisible();
  const ref = useRef<HTMLDivElement>(null);
  const hasLoadedRef = useRef(false);
  if (items.length > 0) hasLoadedRef.current = true;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return observe(el, setInView);
  }, []);

  useEffect(() => {
    if (paused || lightbox || !inView || !visible || items.length < 2) return;
    const id = setInterval(() => setActive((i) => (i + 1) % items.length), ROTATE_MS);
    return () => clearInterval(id);
  }, [paused, lightbox, inView, visible, items.length]);

  useEffect(() => {
    if (active >= items.length && items.length > 0) setActive(items.length - 1);
  }, [items.length, active]);

  if (items.length === 0) return hasLoadedRef.current ? null : <BannerSkeleton />;

  const safeActive = Math.min(active, items.length - 1);
  const current = items[safeActive];

  const goPrev = () => setActive((i) => (i - 1 + items.length) % items.length);
  const goNext = () => setActive((i) => (i + 1) % items.length);

  return (
    <section
      ref={ref}
      className="flex flex-col gap-5"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-display text-[24px] font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-[26px]">
          {t("Featured & Recommended")}
        </h2>
        {items.length > 1 ? (
          <div className="inline-flex items-center gap-1 rounded-full border border-ink/[0.1] bg-ink/[0.05] p-1 backdrop-blur-md">
            <button
              type="button"
              onClick={goPrev}
              aria-label={t("Previous")}
              className="flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/[0.1] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <ChevronLeft size={14} strokeWidth={2.2} className="dir-icon" />
            </button>
            <span className="px-2 text-[11.5px] font-semibold tabular-nums tracking-[0.12em] text-ink-muted">
              {String(safeActive + 1).padStart(2, "0")} / {String(items.length).padStart(2, "0")}
            </span>
            <button
              type="button"
              onClick={goNext}
              aria-label={t("Next")}
              className="flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/[0.1] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <ChevronRight size={14} strokeWidth={2.2} className="dir-icon" />
            </button>
          </div>
        ) : (
          <span className="text-[11.5px] font-medium tabular-nums tracking-[0.14em] text-ink-subtle">
            {String(safeActive + 1).padStart(2, "0")} / {String(items.length).padStart(2, "0")}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 min-[1060px]:grid-cols-[minmax(0,1fr)_328px] xl:grid-cols-[minmax(0,1fr)_356px]">
        <BigCardStack items={items} active={safeActive} onPrev={goPrev} onNext={goNext} />
        <SidePanel
          items={items}
          meta={current}
          activeIndex={safeActive}
          onSelect={setActive}
          onOpenLightbox={setLightbox}
        />
      </div>

      <div className="min-[1060px]:hidden">
        <Dots count={items.length} active={safeActive} onJump={setActive} />
      </div>

      {lightbox && (
        <Lightbox
          images={lightbox.images}
          startIndex={lightbox.startIndex}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  );
}

function BannerSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 min-[1060px]:grid-cols-[minmax(0,1fr)_328px] xl:grid-cols-[minmax(0,1fr)_356px]">
      <div className="min-h-[430px] aspect-[16/9] animate-pulse rounded-[22px] border border-ink/[0.08] bg-ink/[0.04]" />
      <div className="hidden animate-pulse rounded-[22px] border border-ink/[0.08] bg-ink/[0.04] min-[1060px]:block" />
    </div>
  );
}
