export function RowSkeleton() {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="h-5 w-44 animate-pulse rounded-md bg-ink/[0.08]" />
      <div className="flex gap-5 overflow-hidden">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex w-[148px] shrink-0 flex-col gap-2.5">
            <div className="aspect-[2/3] animate-pulse rounded-xl border border-edge-soft/40 bg-elevated/70" />
            <div className="h-3 w-3/5 animate-pulse rounded bg-ink/[0.07]" />
            <div className="h-3 w-2/5 animate-pulse rounded bg-ink/[0.05]" />
          </div>
        ))}
      </div>
    </div>
  );
}
