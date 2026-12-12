import { ListPlus, Pencil, RotateCcw, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import type { HomeRowCustomization } from "@/lib/home-customization";

const pillClass =
  "flex h-9 items-center gap-1.5 rounded-xl border border-edge/70 bg-surface/90 px-3 text-[12.5px] font-medium text-ink-muted backdrop-blur-md transition-[color,background-color,border-color] duration-150 hover:border-edge hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";

export function CustomizeBar({
  editMode,
  customization,
  onToggleEdit,
  onReset,
  onAddSource,
  availableListRows,
  onAddListRow,
}: {
  editMode: boolean;
  customization: HomeRowCustomization;
  onToggleEdit: () => void;
  onReset: () => void;
  onAddSource?: () => void;
  availableListRows?: { id: string; name: string }[];
  onAddListRow?: (id: string) => void;
}) {
  const t = useT();
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!listMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (listRef.current && !listRef.current.contains(e.target as Node)) setListMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [listMenuOpen]);

  const hasChanges =
    customization.order.length > 0 ||
    customization.hidden.length > 0 ||
    Object.keys(customization.renamed).length > 0;
  const canAddList = editMode && !!onAddListRow && (availableListRows?.length ?? 0) > 0;

  return (
    <div className="flex items-center justify-end gap-2">
      {editMode && hasChanges && (
        <button onClick={onReset} className={pillClass}>
          <RotateCcw size={12} strokeWidth={2.2} />
          {t("Reset")}
        </button>
      )}
      {canAddList && (
        <div ref={listRef} className="relative">
          <button onClick={() => setListMenuOpen((v) => !v)} className={pillClass}>
            <ListPlus size={12} strokeWidth={2.2} />
            {t("Add from lists")}
          </button>
          {listMenuOpen && (
            <div className="absolute bottom-full end-0 mb-1.5 max-h-60 w-52 overflow-y-auto rounded-lg border border-edge/70 bg-elevated/95 p-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.75)] backdrop-blur-md">
              {availableListRows!.map((l) => (
                <button
                  key={l.id}
                  onClick={() => {
                    onAddListRow!(l.id);
                    setListMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-[12.5px] text-ink-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <ListPlus size={13} className="shrink-0 text-accent" />
                  <span className="truncate">{l.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {editMode && onAddSource && (
        <button onClick={onAddSource} className={pillClass}>
          <Plus size={12} strokeWidth={2.2} />
          {t("Add Source")}
        </button>
      )}
      <button
        type="button"
        onClick={onToggleEdit}
        className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12.5px] backdrop-blur-md transition-[color,background-color,border-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
          editMode
            ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
            : "border border-edge/70 bg-surface/90 font-medium text-ink-muted hover:border-edge hover:bg-elevated hover:text-ink"
        }`}
      >
        <Pencil size={12} strokeWidth={2.4} className={editMode ? "text-accent" : undefined} />
        {editMode ? t("Done editing") : t("Customize home")}
      </button>
    </div>
  );
}
