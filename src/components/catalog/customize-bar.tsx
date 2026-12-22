import { Check, Pencil, RotateCcw } from "lucide-react";
import { useT } from "@/lib/i18n";

type Props = {
  editMode: boolean;
  hasChanges: boolean;
  onToggleEdit: () => void;
  onReset: () => void;
  kids?: boolean;
};

function BarButtons({ editMode, hasChanges, onToggleEdit, onReset, kids }: Props) {
  const t = useT();
  return (
    <>
      {editMode && hasChanges && (
        kids ? (
          <button
            onClick={onReset}
            className="flex h-12 items-center gap-2 rounded-full bg-info px-5 text-[15px] font-extrabold text-[#0e3a43] shadow-[0_8px_20px_-8px_rgba(75,157,255,0.45)] transition-transform hover:scale-105 active:scale-95"
          >
            <RotateCcw size={20} strokeWidth={2.6} />
            {t("Undo All")}
          </button>
        ) : (
          <button
            type="button"
            onClick={onReset}
            className="flex h-9 items-center gap-1.5 rounded-full border border-ink/[0.1] bg-ink/[0.05] px-3.5 text-[12.5px] font-medium text-ink-muted backdrop-blur-md transition-[color,background-color,border-color] duration-150 hover:border-ink/[0.18] hover:bg-ink/[0.1] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <RotateCcw size={12} strokeWidth={2.2} />
            {t("Reset")}
          </button>
        )
      )}
      {kids ? (
        editMode ? (
          <button
            onClick={onToggleEdit}
            className="flex h-12 items-center gap-2 rounded-full bg-[#1f8f88] px-6 text-[16px] font-extrabold text-white shadow-[0_8px_22px_-10px_rgba(20,90,90,0.6)] transition-transform hover:scale-105 active:scale-95"
          >
            <Check size={22} strokeWidth={2.8} />
            {t("All Done")}
          </button>
        ) : (
          <button
            onClick={onToggleEdit}
            className="relative inline-flex transition-transform duration-200 hover:scale-[1.05] active:scale-[0.96]"
          >
            <img
              src="/kids/buttonkids2.svg"
              alt=""
              draggable={false}
              className="block h-10 w-auto select-none"
            />
            <span className="absolute inset-0 flex items-center justify-center gap-1.5 pe-1 text-[13px] font-semibold text-[#36254d]">
              <Pencil size={14} strokeWidth={2.6} />
              {t("Customize page")}
            </span>
          </button>
        )
      ) : (
        <button
          type="button"
          onClick={onToggleEdit}
          className={`flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] backdrop-blur-md transition-[color,background-color,border-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
            editMode
              ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
              : "border border-ink/[0.1] bg-ink/[0.05] font-medium text-ink-muted hover:border-ink/[0.18] hover:bg-ink/[0.1] hover:text-ink"
          }`}
        >
          <Pencil size={12} strokeWidth={2.4} className={editMode ? "text-accent" : undefined} />
          {editMode ? t("Done editing") : t("Customize page")}
        </button>
      )}
    </>
  );
}

export function CatalogCustomizeBar(props: Props) {
  return (
    <>
      <div className="flex items-center justify-end gap-2">
        <BarButtons {...props} />
      </div>
      {props.editMode && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-ink/[0.12] bg-elevated/92 px-3 py-2 shadow-[0_18px_44px_-14px_rgba(0,0,0,0.8)] backdrop-blur-xl">
            <BarButtons {...props} />
          </div>
        </div>
      )}
    </>
  );
}
