import { TrackerSyncToast } from "@/components/tracker-device-modal";
import { subscribeSync } from "@/lib/anilist/sync";
import { useT } from "@/lib/i18n";

export function AnilistSyncToast() {
  const t = useT();
  return (
    <TrackerSyncToast
      subscribe={subscribeSync}
      labels={{
        syncing: t("Syncing to AniList"),
        watching: t("Now watching on AniList"),
        ok: t("Synced to AniList"),
        error: t("AniList sync"),
      }}
    />
  );
}
