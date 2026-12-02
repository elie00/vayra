import { useState } from "react";
import { MalConnectModal } from "@/components/mal/mal-connect-modal";
import { useT } from "@/lib/i18n";
import { fetchMalAvatar } from "@/lib/mal/profile";
import { useMal } from "@/lib/mal/provider";
import { useSettings } from "@/lib/settings";
import { Section, ToggleRow } from "./shared";
import {
  TrackerAvatarToggle,
  TrackerConnectCard,
  TrackerDisconnectRow,
  TrackerProfileRow,
  trackerSessionAge,
  useTrackerAvatarSync,
} from "./tracker-panel-kit";

export function MalPanel() {
  const t = useT();
  const { isConnected, userName, disconnect, session } = useMal();
  const { settings, update } = useSettings();
  const [modalOpen, setModalOpen] = useState(false);
  const { avatar: malAvatar, toggleAvatar, clearOnDisconnect } = useTrackerAvatarSync(
    isConnected,
    "useMalAvatar",
    fetchMalAvatar,
  );

  return (
    <>
      {!isConnected ? (
        <TrackerConnectCard
          heading={t("Connect your MyAnimeList account")}
          description={t("Sync your MyAnimeList watch progress and list as you finish episodes.")}
          connectLabel={t("Connect MyAnimeList")}
          aboutLabel={t("About MyAnimeList")}
          aboutUrl="https://myanimelist.net"
          onConnect={() => setModalOpen(true)}
        />
      ) : (
        <Section
          title={t("Connected")}
          subtitle={t("VAYRA keeps your MyAnimeList watch progress in sync.")}
        >
          <ToggleRow
            label={t("Sync watch progress")}
            sub={t("Finishing an anime episode updates your MyAnimeList progress. Forward only: it never lowers a count you already have.")}
            value={settings.malAutoSync}
            onChange={(v) => update({ malAutoSync: v })}
          />
          {malAvatar && (
            <TrackerAvatarToggle
              avatar={malAvatar}
              label={t("Use MyAnimeList avatar")}
              sub={t("Set your MyAnimeList profile picture as your VAYRA avatar.")}
              value={settings.useMalAvatar}
              onChange={toggleAvatar}
            />
          )}
          <TrackerProfileRow
            avatar={null}
            displayName={userName || t("Connected")}
            subtitle={t("Authorized {when}", { when: trackerSessionAge(t, session?.createdAt) })}
            profileUrl={userName ? `https://myanimelist.net/profile/${encodeURIComponent(userName)}` : null}
          />
          <TrackerDisconnectRow
            triggerLabel={t("Disconnect from MyAnimeList")}
            confirmPrompt={t("Disconnect MyAnimeList? Your progress will stop syncing until you reconnect.")}
            onDisconnect={() => {
              clearOnDisconnect();
              disconnect();
            }}
          />
        </Section>
      )}

      {modalOpen && <MalConnectModal onClose={() => setModalOpen(false)} />}
    </>
  );
}
