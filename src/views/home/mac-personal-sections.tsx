import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { Film } from "lucide-react";
import { Row } from "@/components/row";
import { PickCard } from "@/components/pick-card";
import { ContinueCard } from "@/components/continue-card";
import { isHiddenByLifecycle, useSeriesLifecycleVersion } from "@/lib/continuity";
import { dismissCwById, isCwDismissedId, useCwDismissVersion } from "@/lib/cw-dismiss";
import { useT } from "@/lib/i18n";
import { useLuma } from "@/lib/luma";
import { useDownloads } from "@/lib/download/downloads-store";
import { validatedDownloadSource } from "@/lib/download/offline-playback";
import { useView } from "@/lib/view";
import type { LibraryItem } from "@/lib/stremio";
import { readLocalEntries, subscribeWatchlist } from "@/lib/watchlist";
import { filterLibrary, mergeWatchlist } from "@/lib/watchlist-merge";
import { useSettings } from "@/lib/settings";
import { useTrakt } from "@/lib/trakt/provider";
import { fetchWatchlist } from "@/lib/trakt/watchlist";
import type { TraktItem } from "@/lib/trakt/types";
import { LumaResumeCard } from "./luma-resume-section";
import { unifiedResumes } from "@/lib/unified-resumes";
import { connectHistory, publishHistory } from "@/lib/connect/history";
import { OfflineMark } from "@/mobile/offline-mark";

const HOME_RESUME_LIMIT = 15;
const SyncConflictBanner = lazy(() =>
  import("@/components/sync-conflict-banner").then((m) => ({ default: m.SyncConflictBanner })),
);

export function MacPersonalSections({
  items,
  libraryItems,
  onDismiss,
  notice,
  stage,
}: {
  items: LibraryItem[];
  libraryItems: LibraryItem[];
  onDismiss: (item: LibraryItem) => void;
  notice?: ReactNode;
  stage?: ReactNode;
}) {
  const t = useT();
  const { settings } = useSettings();
  const { isConnected: traktConnected } = useTrakt();
  const [localEntries, setLocalEntries] = useState(readLocalEntries);
  const [trakt, setTrakt] = useState<TraktItem[]>([]);
  useEffect(() => {
    const refresh = () => setLocalEntries(readLocalEntries());
    const unsubscribe = subscribeWatchlist(refresh);
    window.addEventListener("storage", refresh);
    return () => { unsubscribe(); window.removeEventListener("storage", refresh); };
  }, []);
  useEffect(() => {
    let cancelled = false;
    if (!traktConnected) { setTrakt([]); return; }
    void fetchWatchlist().then((entries) => { if (!cancelled) setTrakt(entries); }).catch(() => {});
    return () => { cancelled = true; };
  }, [traktConnected]);
  const watchlist = useMemo(() => mergeWatchlist(localEntries, filterLibrary(libraryItems, settings.libraryBookmarkedOnly), trakt)
    .sort((a, b) => (b.date ?? 0) - (a.date ?? 0)).map((entry) => entry.meta), [localEntries, libraryItems, settings.libraryBookmarkedOnly, trakt]);
  const { openPlayer } = useView();
  const luma = useLuma();
  const dismissVer = useCwDismissVersion();
  const lifecycleVer = useSeriesLifecycleVersion();
  void dismissVer;
  void lifecycleVer;
  const visibleLumaResumes = luma.document.preferences.rememberActivity
    ? luma.document.resumes.filter((entry) => {
        const id =
          entry.ref.kind === "catalog" ? entry.ref.metaId : `local:${entry.ref.entryId}`;
        return !isCwDismissedId(id) && !isHiddenByLifecycle(id);
      })
    : [];
  const visibleItems = items.filter((item) => !isHiddenByLifecycle(item._id));
  const resumes = unifiedResumes(visibleLumaResumes, visibleItems).slice(0, HOME_RESUME_LIMIT);
  // VAYRA Connect: paired phones pick up where this Mac left off.
  const history = JSON.stringify(luma.document.preferences.rememberActivity ? connectHistory(resumes, luma.document.completed, luma.document.tombstones) : []);
  useEffect(() => {
    if (!settings.connectEnabled) return;
    void publishHistory(JSON.parse(history)).catch(() => { /* Connect stopped: nobody to tell. */ });
  }, [history, settings.connectEnabled]);
  const allDownloads = useDownloads();
  const doneDownloads = allDownloads.filter((d) => d.status === "done");
  const downloads = doneDownloads.slice(0, 12);
  const [error, setError] = useState("");
  return (
    <section aria-label={t("Your viewing")} className="flex flex-col gap-8">
      {stage}
      {(luma.conflicts?.length ?? 0) > 0 && (
        <Suspense fallback={null}>
          <SyncConflictBanner />
        </Suspense>
      )}

      {resumes.length > 0 && (
        <Row
          title={t("Continue Watching")}
          min={260}
          shape="landscape"
          scrollKey="home:mac:resume"
        >
          {resumes.map((resume) =>
            resume.kind === "local" ? (
              <LumaResumeCard
                key={`local:${resume.entry.id}`}
                entry={resume.entry}
                announce={setError}
                onDismiss={(entry) =>
                  dismissCwById(
                    entry.ref.kind === "catalog"
                      ? entry.ref.metaId
                      : `local:${entry.ref.entryId}`,
                  )
                }
              />
            ) : (
              <ContinueCard key={`connected:${resume.item._id}`} item={resume.item} onDismiss={onDismiss} />
            ),
          )}
        </Row>
      )}

      {watchlist.length > 0 && (
        <Row
          title={t("My Watchlist")}
          min={150}
          scrollKey="home:mac:watchlist"
        >
          {watchlist.slice(0, 12).map((meta) => <PickCard key={meta.id} meta={meta} hideTitle />)}
        </Row>
      )}

      {downloads.length > 0 && (
        <Row
          title={t("Available offline")}
          min={150}
          scrollKey="home:mac:offline"
        >
          {downloads.map((d) => (
            <button
              key={d.id}
              type="button"
              title={[d.title, d.subtitle || t("Watch offline")].join("\n")}
              aria-label={d.title}
              onClick={async () => {
                setError("");
                const src = await validatedDownloadSource(d).catch(() => null);
                if (src) openPlayer(src);
                else setError(t("This file is missing or incomplete. Download it again from the title page."));
              }}
              className="group relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-elevated text-start shadow-[0_2px_8px_-2px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.06)] transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            >
              {d.poster ? (
                <img
                  src={d.poster}
                  alt=""
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                  loading="lazy"
                />
              ) : (
                <span className="flex h-full w-full flex-col items-center justify-center gap-2 bg-raised/90 p-2">
                  <Film size={24} className="shrink-0 text-ink-muted" />
                  <span className="line-clamp-2 w-full break-words px-2.5 text-center text-[12px] font-semibold text-ink-muted">
                    {d.title}
                  </span>
                </span>
              )}
              <OfflineMark />
            </button>
          ))}
        </Row>
      )}
      {notice}
      {error && (
        <p role="alert" className="rounded-xl border border-danger/35 bg-danger/10 px-4 py-3 text-[13px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
