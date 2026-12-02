import { Check, ExternalLink, Link2, LogOut, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { useProfiles } from "@/lib/profiles";
import { useSettings, type Settings } from "@/lib/settings";
import { openUrl } from "@/lib/window";
import { ToggleRow } from "./shared";

type TranslateFn = (key: string, vars?: Record<string, string | number>) => string;

/** Shared session age formatter for OAuth tracker panels. */
export function trackerSessionAge(
  t: TranslateFn,
  createdAt?: number,
  unit: "seconds" | "ms" = "ms",
): string {
  if (!createdAt) return "";
  const createdMs = unit === "seconds" ? createdAt * 1000 : createdAt;
  const days = Math.floor((Date.now() - createdMs) / 86_400_000);
  if (days < 1) return t("today");
  if (days < 30) return days === 1 ? t("{n} day ago", { n: days }) : t("{n} days ago", { n: days });
  const months = Math.floor(days / 30);
  return months === 1 ? t("{n} month ago", { n: months }) : t("{n} months ago", { n: months });
}

/** Syncs a tracker's avatar to the user's VAYRA profile & settings when enabled. */
export function useTrackerAvatarSync(
  isConnected: boolean,
  settingKey: "useTraktAvatar" | "useMalAvatar" | "useSimklAvatar",
  fetchAvatar: () => Promise<string | null>,
) {
  const { settings, update } = useSettings();
  const { activeProfile, updateProfile } = useProfiles();
  const [avatar, setAvatar] = useState<string | null>(null);
  const enabled = settings[settingKey];

  useEffect(() => {
    if (!isConnected) {
      setAvatar(null);
      return;
    }
    let live = true;
    fetchAvatar().then((url) => {
      if (live) setAvatar(url);
    });
    return () => {
      live = false;
    };
  }, [isConnected, fetchAvatar]);

  const pushAvatar = useCallback(
    (url: string | null) => {
      update({ harborAvatar: url });
      if (activeProfile) updateProfile(activeProfile.id, { avatar: url });
    },
    [activeProfile, update, updateProfile],
  );

  useEffect(() => {
    if (enabled && avatar && settings.harborAvatar !== avatar) {
      pushAvatar(avatar);
    }
  }, [enabled, avatar, settings.harborAvatar, pushAvatar]);

  const toggleAvatar = (on: boolean) => {
    if (on) {
      if (avatar) pushAvatar(avatar);
      update({ [settingKey]: true } as Partial<Settings>);
    } else {
      update({ [settingKey]: false } as Partial<Settings>);
      if (settings.harborAvatar === avatar) pushAvatar(null);
    }
  };

  const clearOnDisconnect = () => {
    if (enabled && settings.harborAvatar === avatar) pushAvatar(null);
    update({ [settingKey]: false } as Partial<Settings>);
  };

  return { avatar, toggleAvatar, clearOnDisconnect };
}

export function TrackerConnectCard({
  heading,
  description,
  connectLabel,
  aboutLabel,
  aboutUrl,
  onConnect,
  extra,
}: {
  heading: string;
  description: string;
  connectLabel: string;
  aboutLabel: string;
  aboutUrl: string;
  onConnect: () => void;
  extra?: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-edge-soft bg-elevated/40 p-7">
      <div className="flex flex-col gap-2">
        <h2 className="text-[19px] font-medium tracking-tight text-ink">{heading}</h2>
        <p className="text-[13.5px] leading-relaxed text-ink-muted">{description}</p>
      </div>
      {extra}
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={onConnect}
          className="flex h-11 items-center whitespace-nowrap gap-2.5 rounded-xl bg-ink px-5 text-[13.5px] font-semibold text-canvas transition-transform hover:scale-[1.02] active:scale-[0.97]"
        >
          <Link2 size={15} strokeWidth={2.2} />
          {connectLabel}
        </button>
        <button
          onClick={() => openUrl(aboutUrl)}
          className="flex h-11 items-center whitespace-nowrap gap-2 rounded-xl border border-edge-soft px-4 text-[13.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:text-ink"
        >
          {aboutLabel}
          <ExternalLink size={13} strokeWidth={2.2} />
        </button>
      </div>
    </section>
  );
}

export function TrackerProfileRow({
  avatar,
  displayName,
  subtitle,
  profileUrl,
}: {
  avatar: string | null;
  displayName: string;
  subtitle: string;
  profileUrl: string | null;
}) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-edge-soft bg-canvas/40 px-4 py-3">
      <div className="flex items-center gap-3">
        {avatar ? (
          <img
            src={avatar}
            alt=""
            draggable={false}
            className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-edge"
          />
        ) : (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-400/12 ring-1 ring-emerald-400/30 text-emerald-300">
            <Check size={16} strokeWidth={2.4} />
          </span>
        )}
        <div className="flex flex-col gap-0.5">
          <span className="text-[14px] font-medium text-ink">{displayName}</span>
          <span className="text-[12px] text-ink-subtle">{subtitle}</span>
        </div>
      </div>
      {profileUrl && (
        <button
          onClick={() => openUrl(profileUrl)}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-edge-soft px-3 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:text-ink"
        >
          {t("Open profile")}
          <ExternalLink size={11} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}

export function TrackerAvatarToggle({
  avatar,
  label,
  sub,
  value,
  onChange,
}: {
  avatar: string;
  label: string;
  sub: string;
  value: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <ToggleRow
      label={label}
      sub={sub}
      value={value}
      onChange={onChange}
      leading={<img src={avatar} alt="" draggable={false} className="h-9 w-9 rounded-full object-cover" />}
    />
  );
}

export function TrackerDisconnectRow({
  triggerLabel,
  confirmPrompt,
  onDisconnect,
}: {
  triggerLabel: string;
  confirmPrompt: string;
  onDisconnect: () => void;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button
        onClick={() => setConfirming(true)}
        className="flex items-center gap-2 self-start rounded-lg px-2 py-1.5 text-[12.5px] font-medium text-ink-subtle transition-colors hover:text-red-300"
      >
        <Trash2 size={12} />
        {triggerLabel}
      </button>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-red-400/30 bg-red-400/5 p-3">
      <span className="text-[12.5px] text-red-200">{confirmPrompt}</span>
      <div className="flex items-center gap-2">
        <button
          onClick={() => setConfirming(false)}
          className="rounded-md px-2.5 py-1 text-[12px] text-ink-muted hover:text-ink"
        >
          {t("Cancel")}
        </button>
        <button
          onClick={() => {
            onDisconnect();
            setConfirming(false);
          }}
          className="flex items-center gap-1.5 rounded-md bg-red-400/20 px-3 py-1 text-[12px] font-semibold text-red-200 hover:bg-red-400/30"
        >
          <LogOut size={11} strokeWidth={2.4} />
          {t("Disconnect")}
        </button>
      </div>
    </div>
  );
}
