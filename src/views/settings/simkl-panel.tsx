import { useState } from "react";
import { SimklDeviceModal } from "@/components/simkl/simkl-device-modal";
import { clearCalendarSourceCache } from "@/lib/calendar-sources";
import { useT } from "@/lib/i18n";
import { useSettings, type Settings } from "@/lib/settings";
import { clearAnimeGroupingCache } from "@/lib/simkl/anime-grouping";
import { clearCalendarCache } from "@/lib/simkl/calendar";
import { clearHomeRailsCache } from "@/lib/simkl/home-rails";
import { fetchSimklAvatar } from "@/lib/simkl/profile";
import { useSimkl } from "@/lib/simkl/provider";
import { Section, ToggleList, ToggleRow } from "./shared";
import {
  TrackerAvatarToggle,
  TrackerConnectCard,
  TrackerDisconnectRow,
  TrackerProfileRow,
  useTrackerAvatarSync,
} from "./tracker-panel-kit";

type GranularFilters = Settings["simklGranularFilters"];

export function SimklPanel() {
  const t = useT();
  const { isConnected, username, disconnect } = useSimkl();
  const { settings, update } = useSettings();
  const [modalOpen, setModalOpen] = useState(false);
  const { avatar: simklAvatar, toggleAvatar, clearOnDisconnect } = useTrackerAvatarSync(
    isConnected,
    "useSimklAvatar",
    fetchSimklAvatar,
  );

  const setGranular = <K extends keyof GranularFilters>(
    group: K,
    field: keyof GranularFilters[K],
    val: boolean,
  ) => {
    update({
      simklGranularFilters: {
        ...settings.simklGranularFilters,
        [group]: { ...settings.simklGranularFilters[group], [field]: val },
      },
    });
  };

  return (
    <>
      {!isConnected ? (
        <TrackerConnectCard
          heading={t("Connect your Simkl account")}
          description={t("Sync and track movies, shows, and anime across everything you use. VAYRA marks what you finish as watched on Simkl and keeps your plan-to-watch list in step. Free at simkl.com.")}
          connectLabel={t("Connect Simkl")}
          aboutLabel={t("About Simkl")}
          aboutUrl="https://simkl.com"
          onConnect={() => setModalOpen(true)}
        />
      ) : (
        <>
          <Section
            title={t("Connected")}
            subtitle={t("VAYRA will mark what you finish as watched on Simkl and sync your plan-to-watch list.")}
          >
            <TrackerProfileRow
              avatar={simklAvatar}
              displayName={username || t("Connected")}
              subtitle={t("Authorized on this device")}
              profileUrl={username ? `https://simkl.com/${encodeURIComponent(username)}` : null}
            />
            {simklAvatar && (
              <TrackerAvatarToggle
                avatar={simklAvatar}
                label={t("Use my Simkl avatar as my VAYRA avatar")}
                sub={t("Wear your Simkl profile picture across VAYRA instead of the default.")}
                value={settings.useSimklAvatar}
                onChange={toggleAvatar}
              />
            )}
            <ToggleList
              items={[
                {
                  key: "simklHomeRailsEnabled",
                  label: t("Show Simkl rails on Home"),
                  sub: t("Display your Watching, Plan to Watch, Up Next, and Trending rows on the home screen."),
                  value: settings.simklHomeRailsEnabled,
                  onChange: (val) => update({ simklHomeRailsEnabled: val }),
                },
                {
                  key: "simklUpNextRailEnabled",
                  label: t("Show Up Next on Simkl rail"),
                  sub: t("Display upcoming episodes from your watching and plan-to-watch lists."),
                  value: settings.simklUpNextRailEnabled,
                  onChange: (val) => update({ simklUpNextRailEnabled: val }),
                },
                {
                  key: "simklTrendingRailEnabled",
                  label: t("Show Simkl Trending Today rail"),
                  sub: t("Display today's trending movies, TV shows, and anime from Simkl."),
                  value: settings.simklTrendingRailEnabled,
                  onChange: (val) => update({ simklTrendingRailEnabled: val }),
                },
                {
                  key: "simklScrobbleEnabled",
                  label: t("Scrobble to SIMKL"),
                  sub: t("Automatically track what you are playing and save watch progress in real-time."),
                  value: settings.simklScrobbleEnabled,
                  onChange: (val) => update({ simklScrobbleEnabled: val }),
                },
                {
                  key: "simklShowCommunityRatings",
                  label: t("Display SIMKL Community Ratings"),
                  sub: t("Display SIMKL community score badge on details pages."),
                  value: settings.simklShowCommunityRatings,
                  onChange: (val) => update({ simklShowCommunityRatings: val }),
                },
                {
                  key: "simklEnableUserRatings",
                  label: t("Enable User Ratings"),
                  sub: t("Allow rating movies, shows, and anime directly using the star picker."),
                  value: settings.simklEnableUserRatings,
                  onChange: (val) => update({ simklEnableUserRatings: val }),
                },
              ]}
            />
            <div className="flex flex-col gap-1.5 pt-1">
              <p className="text-[13px] font-medium text-ink">{t("Anime Title Language")}</p>
              <p className="text-[12px] leading-relaxed text-ink-subtle">
                {t("Preferred language for anime titles displayed on poster cards.")}
              </p>
              <select
                value={settings.simklAnimeTitleLanguage}
                onChange={(e) => update({ simklAnimeTitleLanguage: e.target.value as "english" | "romaji" | "native" })}
                className="h-11 w-full max-w-[340px] rounded-xl border border-edge-soft bg-canvas/40 px-3.5 text-[13.5px] text-ink outline-none transition-colors hover:border-edge focus:border-accent cursor-pointer"
              >
                <option value="english" className="bg-elevated text-ink">{t("English")}</option>
                <option value="romaji" className="bg-elevated text-ink">{t("Romaji")}</option>
                <option value="native" className="bg-elevated text-ink">{t("Native/Japanese")}</option>
              </select>
            </div>
            <TrackerDisconnectRow
              triggerLabel={t("Disconnect from Simkl")}
              confirmPrompt={t("Disconnect Simkl? Syncing will stop until you reconnect.")}
              onDisconnect={() => {
                clearOnDisconnect();
                update({
                  simklScrobbleEnabled: true,
                  simklShowCommunityRatings: true,
                  simklEnableUserRatings: true,
                  simklHomeRailsEnabled: false,
                  simklUpNextRailEnabled: false,
                  simklTrendingRailEnabled: false,
                  showSimklBadge: true,
                  simklAnimeTitleLanguage: "english",
                  simklGranularFilters: {
                    movies: { plantowatch: true },
                    shows: { watching: true, plantowatch: true },
                    anime: { watching: true, plantowatch: true },
                  },
                });
                clearCalendarCache();
                clearHomeRailsCache();
                clearCalendarSourceCache();
                clearAnimeGroupingCache();
                disconnect();
              }}
            />
          </Section>

          <Section
            title={t("Home Rail Settings")}
            subtitle={t("Choose which Simkl rails appear on your home screen.")}
          >
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-2 rounded-xl border border-edge-soft/60 bg-canvas/30 p-4">
                <h3 className="text-[14px] font-bold text-ink">{t("Movies")}</h3>
                <ToggleRow
                  label={t("Plan to Watch")}
                  value={settings.simklGranularFilters.movies.plantowatch}
                  onChange={(val) => setGranular("movies", "plantowatch", val)}
                />
              </div>
              {(
                [
                  { key: "shows" as const, heading: t("TV Shows") },
                  { key: "anime" as const, heading: t("Anime") },
                ] as const
              ).map(({ key, heading }) => (
                <div key={key} className="flex flex-col gap-2 rounded-xl border border-edge-soft/60 bg-canvas/30 p-4">
                  <h3 className="text-[14px] font-bold text-ink">{heading}</h3>
                  <ToggleRow
                    label={t("Watching")}
                    value={settings.simklGranularFilters[key].watching}
                    onChange={(val) => setGranular(key, "watching", val)}
                  />
                  <ToggleRow
                    label={t("Plan to Watch")}
                    value={settings.simklGranularFilters[key].plantowatch}
                    onChange={(val) => setGranular(key, "plantowatch", val)}
                  />
                </div>
              ))}
            </div>
          </Section>
        </>
      )}

      {modalOpen && <SimklDeviceModal onClose={() => setModalOpen(false)} />}
    </>
  );
}
