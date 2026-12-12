import { Check } from "lucide-react";
import { FONT_PAIRS, type FontPairId } from "@/lib/theme";
import { CustomFontTiles } from "./custom-font-tiles";
import { useT } from "@/lib/i18n";

export function FontGrid({
  pairValue,
  customValue,
  onPickPair,
  onPickCustom,
}: {
  pairValue: FontPairId;
  customValue: string | null;
  onPickPair: (id: FontPairId) => void;
  onPickCustom: (id: string) => void;
}) {
  const t = useT();
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {Object.values(FONT_PAIRS).map((p) => {
        const active = p.id === pairValue && !customValue;
        return (
          <button
            key={p.id}
            type="button"
            aria-pressed={active}
            onClick={() => onPickPair(p.id)}
            className={`flex flex-col gap-3 rounded-2xl border p-5 text-start transition-colors ${
              active ? "border-accent/60 bg-accent/10" : "border-edge-soft bg-elevated/15 hover:border-edge"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold text-ink">{t(p.name)}</span>
              {active && (
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-canvas">
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <span
                className="text-[28px] font-semibold leading-[1.1] tracking-[-0.02em] text-ink"
                style={{ fontFamily: p.display }}
              >
                VAYRA
              </span>
              <span className="text-[13px] leading-[1.45] text-ink-muted" style={{ fontFamily: p.sans }}>
                {t("The quick brown fox jumps over the lazy dog")}
              </span>
            </div>
            <p className="text-[12px] leading-[1.45] text-ink-subtle">{t(p.blurb)}</p>
          </button>
        );
      })}

      <CustomFontTiles
        activeId={customValue}
        onSelect={onPickCustom}
        onClear={() => onPickPair(pairValue)}
      />
    </div>
  );
}
