import { useT } from "@/lib/i18n";
import { useTrakt } from "@/lib/trakt/provider";
import { TrackerDeviceModalShell } from "@/components/tracker-device-modal";

export function TraktDeviceModal({ onClose }: { onClose: () => void }) {
  const { connectState, beginConnect, cancelConnect } = useTrakt();
  const t = useT();

  const mapped =
    connectState.kind === "awaiting"
      ? {
          kind: "awaiting" as const,
          userCode: connectState.device.userCode,
          verificationUrl: connectState.device.verificationUrl,
          openTargetUrl: connectState.device.verificationUrl,
        }
      : connectState.kind === "success"
        ? {
            kind: "success" as const,
            connectedText: connectState.session.username
              ? t("Connected as @{username}", { username: connectState.session.username })
              : null,
          }
        : connectState;

  return (
    <TrackerDeviceModalShell
      titleId="trakt-device-title"
      eyebrow={t("Connect Trakt")}
      authorizeTitle={t("Authorize VAYRA on Trakt")}
      requestingLabel={t("Requesting code from Trakt…")}
      step1Label={t("Step 1 · Open Trakt")}
      waitingLabel={t("Waiting for you to authorize on trakt.tv…")}
      connectedFallback={t("Connected to Trakt")}
      deniedTitle={t("Access denied")}
      deniedMessage={t("Trakt reported that authorization was denied. Try again if this was unintentional.")}
      errorTitle={t("Couldn't reach Trakt")}
      state={mapped}
      beginConnect={beginConnect}
      cancelConnect={cancelConnect}
      onClose={onClose}
    />
  );
}
