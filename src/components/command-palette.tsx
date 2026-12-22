import { ArrowUpRight, CornerDownLeft, Download, Film, Play, Search, Settings2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { emitAppFeedback } from "@/lib/app-feedback";
import { rankCommands } from "@/lib/command-search";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { useT } from "@/lib/i18n";
import { lumaStore, useLuma, type LumaResumeEntry } from "@/lib/luma";
import { resolveLumaResumeTarget } from "@/lib/luma/resume-target";
import { useParental, type LockableTab } from "@/lib/parental";
import { useProfiles } from "@/lib/profiles";
import { useSearch } from "@/lib/search-context";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { currentPlatformCapabilities } from "@/lib/platform-capabilities";
import { hasNativeDesktopUx, isMacDesktop } from "@/lib/platform";
import { downloadSnapshot, type DownloadItem } from "@/lib/download/downloads-store";
import { validatedDownloadSource } from "@/lib/download/offline-playback";

const CAPABILITIES = currentPlatformCapabilities();

type Command = {
  id: string;
  label: string;
  description?: string;
  keywords?: string[];
  kind: "resume" | "search" | "navigation" | "offline";
  run: () => void;
};

function resumeDescription(
  entry: LumaResumeEntry,
  translate: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const episode = entry.ref.episode;
  const episodeLabel = episode ? `S${episode.season} · E${String(episode.episode).padStart(2, "0")}` : null;
  const seconds = Math.max(0, Math.ceil((entry.durationMs - entry.positionMs) / 1000));
  let remaining: string | null = null;
  if (seconds > 0 && seconds < 60) remaining = translate("{s}s left", { s: seconds });
  else if (seconds >= 60 && seconds < 3600) remaining = translate("{m}m left", { m: Math.ceil(seconds / 60) });
  else if (seconds >= 3600) {
    const minutes = Math.ceil(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    remaining = rest
      ? translate("{h}h {m}m left", { h: hours, m: rest })
      : translate("{h}h left", { h: hours });
  }
  return [episodeLabel, entry.presentation.episodeTitle, remaining, translate("Local only")]
    .filter(Boolean)
    .join(" · ");
}

export function CommandPalette() {
  const t = useT();
  const view = useView();
  const search = useSearch();
  const luma = useLuma();
  const { locked: parentalLocked, hiddenTabs } = useParental();
  const { activeProfile } = useProfiles();
  const { settings } = useSettings();
  const kid = activeProfile?.kid ?? null;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const mac = isMacDesktop();
  const nativeDesktop = hasNativeDesktopUx();
  const pending = useRef<symbol | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);

  // Close immediately if a kid profile becomes active.
  useEffect(() => {
    if (kid && open) setOpen(false);
  }, [kid, open]);

  // Ouverture globale via Cmd+K (macOS) / Ctrl+K (Windows/Linux).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.shiftKey) return;
      if (kid || document.querySelector('[data-curfew-lock="true"]')) return;
      if (!open && document.querySelector('[aria-modal="true"]:not([hidden]), dialog[open]')) return;
      const key = e.key.toLowerCase();
      if (mac && !view.player && e.metaKey && !e.ctrlKey && (key === "," || key === "j")) {
        if (key === "," && parentalLocked) return;
        if (key === "j" && parentalLocked && hiddenTabs.library) return;
        e.preventDefault();
        setOpen(false);
        if (key === ",") view.openSettings();
        else view.setView("downloads");
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mac, open, view, kid, parentalLocked, hiddenTabs.library]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSel(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      pending.current = null;
      window.clearTimeout(id);
      document.body.style.overflow = prev;
    };
  }, [open]);

  const commands: Command[] = useMemo(() => {
    const go = (run: () => void) => () => {
      run();
      setOpen(false);
    };
    if (!open || kid) return [];
    const hideContent = settings?.hideContent;
    const isBlocked = (tab?: LockableTab, hideKey?: "anime" | "liveTv" | "sports"): boolean =>
      Boolean((parentalLocked && tab && hiddenTabs?.[tab]) || (hideKey && hideContent?.[hideKey]));
    const libraryBlocked = isBlocked("library");
    const settingsBlocked = parentalLocked;
    const playOffline = async (item: DownloadItem) => {
      const request = Symbol();
      pending.current = request;
      const player = await validatedDownloadSource(item).catch(() => null);
      if (request !== pending.current) return;
      const live = downloadSnapshot().find(entry => entry.id === item.id);
      setOpen(false);
      if (player && live?.status === "done" && live.path === item.path) {
        view.openPlayer(player);
      } else {
        emitAppFeedback({
          kind: "error", text: t("This file is missing or incomplete. Download it again from the title page."),
          action: libraryBlocked ? undefined : { label: t("Open downloads"), onAction: () => view.setView("downloads") },
        });
      }
    };
    const offline = nativeDesktop && !libraryBlocked && query.trim()
      ? downloadSnapshot().filter(item => item.status === "done").map((item): Command => {
          const episode = item.season != null && item.episode != null
            ? "S" + item.season + " E" + String(item.episode).padStart(2, "0") : "";
          return {
            id: "offline-" + item.id,
            label: [item.title, episode].filter(Boolean).join(" · "),
            description: [t("Watch offline"), item.subtitle].filter(Boolean).join(" · "),
            keywords: [item.subtitle ?? "", episode.replace(" ", ""), t("Watch offline"), "offline"],
            kind: "offline",
            run: () => { void playOffline(item); },
          };
        })
      : [];
    const resume =
      !libraryBlocked && luma.document.preferences.rememberActivity ? luma.document.resumes[0] : undefined;
    const navigation = (id: string, label: string, run: () => void, keywords: string[] = []): Command => ({
      id,
      label,
      keywords,
      kind: "navigation",
      run: go(run),
    });
    const allCatalogBlocked =
      isBlocked("movies") && isBlocked("shows") && isBlocked("anime", "anime") && isBlocked("liveTv", "liveTv");
    return [
      ...offline,
      ...(resume
        ? [{
            id: "luma-resume",
            label: t("Resume {title} with LUMA", { title: resume.presentation.title }),
            description: resumeDescription(resume, t),
            keywords: ["resume", "continue", "watch", "play", "up next", "queue", "à suivre", resume.presentation.title],
            kind: "resume" as const,
            run: go(() => {
              const target = resolveLumaResumeTarget(resume);
              if (target.kind === "missing-local") {
                lumaStore().clearResume(resume.id);
                emitAppFeedback({ kind: "info", text: t("This local file is no longer in your library.") });
              } else if (target.kind === "local") {
                view.openPlayer(target.player);
              } else {
                view.openPicker(target.meta, target.episode, { autoPlay: true, resume: true });
              }
            }),
          }]
        : []),
      ...(!allCatalogBlocked
        ? [{
            id: "global-search",
            label: t("common.search"),
            description: t("search.placeholder"),
            keywords: ["find", "movie", "show", "person", "addon"],
            kind: "search" as const,
            run: go(() => {
              search.clear();
              search.setOpen(true);
            }),
          }]
        : []),
      navigation("home", t("nav.home"), () => view.setView("home"), ["start"]),
      ...(!isBlocked("discover")
        ? [navigation("discover", t("nav.discover"), () => view.setView("discover"), ["browse", "explore"])]
        : []),
      ...(nativeDesktop && !libraryBlocked
        ? [navigation("downloads", t("nav.downloads"), () => view.setView("downloads"), ["offline", t("Watch offline")])]
        : []),
      ...(nativeDesktop && !settingsBlocked
        ? [navigation("settings", t("nav.settings"), () => view.openSettings(), ["preferences", "options"])]
        : []),
      ...(!isBlocked("movies")
        ? [navigation("movies", t("nav.movies"), () => view.setView("movies"), ["film", "cinema"])]
        : []),
      ...(!isBlocked("shows")
        ? [navigation("shows", t("nav.shows"), () => view.setView("shows"), ["series", "tv"])]
        : []),
      ...(!isBlocked("anime", "anime")
        ? [navigation("anime", t("nav.anime"), () => view.setView("anime"))]
        : []),
      ...(!isBlocked("liveTv", "liveTv")
        ? [navigation("live", t("nav.live"), () => view.setView("live"), ["channel", "iptv"])]
        : []),
      ...(!isBlocked("sports", "sports")
        ? [navigation("sports", t("nav.sports"), () => view.setView("sports"), ["match", "game"])]
        : []),
      ...(!isBlocked("liveTv", "liveTv")
        ? [navigation("vod", t("nav.playlists"), () => view.setView("vod"))]
        : []),
      ...(!isBlocked("calendar")
        ? [navigation("calendar", t("nav.calendar"), () => view.setView("calendar"), ["schedule"])]
        : []),
      ...(!libraryBlocked
        ? [navigation("library", t("nav.library"), () => view.setView("library"), ["saved", "local"])]
        : []),
      ...(!nativeDesktop && CAPABILITIES.nativeDownloads && !libraryBlocked
        ? [navigation("downloads", t("nav.downloads"), () => view.setView("downloads"), ["offline"])]
        : []),
      ...(!libraryBlocked
        ? [
            navigation("collections", t("Collections"), () => view.openCollections(), ["saved"]),
            navigation("queue", t("Discovery Queue"), () => view.openQueue(), ["next"]),
            navigation("stats", t("Stats"), () => view.openStats(), ["history", "activity"]),
          ]
        : []),
      ...(!isBlocked("addons")
        ? [navigation("addons", t("nav.addons"), () => view.setView("addons"), ["extensions"])]
        : []),
      ...(!nativeDesktop && !settingsBlocked
        ? [navigation("settings", t("nav.settings"), () => view.openSettings(), ["preferences", "options"])]
        : []),
    ];
  }, [open, kid, parentalLocked, hiddenTabs, settings?.hideContent, query, nativeDesktop, luma.document.preferences.rememberActivity, luma.document.resumes, search, t, view]);

  const filtered = useMemo(() => {
    const ranked = rankCommands<Command>(commands, query);
    return nativeDesktop ? ranked.slice(0, 40) : ranked;
  }, [commands, query, nativeDesktop]);

  useEffect(() => {
    if (sel >= filtered.length) setSel(filtered.length > 0 ? filtered.length - 1 : 0);
  }, [filtered.length, sel]);

  useEffect(() => {
    const option = filtered[sel];
    if (!open || !option) return;
    document.getElementById(`cmdp-opt-${option.id}`)?.scrollIntoView({ block: "nearest" });
  }, [filtered, open, sel]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => (filtered.length ? (s + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => (filtered.length ? (s - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[sel]?.run();
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-start justify-center bg-canvas/75 px-4 pt-[10dvh] backdrop-blur-md"
      onMouseDown={() => setOpen(false)}
    >
      <div
        ref={dialogRef}
        data-command-palette={nativeDesktop ? "" : undefined}
        data-local-keyboard
        role="dialog"
        aria-modal="true"
        aria-label={t("Command palette")}
        className="w-full max-w-[38rem] overflow-hidden rounded-[1.4rem] border border-edge/70 bg-elevated/95 shadow-[0_32px_90px_-32px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-edge/70 px-5">
          <Search size={17} strokeWidth={1.9} className="shrink-0 text-ink-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              pending.current = null;
              setQuery(e.target.value);
              setSel(0);
            }}
            placeholder={nativeDesktop ? t("Find a command or a download") : t("Jump to…")}
            aria-label={t("Jump to…")}
            role="combobox"
            aria-expanded
            aria-controls="command-palette-list"
            aria-activedescendant={filtered[sel] ? `cmdp-opt-${filtered[sel].id}` : undefined}
            className="h-14 flex-1 bg-transparent text-[14px] font-medium text-ink outline-none placeholder:font-normal placeholder:text-ink-subtle"
          />
          <kbd className="hidden rounded-md border border-edge/70 bg-surface/80 px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle sm:block">esc</kbd>
        </div>
        <div
          ref={listRef}
          id="command-palette-list"
          role="listbox"
          aria-label={t("Command palette")}
          className="max-h-[54dvh] overflow-y-auto p-2"
        >
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-ink-subtle">{t("No matches")}</div>
          ) : (
            filtered.map((c, i) => (
              <button
                key={c.id}
                id={`cmdp-opt-${c.id}`}
                type="button"
                role="option"
                aria-selected={i === sel}
                tabIndex={-1}
                onMouseDown={event => event.preventDefault()}
                onMouseEnter={() => setSel(i)}
                onClick={() => c.run()}
                className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.995] ${
                  i === sel
                    ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35"
                    : "text-ink-muted hover:bg-surface/80 hover:text-ink"
                }`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.7rem] border ${
                  i === sel || c.kind === "resume"
                    ? "border-accent/35 bg-accent/14 text-accent"
                    : c.kind === "search"
                      ? "border-edge/70 bg-surface text-ink"
                      : "border-edge/70 bg-surface/80 text-ink-subtle"
                }`}>
                  {c.kind === "offline" ? <Film size={16} /> : c.id === "downloads" ? <Download size={16} />
                    : c.id === "settings" ? <Settings2 size={16} /> : c.kind === "resume" ? <Play size={14} fill="currentColor" />
                    : c.kind === "search" ? <Search size={14} /> : <ArrowUpRight size={14} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-current">{c.label}</span>
                  {c.description ? <span className="mt-0.5 block truncate text-[11.5px] font-normal text-ink-subtle">{c.description}</span> : null}
                </span>
                {mac && !view.player && (c.id === "downloads" || c.id === "settings") && (
                  <kbd className="text-xs text-ink-subtle">{c.id === "downloads" ? "⌘J" : "⌘,"}</kbd>
                )}
                {i === sel && <CornerDownLeft size={14} strokeWidth={1.9} className="shrink-0 text-accent" />}
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-edge/70 px-5 py-2 text-[10.5px] text-ink-subtle">
          <span className="font-medium tracking-wide">{nativeDesktop ? t("Command palette") : "VAYRA COMMAND"}</span>
          <span className="flex items-center gap-3 font-mono"><span>↑↓</span><span>↵</span></span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
