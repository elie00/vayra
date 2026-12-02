import { TrackerSyncToast } from "@/components/tracker-device-modal";
import { useT } from "@/lib/i18n";
import { subscribeSync } from "@/lib/mal/sync";

export function MalSyncToast() {
  const t = useT();
  return (
    <TrackerSyncToast
      subscribe={subscribeSync}
      labels={{
        syncing: t("Syncing to MyAnimeList"),
        watching: t("Now watching on MyAnimeList"),
        ok: t("Synced to MyAnimeList"),
        error: t("MyAnimeList sync"),
      }}
    />
  );
}
