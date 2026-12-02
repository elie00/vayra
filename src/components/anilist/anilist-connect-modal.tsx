import { TrackerCodeModalShell } from "@/components/tracker-device-modal";
import { useAnilist } from "@/lib/anilist/provider";
import { useT } from "@/lib/i18n";

export function AnilistConnectModal({ onClose }: { onClose: () => void }) {
  const { connectState, beginConnect, submitCode, cancelConnect } = useAnilist();
  const t = useT();

  const state =
    connectState.kind === "success"
      ? {
          kind: "success" as const,
          connectedText: connectState.session.userName
            ? t("Connected as {username}", { username: connectState.session.userName })
            : null,
        }
      : connectState;

  return (
    <TrackerCodeModalShell
      titleId="anilist-connect-title"
      eyebrow={t("Connect AniList")}
      authorizeTitle={t("Authorize VAYRA on AniList")}
      openingLabel={t("Opening AniList...")}
      instructionsLabel={t(
        "A browser tab opened on AniList. Approve VAYRA there, then copy the text it shows and paste it below.",
      )}
      placeholderLabel={t("Paste the text from AniList")}
      reopenLabel={t("Open AniList again")}
      verifyingLabel={t("Checking with AniList...")}
      connectedFallback={t("Connected to AniList")}
      errorTitle={t("Couldn't connect to AniList")}
      state={state}
      beginConnect={beginConnect}
      submitCode={submitCode}
      cancelConnect={cancelConnect}
      onClose={onClose}
    />
  );
}
