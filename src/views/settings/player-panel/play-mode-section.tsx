import { useSettings, type Settings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { isMobileTauri, isWeb } from "@/lib/platform";
import { RadioOptionCards, SwitchCard } from "../shared";

type BoolKey = {
  [K in keyof Settings]: Settings[K] extends boolean ? K : never;
}[keyof Settings];

export function PlayModePanel() {
  const { settings, update } = useSettings();
  const t = useT();
  const lite = isWeb();
  // A phone has no window to restore and shows its own volume level on swipe.
  const phone = isMobileTauri();

  const mode = settings.seasonSourceLock ? "season" : settings.instantPlay ? "instant" : "manual";
  const selectMode = (id: "instant" | "manual" | "season") => {
    if (id === "season") update({ seasonSourceLock: true });
    else update({ instantPlay: id === "instant", seasonSourceLock: false });
  };

  const allChoices = [
    {
      id: "instant" as const,
      label: t("Instant"),
      sub: t("Hitting Play jumps straight into playback with the best stream VAYRA finds."),
      badge: lite ? "VAYRA Lite" : t("Recommended"),
    },
    {
      id: "manual" as const,
      label: t("Manual picker"),
      sub: t("Hitting Play opens the source list so you can choose quality, debrid, and audio yourself."),
    },
    {
      id: "season" as const,
      label: t("Lock to season server"),
      sub: t("Pick a source once and VAYRA keeps playing the rest of that season from the same release, no re-picking. Works best with a debrid season pack. Skipped for anime."),
    },
  ];
  const choices = lite ? allChoices.filter((choice) => choice.id === "instant") : allChoices;

  const coreSwitches: Array<{ key: BoolKey; id?: string; label: string; sub: string; mt?: boolean }> = [
    {
      key: "rememberLastStream",
      id: "set-remember-last-stream",
      mt: true,
      label: t("Remember last stream"),
      sub: t("When you resume something you were watching, replay the exact stream you last used (same addon and source) instead of opening the picker again. Turn off to always choose fresh."),
    },
    {
      key: "resumePrompt",
      label: t("Ask to resume or start over"),
      sub: t("When you hit Play on something you've partly watched, show a prompt to resume from where you left off or start over. Also covers items synced from Stremio or Trakt."),
    },
    {
      key: "resumePlayback",
      label: t("Resume where you left off"),
      sub: t("Pick up partly-watched episodes and movies at your saved spot. Playback restarts from the beginning at 90% or more. Turn this off to always start from the beginning, handy if you rewatch shows."),
    },
    {
      key: "keepSourceNextEpisode",
      mt: true,
      label: t("Keep same source on next episode"),
      sub: t("When auto-playing the next episode, keep the same release/source you were just watching instead of VAYRA's top-ranked stream. Falls back to the best stream if that source isn't available."),
    },
  ];

  const desktopSwitches: Array<{ key: BoolKey; label: string; sub: string }> = [
    {
      key: "fullscreenRestorePosition",
      label: t("Restore window position after fullscreen"),
      sub: t("When you exit fullscreen, return the window to exactly where it was. Turn off to center it on screen instead."),
    },
    {
      key: "playerVolumeHud",
      label: t("Volume pop-up while watching"),
      sub: t("Show a quick volume overlay when you change volume with the player controls hidden, so keyboard and scroll wheel changes are always visible."),
    },
  ];

  return (
    <div className="flex flex-col gap-2.5">
      <RadioOptionCards value={mode} options={choices} onChange={selectMode} />
      {coreSwitches.map((sw) => (
        <SwitchCard
          key={sw.key}
          id={sw.id}
          label={sw.label}
          sub={sw.sub}
          checked={settings[sw.key]}
          onToggle={() => update({ [sw.key]: !settings[sw.key] })}
          className={sw.mt ? "mt-1 scroll-mt-28" : ""}
        />
      ))}
      {!phone && (
        <>
          {desktopSwitches.map((sw) => (
            <SwitchCard
              key={sw.key}
              label={sw.label}
              sub={sw.sub}
              checked={settings[sw.key]}
              onToggle={() => update({ [sw.key]: !settings[sw.key] })}
              className="mt-1"
            />
          ))}
          {settings.playerVolumeHud && (
            <div className="flex flex-col gap-3 rounded-2xl border border-edge-soft bg-canvas/40 px-5 py-4">
              <div className="flex flex-col gap-1">
                <span className="text-[15px] font-semibold text-ink">{t("Pop-up position")}</span>
                <span className="text-[13px] leading-snug text-ink-muted">
                  {t("Where the volume overlay appears on the video.")}
                </span>
              </div>
              {/* Under the text, scrolling sideways inside the card when narrow. */}
              <div className="-mx-5 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {(
                  [
                    { id: "center", label: t("Center") },
                    { id: "top", label: t("Top") },
                    { id: "top-left", label: t("Top left") },
                    { id: "top-right", label: t("Top right") },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => update({ playerVolumeHudPosition: p.id })}
                    aria-pressed={settings.playerVolumeHudPosition === p.id}
                    className={`h-9 shrink-0 whitespace-nowrap rounded-full px-4 text-[13px] font-semibold transition-colors ${
                      settings.playerVolumeHudPosition === p.id
                        ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                        : "bg-elevated/50 text-ink-muted ring-1 ring-edge-soft/60 hover:bg-elevated hover:text-ink"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
