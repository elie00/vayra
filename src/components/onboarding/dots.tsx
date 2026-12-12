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
    <div className="flex items-center gap-2">
      {Array.from({ length: count }).map((_, i) => (
        <button
          key={i}
          onClick={() => onJump(i)}
          aria-label={t("Step {n}", { n: i + 1 })}
          aria-current={i === active ? "step" : undefined}
          className={`h-1.5 rounded-full transition-[width,background-color,opacity] duration-300 focus-visible:ring-2 focus-visible:ring-accent/60 ${
            i === active ? "w-9 bg-accent" : "w-1.5 bg-edge/80 hover:bg-ink-subtle"
          }`}
        />
      ))}
    </div>
  );
}
