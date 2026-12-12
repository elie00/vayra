import type { LocalEntry } from "@/lib/local-library";

export type LocalCardProps = {
  selectMode: boolean;
  selected: Set<string>;
  onToggleSelect: (ids: string[]) => void;
  onFixMatch: (entries: LocalEntry | LocalEntry[]) => void;
  onExport: (entries: LocalEntry | LocalEntry[]) => void;
  onOpenDetail: (entry: LocalEntry) => void;
};

export function CardIconButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={title}
      title={title}
      className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0e1a26]/88 text-white opacity-0 shadow-[0_2px_8px_rgba(0,0,0,0.4)] ring-1 ring-white/15 backdrop-blur-sm transition-[background-color,border-color,color,opacity,box-shadow] duration-200 hover:bg-[#182b3e] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 group-hover:opacity-100 group-focus-within:opacity-100"
    >
      {children}
    </button>
  );
}
