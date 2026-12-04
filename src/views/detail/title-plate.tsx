import { useCallback, useEffect, useRef, useState } from "react";

function LogoLayer({
  url,
  title,
  onReady,
  onFailed,
}: {
  url: string;
  title: string;
  onReady: () => void;
  onFailed: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const firedRef = useRef(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const done = useCallback(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    setLoaded(true);
    onReadyRef.current();
  }, []);

  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) done();
  }, [done, url]);

  return (
    <img
      ref={imgRef}
      src={url}
      alt={title}
      decoding="async"
      onLoad={done}
      onError={onFailed}
      className={`absolute bottom-0 start-0 max-h-[112px] w-auto max-w-[420px] object-contain object-left rtl:object-right drop-shadow-[0_8px_28px_rgba(0,0,0,0.55)] transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`}
    />
  );
}

export function TitlePlate({ title, logo }: { title: string; logo?: string; loading?: boolean }) {
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const active = logo && !failed.has(logo) ? logo : undefined;
  const [layers, setLayers] = useState<{ id: number; url: string; ready?: boolean }[]>([]);
  const nextId = useRef(0);

  useEffect(() => {
    if (!active) {
      setLayers((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    setLayers((prev) =>
      prev[prev.length - 1]?.url === active ? prev : [...prev, { id: nextId.current++, url: active, ready: false }],
    );
  }, [active]);

  const settle = (id: number) =>
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === id);
      if (idx < 0 || (idx === 0 && prev[idx].ready)) return prev;
      const sliced = idx > 0 ? prev.slice(idx) : prev;
      return sliced.map((l) => (l.id === id ? { ...l, ready: true } : l));
    });

  const hasReadyLogo = layers.some((l) => l.ready);

  return (
    <div className="relative flex min-h-[108px] flex-col justify-end">
      <h1
        className={`font-display text-[clamp(38px,4.4vw,64px)] font-semibold leading-[1.03] tracking-[-0.03em] text-ink transition-opacity duration-300 ${hasReadyLogo ? "opacity-0" : "opacity-100"}`}
      >
        {title}
      </h1>
      {layers.map((l) => (
        <LogoLayer
          key={l.id}
          url={l.url}
          title={title}
          onReady={() => settle(l.id)}
          onFailed={() => {
            setFailed((s) => new Set(s).add(l.url));
            setLayers((prev) => prev.filter((x) => x.id !== l.id));
          }}
        />
      ))}
    </div>
  );
}
