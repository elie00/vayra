import { useState } from "react";
import { AnilistConnectModal } from "@/components/anilist/anilist-connect-modal";
import { useAnilist } from "@/lib/anilist/provider";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { Section, ToggleList } from "./shared";
import {
  TrackerConnectCard,
  TrackerDisconnectRow,
  TrackerProfileRow,
  trackerSessionAge,
} from "./tracker-panel-kit";

export function AnilistPanel() {
  const t = useT();
  const { isConnected, userName, disconnect, session, avatar } = useAnilist();
  const { settings, update } = useSettings();
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <>
      {!isConnected ? (
        <TrackerConnectCard
          heading={t("Connect your AniList account")}
          description={t("Show your AniList lists as rails on the Anime page, keep your watch progress in sync as you finish episodes, and use your AniList avatar as your VAYRA photo. Free at anilist.co.")}
          connectLabel={t("Connect AniList")}
          aboutLabel={t("About AniList")}
          aboutUrl="https://anilist.co"
          onConnect={() => setModalOpen(true)}
        />
      ) : (
        <Section
          title={t("Connected")}
          subtitle={t("VAYRA shows your AniList lists on the Anime page and keeps your progress in sync.")}
        >
          <TrackerProfileRow
            avatar={avatar}
            displayName={userName || t("Connected")}
            subtitle={t("Authorized {when}", { when: trackerSessionAge(t, session?.createdAt) })}
            profileUrl={userName ? `https://anilist.co/user/${encodeURIComponent(userName)}` : null}
          />
          <ToggleList
            items={[
              {
                key: "anilistAutoSync",
                label: t("Sync watch progress"),
                sub: t("Finishing an anime episode updates your AniList progress. Forward only: it never lowers a count you already have."),
                value: settings.anilistAutoSync,
                onChange: (v) => update({ anilistAutoSync: v }),
              },
              {
                key: "useAnilistAvatar",
                label: t("Use my AniList avatar as my VAYRA avatar"),
                sub: t("Show your AniList profile picture as your VAYRA avatar."),
                value: settings.useAnilistAvatar,
                onChange: (v) => update({ useAnilistAvatar: v }),
              },
              {
                key: "showAnilistComments",
                label: t("Show AniList comments"),
                sub: t("Show forum threads and comments from AniList on anime detail pages."),
                value: settings.showAnilistComments === true,
                onChange: (v) => update({ showAnilistComments: v }),
              },
              {
                key: "anilistBlurComments",
                label: t("Blur comments by default"),
                sub: t("Comments on anime pages are blurred until you reveal them, even if they are not tagged as spoilers."),
                value: !!settings.anilistBlurComments,
                onChange: (on) => update({ anilistBlurComments: on }),
              },
            ]}
          />
          <TrackerDisconnectRow
            triggerLabel={t("Disconnect from AniList")}
            confirmPrompt={t("Disconnect AniList? Your lists will stop showing on the Anime page until you reconnect.")}
            onDisconnect={disconnect}
          />
        </Section>
      )}

      {modalOpen && <AnilistConnectModal onClose={() => setModalOpen(false)} />}
    </>
  );
}
