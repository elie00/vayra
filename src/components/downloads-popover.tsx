import { Download, FolderOpen, Pause, Play, Trash2, X } from "lucide-react";
import { downloadStatusLabel } from "@/lib/download/presentation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { DeleteDownloadDialog } from "./delete-download-dialog";
import type { Meta } from "@/lib/cinemeta";
import {
  cancelDownload,
  pauseDownload,
  resumeDownload,
  revealDownload,
  useDownloads,
  type DownloadItem,
} from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";

type T = (key: string) => string;

export function DownloadsButton() {
  const downloads = useDownloads();
  const t = useT();
  const { openMeta, setView } = useView();
  const [open, setOpen] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<DownloadItem | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<HTMLElement | null>(null);
  const activeCount = downloads.filter((d) => d.status === "downloading").length;

  useLayoutEffect(() => {
    if (open && !pendingRemoval && focusedRef.current && !focusedRef.current.isConnected && document.activeElement === document.body) {
      triggerRef.current?.focus();
    }
  }, [downloads, open, pendingRemoval]);

  useEffect(() => {
    if (!open || pendingRemoval) return;
    const onDown = (e: Event) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("focusin", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("focusin", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, pendingRemoval]);


  const goToShow = (d: DownloadItem) => {
    setOpen(false);
    openMeta({
      id: d.metaId,
      type: d.season != null ? "series" : "movie",
      name: d.title,
      poster: d.poster ?? undefined,
    } as Meta);
  };

  return (
    <div ref={wrapRef} onFocusCapture={(event) => { focusedRef.current = event.target; }}
      onBlurCapture={(event) => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) focusedRef.current = null; }} className="relative">
      <button
        type="button"
        ref={triggerRef}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={t("Downloads")}
        onClick={() => setOpen((v) => !v)}
        className={`relative h-9 w-9 vayra-chrome-pill focus-visible:ring-2 focus-visible:ring-accent/60 ${open ? "border-accent/40 bg-accent/16 text-ink ring-1 ring-inset ring-accent/35" : ""}`}
      >
        <Download size={16} strokeWidth={1.9} />
        {activeCount > 0 && (
          <span className="absolute -top-1 -end-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-canvas">
            {activeCount}
          </span>
        )}
      </button>
      {open && (
        <div
          id={panelId}
          role="region"
          aria-label={t("Downloads")}
          className="absolute end-0 top-[calc(100%+10px)] z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-edge/70 [background:var(--cinema-drawer-tint,var(--color-elevated))] shadow-[0_24px_64px_-20px_rgba(0,0,0,0.82)] backdrop-blur-2xl animate-popover-in"
        >
          <div className="flex items-center justify-between border-b border-edge/70 px-4 py-3">
            <span className="vayra-kicker text-ink">{t("Downloads")}</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setView("downloads");
              }}
              className="rounded-md px-1.5 py-0.5 text-[12px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {t("See all")}
            </button>
          </div>
          <div className="flex max-h-[min(60vh,420px)] flex-col gap-0.5 overflow-y-auto p-2">
            {downloads.length === 0 && (
              <p className="px-2.5 py-6 text-center text-[13px] text-ink-muted">{t("No downloads yet")}</p>
            )}
            {downloads.slice(0, 8).map((d) => (
              <DownloadRow key={d.id} d={d} t={t} onOpen={() => goToShow(d)} onRemove={() => setPendingRemoval(d)} />
            ))}
          </div>
        </div>
      )}
      {pendingRemoval && <DeleteDownloadDialog items={[pendingRemoval]} returnFocusRef={triggerRef} onClose={() => setPendingRemoval(null)} />}
    </div>
  );
}

function DownloadRow({ d, t, onOpen, onRemove }: { d: DownloadItem; t: T; onOpen: () => void; onRemove: () => void }) {
  const pct = d.totalBytes
    ? Math.min(100, Math.round((d.receivedBytes / d.totalBytes) * 100))
    : Math.round(d.ratio * 100);
  const downloading = d.status === "downloading";
  const queued = d.status === "queued";
  const paused = d.status === "paused";
  const resumable = paused || d.status === "interrupted" || d.status === "error";
  return (
    <div className="group flex items-center gap-2.5 rounded-xl px-2 py-2 transition-colors hover:bg-accent/10">
      <button
        onClick={onOpen}
        title={d.season != null ? t("Go to show") : t("View details")}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-start focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <span className="h-12 w-9 shrink-0 overflow-hidden rounded-md bg-canvas ring-1 ring-edge/60">
          {d.poster && <img src={d.poster} alt="" className="h-full w-full object-cover" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-[13px] font-medium text-ink">{d.title}</span>
          {d.subtitle && <span className="truncate text-[11px] text-ink-subtle">{d.subtitle}</span>}
          {downloading || paused ? (
            <span className="mt-0.5 flex items-center gap-2">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge/60">
                <span
                  className={`block h-full rounded-full transition-[width] ${paused ? "bg-accent/45" : "bg-accent"}`}
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span className="shrink-0 text-[10.5px] tabular-nums text-ink-subtle">
                {paused ? downloadStatusLabel(d.status, t) : `${pct}%`}
              </span>
            </span>
          ) : (
            <span
              className={`text-[10.5px] ${
                d.status === "done"
                  ? "text-accent"
                  : d.status === "error" || d.status === "removal-error"
                    ? "text-danger"
                    : "text-ink-subtle"
              }`}
            >
              {downloadStatusLabel(d.status, t)}
            </span>
          )}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        {downloading || queued ? (
          <>
            <RowBtn label={t("Pause download")} onClick={() => pauseDownload(d.id)}>
              <Pause size={14} strokeWidth={2.2} fill="currentColor" />
            </RowBtn>
            <RowBtn label={t("Cancel")} onClick={() => cancelDownload(d.id)}>
              <X size={14} strokeWidth={2.2} />
            </RowBtn>
          </>
        ) : (
          <>
            {resumable && (
              <RowBtn label={t("Resume download")} onClick={() => resumeDownload(d.id)}>
                <Play size={14} strokeWidth={2.2} fill="currentColor" />
              </RowBtn>
            )}
            {(d.status === "done" || d.status === "removal-error") && (
              <RowBtn label={t("Show in folder")} onClick={() => void revealDownload(d.id)}>
                <FolderOpen size={14} strokeWidth={2} />
              </RowBtn>
            )}
            <RowBtn disabled={d.status === "removing"} label={t(d.status === "removal-error" ? "Retry deletion" : "Delete download and file")} onClick={onRemove}>
              <Trash2 size={14} strokeWidth={2} />
            </RowBtn>
          </>
        )}
      </div>
    </div>
  );
}

function RowBtn({
  label,
  onClick,
  children,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={(event) => { event.currentTarget.focus(); onClick(); }}
      className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-subtle opacity-0 transition-[color,background-color,opacity] hover:bg-accent/14 hover:text-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent/60 group-hover:opacity-100 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
