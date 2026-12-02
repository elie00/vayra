import { TrackerCodeModalShell } from "@/components/tracker-device-modal";
import { useT } from "@/lib/i18n";
import { useMal } from "@/lib/mal/provider";

export function MalConnectModal({ onClose }: { onClose: () => void }) {
  const { connectState, beginConnect, submitCode, cancelConnect } = useMal();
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
      eyebrow={t("Connect MyAnimeList")}
      authorizeTitle={t("Authorize VAYRA on MyAnimeList")}
      openingLabel={t("Opening MyAnimeList...")}
      instructionsLabel={t(
        "A browser tab opened on MyAnimeList. Approve VAYRA there, then copy the code or the page URL and paste it below.",
      )}
      placeholderLabel={t("Paste the code or page URL")}
      reopenLabel={t("Open MyAnimeList again")}
      verifyingLabel={t("Checking with MyAnimeList...")}
      connectedFallback={t("Connected to MyAnimeList")}
      errorTitle={t("Couldn't connect to MyAnimeList")}
      state={state}
      beginConnect={beginConnect}
      submitCode={submitCode}
      cancelConnect={cancelConnect}
      onClose={onClose}
    />
  );
}
