import { useState } from "react";
import { TraktDeviceModal } from "@/components/trakt/trakt-device-modal";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { fetchTraktAvatar } from "@/lib/trakt/profile";
import { useTrakt } from "@/lib/trakt/provider";
import { Section, ToggleRow } from "./shared";
import {
  TrackerAvatarToggle,
  TrackerConnectCard,
  TrackerDisconnectRow,
  TrackerProfileRow,
  trackerSessionAge,
  useTrackerAvatarSync,
} from "./tracker-panel-kit";
import { WatchlistSync } from "./trakt-panel/watchlist-sync";

export function TraktPanel() {
  const t = useT();
  const { isConnected, username, disconnect, session } = useTrakt();
  const { settings, update } = useSettings();
  const [modalOpen, setModalOpen] = useState(false);
  const { avatar: traktAvatar, toggleAvatar, clearOnDisconnect } = useTrackerAvatarSync(
    isConnected,
    "useTraktAvatar",
    fetchTraktAvatar,
  );

  return (
    <>
      {!isConnected ? (
        <TrackerConnectCard
          heading={t("Connect your Trakt account")}
          description={t("Track everything you watch, see your watchlist, and get personalized recommendations on VAYRA's home page. Free at trakt.tv.")}
          connectLabel={t("Connect Trakt")}
          aboutLabel={t("About Trakt")}
          aboutUrl="https://trakt.tv"
          onConnect={() => setModalOpen(true)}
        />
      ) : (
        <Section
          title={t("Connected")}
          subtitle={t("VAYRA will scrobble your playback to Trakt and sync your watchlist.")}
        >
          <TrackerProfileRow
            avatar={traktAvatar}
            displayName={username ? `@${username}` : t("Connected")}
            subtitle={t("Authorized {when}", { when: trackerSessionAge(t, session?.createdAt, "seconds") })}
            profileUrl={username ? `https://trakt.tv/users/${encodeURIComponent(username)}` : null}
          />
          {traktAvatar && (
            <TrackerAvatarToggle
              avatar={traktAvatar}
              label={t("Use my Trakt avatar as my VAYRA avatar")}
              sub={t("Wear your Trakt profile picture across VAYRA instead of the default.")}
              value={settings.useTraktAvatar}
              onChange={toggleAvatar}
            />
          )}
          <TrackerDisconnectRow
            triggerLabel={t("Disconnect from Trakt")}
            confirmPrompt={t("Disconnect Trakt? Scrobbles and syncs will stop until you reconnect.")}
            onDisconnect={() => {
              clearOnDisconnect();
              disconnect();
            }}
          />
        </Section>
      )}

      {isConnected && (
        <Section
          title={t("Move your watchlist")}
          subtitle={t("Copy your VAYRA watchlist over to Trakt, or pull your Trakt watchlist into VAYRA. Safe to run again, Trakt skips anything it already has.")}
        >
          <WatchlistSync />
        </Section>
      )}

      <Section
        title={t("Comments")}
        subtitle={t("Community comments from Trakt that appear on movie and show pages.")}
      >
        <ToggleRow
          label={t("Show comments on detail pages")}
          sub={t("Turn on to show the Trakt comments section on movies, shows, and episodes.")}
          value={settings.showTraktComments === true}
          onChange={(on) => update({ showTraktComments: on })}
        />
        {settings.showTraktComments === true && (
          <ToggleRow
            label={t("Blur comments by default")}
            sub={t("Comments are blurred until you reveal them, even if they are not tagged as spoilers.")}
            value={!!settings.blurComments}
            onChange={(on) => update({ blurComments: on })}
          />
        )}
      </Section>

      {modalOpen && <TraktDeviceModal onClose={() => setModalOpen(false)} />}
    </>
  );
}
