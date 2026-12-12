import { useState } from "react";
import { Play, Tv } from "lucide-react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import type { IptvChannel } from "@/lib/iptv/types";
import { channelNumber, fmtLeft } from "./now-format";
import type { NowItem } from "./use-live-home";

export function NowCard({
  item,
  hydrated,
  onPlay,
}: {
  item: NowItem;
  hydrated?: Meta | null;
  onPlay: (ch: IptvChannel) => void;
}) {
  const t = useT();
  const { channel, current, progress } = item;
  const [artErr, setArtErr] = useState(false);
  const [logoErr, setLogoErr] = useState(false);
  const backdrop = hydrated?.background || current?.iconUrl || null;
  const art = backdrop && !artErr ? backdrop : null;
  const logo = channel.logo && !logoErr ? channel.logo : null;
  const chno = channelNumber(channel.attrs);
  const left = current ? fmtLeft(current.endMs, Date.now(), t) : null;

  return (
    <button
      type="button"
      data-art={backdrop || channel.logo || ""}
      onClick={() => onPlay(channel)}
      aria-label={t("Play {name}", { name: channel.name })}
      className="group/now relative flex aspect-[16/9] w-full flex-col justify-end overflow-hidden rounded-lg border border-edge/70 bg-elevated text-start transition-[background-color,border-color,color,opacity,box-shadow] duration-200 hover:border-accent/45 hover:shadow-[0_10px_30px_-12px_rgba(0,0,0,0.6)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      {art ? (
        <img
          src={art}
          alt=""
          draggable={false}
          loading="lazy"
          onError={() => setArtErr(true)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover/now:scale-[1.04]"
        />
      ) : logo ? (
        <div className="absolute inset-0 flex items-center justify-center bg-surface/70 p-7">
          <img
            src={logo}
            alt=""
            draggable={false}
            loading="lazy"
            onError={() => setLogoErr(true)}
            className="max-h-[64%] max-w-[78%] object-contain transition-transform duration-300 group-hover/now:scale-[1.05]"
          />
        </div>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-surface/70 text-ink-subtle">
          <Tv size={34} strokeWidth={1.5} />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-[#0c141b]/92 via-[#0c141b]/45 to-transparent" />

      <span className="absolute start-3 top-3 flex h-[22px] items-center gap-1.5 rounded-full bg-[#0e1a26]/88 px-2.5 text-[10.5px] font-bold uppercase tracking-[0.16em] text-white ring-1 ring-white/15 backdrop-blur-sm">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-danger" />
        {t("Live")}
      </span>
      <span className="absolute end-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0c141b] opacity-0 shadow-[0_4px_14px_rgba(0,0,0,0.45)] transition-[background-color,border-color,color,opacity,box-shadow] duration-200 group-hover/now:opacity-100">
        <Play size={15} fill="currentColor" />
      </span>

      <div className="relative z-10 flex flex-col gap-1 p-3.5">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-white/75">
          {chno && <span className="tabular-nums text-white/60">{chno}</span>}
          {art && logo && (
            <img
              src={logo}
              alt=""
              draggable={false}
              onError={() => setLogoErr(true)}
              className="h-4 w-auto max-w-[52px] object-contain"
            />
          )}
          <span className="truncate">{channel.name}</span>
        </div>
        <div dir="auto" className="truncate text-[14.5px] font-semibold leading-tight text-white">
          {current?.title || hydrated?.name || channel.group || t("Live channel")}
        </div>
        {progress != null && (
          <div className="mt-1 flex items-center gap-2">
            <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-black/55">
              <div
                className="h-full rounded-full bg-danger"
                style={{ width: `${progress * 100}%` }}
              />
            </div>
            {left && <span className="shrink-0 text-[10.5px] font-medium text-white/65">{left}</span>}
          </div>
        )}
      </div>
    </button>
  );
}
