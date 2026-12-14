import { useEffect, useRef } from "react";

/**
 * Promethee-inspired bold compass glyph with spinning negative-cutout diamond needle.
 */
export function DiscoverIcon({ active = false }: { active?: boolean }) {
  const needleRef = useRef<SVGGElement>(null);
  const rotationRef = useRef(0);

  useEffect(() => {
    const el = needleRef.current;
    if (!el) return;

    let rafId = 0;
    let lastT = performance.now();

    const apply = (deg: number) => {
      el.setAttribute("transform", `rotate(${deg} 12 12)`);
    };

    if (active) {
      const degPerMs = 0.28;
      const tick = (t: number) => {
        const dt = t - lastT;
        lastT = t;
        rotationRef.current = (rotationRef.current + dt * degPerMs) % 360;
        apply(rotationRef.current);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } else if (rotationRef.current !== 0) {
      const start = rotationRef.current;
      const target = start > 180 ? 360 : 0;
      const startTime = performance.now();
      const duration = 420;
      const tick = (t: number) => {
        const progress = Math.min(1, (t - startTime) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        const cur = start + (target - start) * eased;
        apply(cur);
        if (progress < 1) {
          rotationRef.current = cur;
          rafId = requestAnimationFrame(tick);
        } else {
          rotationRef.current = 0;
          apply(0);
        }
      };
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [active]);

  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M12 2.75a9.25 9.25 0 1 0 0 18.5 9.25 9.25 0 0 0 0-18.5Zm0 2.5a6.75 6.75 0 1 1 0 13.5 6.75 6.75 0 0 1 0-13.5Z"
      />
      <g ref={needleRef}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          fill="currentColor"
          d="M12 6.1 15.15 12 12 17.9 8.85 12 12 6.1Zm0 4.65a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z"
        />
      </g>
    </svg>
  );
}
