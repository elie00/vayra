import { ChevronRight } from "lucide-react";
import { AwardLogo, laurelColorFor } from "@/components/icons/award-logo";
import { Laurel } from "@/components/icons/laurel";
import { useT } from "@/lib/i18n";
import { isMobileTauri } from "@/lib/platform";
import type { AwardType } from "@/lib/providers/wikidata";
import { useView } from "@/lib/view";
import { Row } from "./row";

const AWARDS: Array<{ type: AwardType; name: string; sub: string }> = [
  { type: "oscar", name: "Academy Awards", sub: "Best Picture and beyond" },
  { type: "golden_globe", name: "Golden Globes", sub: "Film and television" },
  { type: "bafta", name: "BAFTA", sub: "The British Academy" },
  { type: "emmy", name: "Emmys", sub: "Television's finest" },
  { type: "sag", name: "SAG Awards", sub: "Chosen by actors" },
  { type: "critics_choice", name: "Critics' Choice", sub: "The critics' cut" },
  { type: "cannes", name: "Cannes", sub: "Palme d'Or" },
  { type: "venice", name: "Venice", sub: "Golden Lion" },
  { type: "berlin", name: "Berlinale", sub: "Golden Bear" },
];

export function AwardTiles() {
  const t = useT();
  return (
    <Row
      title={t("Browse by Award")}
      min={isMobileTauri() ? 220 : 272}
      shape="tile"
      arrowsAlways
      scrollKey="discover:awards"
      alwaysActive
    >
      {AWARDS.map((a) => (
        <AwardTile key={a.type} type={a.type} name={a.name} sub={a.sub} />
      ))}
    </Row>
  );
}

function AwardTile({ type, name, sub }: { type: AwardType; name: string; sub: string }) {
  const { openAward } = useView();
  const t = useT();
  const tint = laurelColorFor(type);
  return (
    <button
      type="button"
      onClick={() => openAward(type)}
      className="group/tile relative aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-xl bg-gradient-to-br from-[#142334] via-[#0e1a26] to-[#0c141b] text-start shadow-[0_14px_32px_-18px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.08)] ring-1 ring-inset ring-white/[0.08] transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:ring-white/[0.18] hover:shadow-[0_22px_44px_-16px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-80 transition-opacity duration-300 group-hover/tile:opacity-100 motion-reduce:transition-none"
        style={{
          background: `radial-gradient(ellipse 68% 58% at 50% 34%, oklch(from ${tint} 0.68 calc(c * 0.85) h / 0.24), transparent 72%)`,
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: "radial-gradient(ellipse 60% 35% at 50% 0%, rgba(255,255,255,0.07), transparent 70%)",
        }}
      />
      <div
        className="absolute inset-x-0 top-0 flex h-[60%] items-center justify-center"
        style={{ color: tint }}
      >
        <span className="opacity-95 drop-shadow-[0_4px_24px_rgba(0,0,0,0.45)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/tile:scale-[1.06] motion-reduce:transition-none motion-reduce:group-hover/tile:scale-100">
          <Laurel size={84}>
            <AwardLogo type={type} size={28} />
          </Laurel>
        </span>
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[56%] bg-gradient-to-t from-[#0c141b]/95 via-[#0c141b]/45 to-transparent"
      />
      <div className="absolute inset-x-4 bottom-3.5 z-10 flex flex-col gap-1 max-sm:inset-x-3 max-sm:bottom-2.5">
        <div className="flex items-end justify-between gap-2.5">
          <h3 className="min-w-0 flex-1 truncate font-display text-[19px] font-semibold leading-[1.15] tracking-[-0.022em] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.75)] max-sm:text-[15.5px]">
            {t(name)}
          </h3>
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.1] text-white/80 ring-1 ring-inset ring-white/[0.12] backdrop-blur-md transition-[background-color,color,transform] duration-200 group-hover/tile:translate-x-0.5 group-hover/tile:bg-white/[0.18] group-hover/tile:text-white motion-reduce:transition-none motion-reduce:group-hover/tile:translate-x-0"
            aria-hidden
          >
            <ChevronRight size={13} strokeWidth={2.4} className="dir-icon" />
          </span>
        </div>
        <span className="truncate text-[12px] font-medium text-white/68 max-sm:text-[11px]">
          {t(sub)}
        </span>
      </div>
    </button>
  );
}
