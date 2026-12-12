export function Pill({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/80 px-2.5 text-[12.5px] font-medium text-ink-muted backdrop-blur-md transition-[color,background-color,border-color] duration-150 hover:border-edge hover:bg-elevated hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        {children}
      </button>
    );
  }
  return (
    <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/80 px-2.5 text-[12.5px] font-medium text-ink-muted backdrop-blur-md">
      {children}
    </span>
  );
}
