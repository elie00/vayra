import { useT } from "@/lib/i18n";
import { useSimkl } from "@/lib/simkl/provider";
import { TrackerDeviceModalShell } from "@/components/tracker-device-modal";

export function SimklDeviceModal({ onClose }: { onClose: () => void }) {
  const { connectState, beginConnect, cancelConnect } = useSimkl();
  const t = useT();

  const mapped =
    connectState.kind === "awaiting"
      ? {
          kind: "awaiting" as const,
          userCode: connectState.pin.userCode,
          verificationUrl: connectState.pin.verificationUrl,
          openTargetUrl: connectState.pin.deepLinkUrl,
        }
      : connectState.kind === "success"
        ? {
            kind: "success" as const,
            connectedText: connectState.session.username
              ? t("Connected as {username}", { username: connectState.session.username })
              : null,
          }
        : connectState;

  return (
    <TrackerDeviceModalShell
      titleId="simkl-device-title"
      eyebrow={t("Connect Simkl")}
      authorizeTitle={t("Authorize VAYRA on Simkl")}
      requestingLabel={t("Requesting code from Simkl…")}
      step1Label={t("Step 1 · Open Simkl")}
      waitingLabel={t("Waiting for you to authorize on simkl.com…")}
      connectedFallback={t("Connected to Simkl")}
      errorTitle={t("Couldn't reach Simkl")}
      state={mapped}
      beginConnect={beginConnect}
      cancelConnect={cancelConnect}
      onClose={onClose}
    />
  );
}
