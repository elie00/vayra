import { ArrowDownToLine, Bookmark, Check, Layers, MoreHorizontal, Pause, Play, RotateCw, Star } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Meta } from "@/lib/cinemeta";
import {
  activeDownloadFor,
  pauseDownload,
  resumeDownload,
  useDownloads,
} from "@/lib/download/downloads-store";
import { useView } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { AddToListMenu } from "@/components/lists/add-to-list-menu";
import type { ListItemInput } from "@/lib/custom-lists";
import { AnilistMenuItems, SimklMenuItems, TraktMenuItems } from "./overflow-sync-items";
import { PreviewIcon } from "./preview-icon";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";

const CIRCLES_SAVED_ESTIMATE = 132;
const PLATFORM_CAPABILITIES = currentPlatformCapabilities();

export function useHeroActionOverflow(rowRef: RefObject<HTMLDivElement | null>, refreshKey: unknown) {
  const [stage, setStage] = useState(0);
  const stageRef = useRef(0);
  const widthsRef = useRef<[number, number]>([0, 0]);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const section = row.closest("section");
    const measure = () => {
      const r = rowRef.current;
      const sec = r?.closest("section");
      if (!r || !sec) return;
      const rowRect = r.getBoundingClientRect();
      const secRect = sec.getBoundingClientRect();
      const available = secRect.right - 40 - rowRect.left - 16;
      const cur = stageRef.current;
      if (cur === 0) widthsRef.current[0] = r.scrollWidth;
      if (cur === 1) widthsRef.current[1] = r.scrollWidth;
      const w0 = widthsRef.current[0];
      const w1 = widthsRef.current[1] || (w0 ? Math.max(0, w0 - CIRCLES_SAVED_ESTIMATE) : 0);
      const next = w0 === 0 || w0 <= available ? 0 : w1 <= available ? 1 : 2;
      if (next !== stageRef.current) {
        stageRef.current = next;
        setStage(next);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    if (section) ro.observe(section);
    const mo = new MutationObserver(measure);
    if (section) mo.observe(section, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [rowRef, refreshKey]);

  return stage;
}

export function HeroActionOverflow({
  meta,
  isFav,
  onToggleFavorite,
  hasTrailer,
  onTrailer,
  canDownload,
  showWatched = false,
  onWatched,
  watchedMark = false,
  showSync = false,
  inWatchlist = false,
  onToggleWatchlist,
  listItem = null,
  simkl = null,
  anilist = null,
}: {
  meta: Meta;
  isFav: boolean;
  onToggleFavorite: () => void;
  hasTrailer: boolean;
  onTrailer: () => void;
  canDownload: boolean;
  showWatched?: boolean;
  onWatched?: () => void;
  watchedMark?: boolean;
  showSync?: boolean;
  inWatchlist?: boolean;
  onToggleWatchlist?: () => void;
  listItem?: ListItemInput | null;
  simkl?: { harborId: string; type: "movie" | "series" } | null;
  anilist?: { harborId: string } | null;
}) {
  const t = useT();
  const { openPicker } = useView();
  useDownloads();
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [listMenu, setListMenu] = useState(false);

  const nativeDownloadAvailable = canDownload && PLATFORM_CAPABILITIES.nativeDownloads;
  const dl = nativeDownloadAvailable ? activeDownloadFor(meta.id, null, null) : null;
  const downloading = dl?.status === "downloading" || dl?.status === "queued";
  const paused = dl?.status === "paused" || dl?.status === "interrupted";
  const done = dl?.status === "done";
  const failed = dl?.status === "error";
  const pct = Math.round((dl?.ratio ?? 0) * 100);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const openMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setMenu({
      x: Math.max(8, Math.min(r.left, window.innerWidth - 240)),
      y: Math.min(r.bottom + 8, window.innerHeight - 160),
    });
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={t("More actions")}
        title={t("More")}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => (menu ? setMenu(null) : openMenu())}
        className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/85 text-ink-muted backdrop-blur-xl transition-[color,background-color,border-color,transform] duration-150 hover:border-edge hover:bg-elevated hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.96]"
      >
        <MoreHorizontal size={19} strokeWidth={1.9} />
        {isFav && <span className="absolute end-2 top-2 h-1.5 w-1.5 rounded-full bg-accent" />}
      </button>
      {menu &&
        createPortal(
          <div
            style={{ left: menu.x, top: menu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[320] w-[228px] overflow-hidden rounded-2xl border border-[var(--cinema-rule,var(--color-edge-soft))] bg-surface/95 shadow-[0_24px_64px_-20px_rgba(0,0,0,0.82)] backdrop-blur-2xl animate-popover-in"
          >
            <div
              role="menu"
              className="flex max-h-[min(70vh,480px)] flex-col gap-0.5 overflow-y-auto p-1.5 [scrollbar-width:thin]"
            >
              {showSync && (
              <>
                <Item
                  icon={
                    inWatchlist ? (
                      <Check size={14} strokeWidth={2.4} />
                    ) : (
                      <Bookmark size={14} strokeWidth={2} />
                    )
                  }
                  label={inWatchlist ? t("In Watchlist") : t("Add to Watchlist")}
                  active={inWatchlist}
                  onClick={() => {
                    onToggleWatchlist?.();
                    setMenu(null);
                  }}
                />
                {simkl && (
                  <SimklMenuItems
                    harborId={simkl.harborId}
                    type={simkl.type}
                    onAction={() => setMenu(null)}
                  />
                )}
                {anilist && (
                  <AnilistMenuItems harborId={anilist.harborId} onAction={() => setMenu(null)} />
                )}
                <TraktMenuItems
                  harborId={meta.id}
                  type={meta.type === "series" ? "series" : "movie"}
                  onAction={() => setMenu(null)}
                />
                <div className="my-1 h-px bg-edge-soft" />
              </>
            )}
            <Item
              icon={
                <Star
                  size={14}
                  strokeWidth={isFav ? 0 : 2}
                  fill={isFav ? "currentColor" : "none"}
                />
              }
              label={isFav ? t("Favorited") : t("Favorite")}
              active={isFav}
              onClick={() => {
                onToggleFavorite();
                setMenu(null);
              }}
            />
            {listItem && (
              <Item
                icon={<Layers size={14} strokeWidth={2} />}
                label={t("Add to list")}
                onClick={() => {
                  setMenu(null);
                  setListMenu(true);
                }}
              />
            )}
            {showWatched && (
              <Item
                icon={<Check size={14} strokeWidth={2.4} />}
                label={watchedMark ? t("Marked watched") : t("Mark watched")}
                active={watchedMark}
                onClick={() => {
                  onWatched?.();
                  setMenu(null);
                }}
              />
            )}
            {hasTrailer && (
              <Item
                icon={<PreviewIcon size={14} />}
                label={t("Watch trailer")}
                onClick={() => {
                  onTrailer();
                  setMenu(null);
                }}
              />
            )}
            {nativeDownloadAvailable && (
              <Item
                icon={
                  downloading ? (
                    <Pause size={14} strokeWidth={2.2} fill="currentColor" />
                  ) : paused ? (
                    <Play size={14} strokeWidth={2.2} fill="currentColor" />
                  ) : done ? (
                    <Check size={14} strokeWidth={2.4} />
                  ) : failed ? (
                    <RotateCw size={14} strokeWidth={2.2} />
                  ) : (
                    <ArrowDownToLine size={14} strokeWidth={2} />
                  )
                }
                label={
                  downloading
                    ? t("Downloading {pct}%  ·  pause", { pct })
                    : paused
                      ? t("Paused at {pct}%  ·  resume", { pct })
                    : done
                      ? t("Saved offline")
                      : failed
                        ? t("Retry download")
                        : t("Download")
                }
                active={done}
                onClick={() => {
                  if (downloading && dl) pauseDownload(dl.id);
                  else if ((paused || failed) && dl) resumeDownload(dl.id);
                  else openPicker(meta, undefined, { intent: "download" });
                  setMenu(null);
                }}
              />
            )}
            </div>
          </div>,
          document.body,
        )}
      {listItem && (
        <AddToListMenu
          item={listItem}
          anchorRef={btnRef}
          open={listMenu}
          onClose={() => setListMenu(false)}
        />
      )}
    </>
  );
}

function Item({
  icon,
  label,
  onClick,
  active,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className={`flex h-9 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 text-start text-[13px] transition-colors hover:bg-raised ${
        active ? "text-accent" : "text-ink"
      }`}
    >
      <span className={active ? "text-accent" : "text-ink-muted"}>{icon}</span>
      {label}
    </button>
  );
}
