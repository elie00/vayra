import type { AnimationItem } from "lottie-web";
import { useCallback, useEffect, useRef, useState } from "react";
import whiteBoat from "@/assets/lottie/addons-boat-white.json";
import darkBoat from "@/assets/lottie/addons-boat-dark.json";
import { HarborMark } from "@/components/icons/harbor-mark";
import { prefetchTopAddonLogos, prefetchedTopAddonLogos } from "@/lib/providers/addon-logo-prefetch";
import { loadLottie } from "@/lib/lottie";

type Size = "sm" | "md" | "lg" | "xl";

const SIZE_CLASS: Record<Size, string> = {
  sm: "h-20 w-20",
  md: "h-32 w-32",
  lg: "h-44 w-44",
  xl: "h-60 w-60",
};

const XLINK = "http://www.w3.org/1999/xlink";

function darkBackground(): boolean {
  if (typeof document === "undefined") return true;
  const probe = document.createElement("div");
  probe.style.cssText = "background-color:var(--color-canvas);position:absolute;opacity:0;pointer-events:none";
  document.body.appendChild(probe);
  const m = getComputedStyle(probe).backgroundColor.match(/[\d.]+/g);
  probe.remove();
  if (!m || m.length < 3) return true;
  const [r, g, b] = m.map(Number);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
}

function useTopAddonLogos(enabled: boolean): string[] {
  const [logos, setLogos] = useState<string[]>(() => (enabled ? prefetchedTopAddonLogos() : []));
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    prefetchTopAddonLogos().then((urls) => {
      if (!cancelled) setLogos(urls);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return logos;
}

export function HarborLoader({
  size = "md",
  caption,
  className = "",
  keyed = false,
  logos,
}: {
  size?: Size;
  caption?: string;
  className?: string;
  keyed?: boolean;
  logos?: string[];
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const cargo = keyed || logos !== undefined;
  const fetched = useTopAddonLogos(keyed && logos === undefined);
  const effective = logos ?? fetched;
  const logosRef = useRef<string[]>([]);
  logosRef.current = effective;
  const cycleRef = useRef(0);
  const [dark] = useState(darkBackground);

  const paint = useCallback(() => {
    const root = ref.current;
    if (!root) return;
    const imgs = root.querySelectorAll<SVGImageElement>("image");
    const list = logosRef.current;
    const count = imgs.length;
    imgs.forEach((img, k) => {
      img.setAttribute("preserveAspectRatio", "xMidYMid meet");
      img.setAttribute("referrerpolicy", "no-referrer");
      const flyPos = count - 1 - k;
      const url = flyPos < list.length ? list[(cycleRef.current + flyPos) % list.length] : "";
      if (url) {
        img.setAttributeNS(XLINK, "href", url);
        img.setAttribute("href", url);
        img.style.opacity = "1";
      } else {
        img.style.opacity = "0";
      }
    });
  }, []);

  useEffect(() => {
    if (!cargo) return;
    const host = ref.current;
    if (!host) return;
    let cancelled = false;
    let anim: AnimationItem | null = null;
    const onLoaded = () => {
      cycleRef.current = 0;
      paint();
    };
    const onLoop = () => {
      cycleRef.current += 3;
      paint();
    };
    void loadLottie().then((lottie) => {
      if (cancelled) return;
      anim = lottie.loadAnimation({
        container: host,
        renderer: "svg",
        loop: true,
        autoplay: true,
        animationData: dark ? whiteBoat : darkBoat,
      });
      anim.addEventListener("DOMLoaded", onLoaded);
      anim.addEventListener("loopComplete", onLoop);
    });
    return () => {
      cancelled = true;
      anim?.removeEventListener("DOMLoaded", onLoaded);
      anim?.removeEventListener("loopComplete", onLoop);
      anim?.destroy();
    };
  }, [dark, paint, cargo]);

  useEffect(() => {
    paint();
  }, [effective, paint]);

  return (
    <div className={`flex flex-col items-center justify-center gap-2 ${className}`}>
      {cargo ? (
        <div ref={ref} className={SIZE_CLASS[size]} aria-hidden />
      ) : (
        <div className={`${SIZE_CLASS[size]} relative flex items-center justify-center`} aria-hidden>
          <span className="absolute inset-[14%] animate-spin rounded-full border-2 border-edge/50 border-t-accent" />
          <HarborMark className="h-[46%] w-[46%] animate-pulse text-accent" />
        </div>
      )}
      {caption && (
        <p className="mt-1 text-[12.5px] font-medium uppercase tracking-[0.18em] text-ink-muted">
          {caption}
        </p>
      )}
    </div>
  );
}
