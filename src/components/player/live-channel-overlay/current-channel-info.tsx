import { useMemo, useState } from "react";
import { Tv } from "lucide-react";
import type { Meta } from "@/lib/cinemeta";
import { isHydratableChannel } from "@/lib/iptv/channel-hydration";
import { useFavorites } from "@/lib/iptv/favorites";
import { useChannelHydration } from "@/views/live/hooks/use-channel-hydration";
import { formatTimeLabel } from "@/views/live/guide/guide-utils";
import { FavoriteButton } from "@/views/live/favorite-button";
import { HoverTooltip } from "@/components/hover-tooltip";
import type { EpgProgram, IptvChannel } from "@/lib/iptv/types";
import { useT } from "@/lib/i18n";

export function CurrentChannelInfo({
  channel,
  current,
  now,
}: {
  channel: IptvChannel | null;
  current: EpgProgram | null;
  now: number;
}) {
  const hydrationNames = useMemo(() => {
    if (!channel) return [];
    if (!isHydratableChannel(channel)) return [];
    return [channel.name];
  }, [channel]);
  const hydrations = useChannelHydration(hydrationNames);
  const hydrated = channel ? hydrations.get(channel.name) ?? null : null;
  if (!channel) return null;
  return (
    <div className="flex h-[140px] w-full overflow-hidden rounded-2xl border border-white/12 bg-[#0e1a26]/90 text-white backdrop-blur-xl">
      <Backdrop hydrated={hydrated} logo={channel.logo} />
      <div className="relative flex min-w-0 flex-1 items-center gap-5 px-5 py-4">
        <ChannelLogo channel={channel} hydrated={hydrated} />
        <Body channel={channel} current={current} hydrated={hydrated} now={now} />
      </div>
    </div>
  );
}

function Backdrop({
  hydrated,
  logo,
}: {
  hydrated: Meta | null;
  logo: string | null;
}) {
  const [errored, setErrored] = useState(false);
  const url = hydrated?.background || hydrated?.poster || logo;
  if (!url || errored) {
    return (
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#182b3e]/55 to-[#0c141b]/95" />
    );
  }
  return (
    <>
      <img
        src={url}
        alt=""
        draggable={false}
        onError={() => setErrored(true)}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0c141b]/90 via-[#111f2c]/75 to-[#0c141b]/95" />
    </>
  );
}

function ChannelLogo({
  channel,
  hydrated,
}: {
  channel: IptvChannel;
  hydrated: Meta | null;
}) {
  const [errored, setErrored] = useState(false);
  const url = hydrated?.poster || channel.logo;
  if (!url || errored) {
    return (
      <div className="flex h-[108px] w-[80px] shrink-0 items-center justify-center rounded-xl bg-white/[0.08] text-white/50">
        <Tv size={24} strokeWidth={1.7} />
      </div>
    );
  }
  const isPoster = !!hydrated?.poster;
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/[0.08] ${
        isPoster ? "h-[108px] w-[80px]" : "h-[88px] w-[88px] p-3"
      }`}
    >
      <img
        src={url}
        alt=""
        draggable={false}
        onError={() => setErrored(true)}
        className={isPoster ? "h-full w-full object-cover" : "max-h-full max-w-full object-contain"}
      />
    </div>
  );
}

function Body({
  channel,
  current,
  hydrated,
  now,
}: {
  channel: IptvChannel;
  current: EpgProgram | null;
  hydrated: Meta | null;
  now: number;
}) {
  const t = useT();
  const title = hydrated?.name?.trim() || channel.name;
  const description = current?.description || hydrated?.description || null;
  const progress =
    current && now && current.endMs > current.startMs
      ? Math.max(0, Math.min(1, (now - current.startMs) / (current.endMs - current.startMs)))
      : null;
  const remainingMin =
    current && now ? Math.max(0, Math.round((current.endMs - now) / 60_000)) : null;
  const favorites = useFavorites();
  const isFav = favorites.has(channel.id);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <span className="flex h-5 items-center gap-1 rounded-full bg-danger px-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white">
          <span className="h-1.5 w-1.5 rounded-full bg-white" />
          {t("Live")}
        </span>
        {channel.group && (
          <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/55">
            {channel.group}
          </span>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <HoverTooltip label={title} sublabel={channel.group} className="min-w-0">
          <h2 className="truncate text-[20px] font-semibold leading-tight text-white">{title}</h2>
        </HoverTooltip>
        <FavoriteButton
          active={isFav}
          onToggle={() => favorites.toggle(channel)}
          size={16}
          variant="inline"
        />
      </div>
      {current ? (
        <>
          <div className="flex items-center gap-2 text-[13px] text-white/70">
            <span className="truncate font-medium text-white">{current.title}</span>
            <span className="text-white/45">·</span>
            <span className="tabular-nums">
              {formatTimeLabel(current.startMs)} – {formatTimeLabel(current.endMs)}
            </span>
            {remainingMin != null && (
              <>
                <span className="text-white/45">·</span>
                <span className="tabular-nums">{t("{m}m left", { m: remainingMin })}</span>
              </>
            )}
          </div>
          {description && (
            <p className="truncate text-[12.5px] text-white/65">{description}</p>
          )}
          {progress != null && (
            <div className="mt-1 h-[3px] w-full max-w-[280px] overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full bg-danger"
                style={{ width: `${progress * 100}%` }}
              />
            </div>
          )}
        </>
      ) : description ? (
        <p className="truncate text-[12.5px] text-white/65">{description}</p>
      ) : (
        <p className="text-[12.5px] text-white/50">{t("No program info available")}</p>
      )}
    </div>
  );
}
