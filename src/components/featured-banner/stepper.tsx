import { useT } from "@/lib/i18n";

export function Dots({
  count,
  active,
  onJump,
}: {
  count: number;
  active: number;
  onJump: (i: number) => void;
}) {
  const t = useT();
  return (
    <div className="flex justify-center gap-1.5">
      {Array.from({ length: count }).map((_, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onJump(i)}
          aria-label={t("Featured {n}", { n: i + 1 })}
          className={`h-1.5 rounded-full transition-[width,background-color,opacity] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
            i === active ? "w-7 bg-accent" : "w-1.5 bg-ink-subtle/40 hover:bg-ink-muted"
          }`}
        />
      ))}
    </div>
  );
}
