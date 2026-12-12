import { Check, FolderOpen, Languages, Loader2, Search as SearchIcon, SlidersHorizontal, Sparkles, Timer, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Flag } from "@/components/flag";
import { triggerManualAutoSync, useAutoSyncState } from "@/lib/player/auto-sync-state";
import { markImportedSub, useImportedSubs } from "@/lib/player/imported-subs";
import { LANGUAGES, useT, useUiLanguage } from "@/lib/i18n";
import { openSyncBar } from "@/lib/player/sub-sync";
import { useSettings } from "@/lib/settings";
import { filterToPreferredSubLangs } from "@/lib/subtitles/language";
import { Tooltip } from "../transport/tooltip";
import { SearchSection } from "./search-section";
import { VariantRow } from "./variant-row";
import type { SubtitleMenuProps } from "./types";
import { groupByLang, isLocalSubtitleTrack, isVeryNewRelease } from "./utils";

type SourceFilter = "all" | "embedded" | "external";
const ALL_LANGS = "__all__";

export function MenuBody(props: SubtitleMenuProps & { onClose: () => void }) {
  const tr = useT();
  const { tracks, selectedId, onSelect, onClose, delaySec, metaReleaseDate, onOpenStyleBar } = props;
  const { settings } = useSettings();
  const importedSubs = useImportedSubs();
  const autoSync = useAutoSyncState();
  const filterPreferred =
    (settings as { filterSubtitlesToPreferredLangs?: boolean }).filterSubtitlesToPreferredLangs === true;
  const visibleTracks = useMemo(
    () =>
      filterToPreferredSubLangs(tracks, {
        enabled: filterPreferred,
        preferredSubLangs: settings.preferredSubLangs,
        preferredLanguages: settings.preferredLanguages,
        selectedId,
        isLocal: (t) => isLocalSubtitleTrack(t, importedSubs),
      }),
    [tracks, filterPreferred, settings.preferredSubLangs, settings.preferredLanguages, selectedId, importedSubs],
  );
  const groups = useMemo(() => groupByLang(visibleTracks), [visibleTracks]);
  const [searchSettled, setSearchSettled] = useState(false);
  const [activeLang, setActiveLang] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [hideHI, setHideHI] = useState(false);
  const [forcedOnly, setForcedOnly] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [justImported, setJustImported] = useState<string | null>(null);

  useEffect(() => {
    if (tracks.length > 0) return;
    setSearchSettled(false);
    const timer = setTimeout(() => setSearchSettled(true), 9000);
    return () => clearTimeout(timer);
  }, [tracks.length]);

  useEffect(() => {
    if (groups.length === 0) {
      setActiveLang(null);
      return;
    }
    if (activeLang === ALL_LANGS) return;
    if (!activeLang || !groups.some((g) => g.langKey === activeLang)) {
      const sel = groups.find((g) => g.variants.some((v) => v.id === selectedId));
      setActiveLang(sel?.langKey ?? groups[0].langKey);
    }
  }, [groups, activeLang, selectedId]);

  const veryNewMovie = useMemo(() => isVeryNewRelease(metaReleaseDate), [metaReleaseDate]);
  const allLangs = activeLang === ALL_LANGS;
  const activeGroup = useMemo(
    () => groups.find((g) => g.langKey === activeLang) ?? null,
    [groups, activeLang],
  );
  const visibleVariants = useMemo(() => {
    const list = allLangs ? visibleTracks : (activeGroup?.variants ?? []);
    return list.filter((t) => {
      if (sourceFilter === "embedded" && t.external) return false;
      if (sourceFilter === "external" && !t.external) return false;
      if (hideHI && t.hearingImpaired) return false;
      if (forcedOnly && !t.forced) return false;
      return true;
    });
  }, [allLangs, visibleTracks, activeGroup, sourceFilter, hideHI, forcedOnly]);

  const totalEmbedded = visibleTracks.filter((t) => !t.external).length;
  const totalExternal = visibleTracks.filter((t) => t.external).length;
  const offSelected = selectedId == null;
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const [localError, setLocalError] = useState<string | null>(null);
  const delayNonZero = delaySec !== 0;
  const uiLang = useUiLanguage();
  const targetLabel = LANGUAGES.find((l) => l.code === uiLang)?.nativeLabel ?? uiLang;
  const [translating, setTranslating] = useState(false);
  const onTranslate = props.onTranslate;

  const loadLocal = async () => {
    setLocalError(null);
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const path = await open({
        multiple: false,
        filters: [{ name: "Subtitles", extensions: ["srt", "ass", "ssa", "vtt", "sub"] }],
      });
      if (typeof path !== "string") return;
      const name = path.split(/[\\\/]/).pop() || tr("Local subtitle");
      const ok = await props.onAddSubtitle(path, undefined, name);
      if (ok === false) {
        setLocalError(tr("Couldn't load that subtitle file. Try another."));
        return;
      }
      markImportedSub(name);
      setActiveLang(ALL_LANGS);
      setJustImported(name);
      window.setTimeout(() => onClose(), 1700);
    } catch (e) {
      console.warn("[subtitles] local load failed", e);
      setLocalError(tr("Couldn't load that subtitle file. Try another."));
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* ── Header ── */}
      <header className="flex items-center justify-between border-b border-white/12 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="text-[13.5px] font-semibold text-white">{tr("Subtitles")}</span>
          {visibleTracks.length > 0 && (
            <span className="text-[11.5px] tabular-nums text-white/55">
              {visibleTracks.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {autoSync.canTrigger && (
            <Tooltip label={tr("Auto-Sync subtitle")} side="bottom" align="end">
              <button
                type="button"
                onClick={() => triggerManualAutoSync()}
                disabled={autoSync.status === "analyzing"}
                aria-label={tr("Auto-Sync")}
                className="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 text-[11.5px] font-semibold text-white/80 transition-colors hover:bg-white/[0.14] hover:text-white disabled:opacity-60"
              >
                {autoSync.status === "analyzing" ? (
                  <Loader2 size={13} strokeWidth={2.2} className="animate-spin text-white" />
                ) : (
                  <Wand2 size={13} strokeWidth={2} className="text-white" />
                )}
                <span>{tr("Auto-Sync")}</span>
              </button>
            </Tooltip>
          )}
          {/* ── Sync button → opens the floating player-level bar ── */}
          <Tooltip label={tr("Subtitle sync")} side="bottom" align="end">
            <button
              type="button"
              onClick={() => {
                openSyncBar();
                onClose();
              }}
              aria-label={tr("Subtitle sync")}
              className="relative flex h-9 w-9 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Timer size={16} strokeWidth={2} />
              {/* badge when delay is active */}
              {delayNonZero && (
                <span className="absolute end-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-white" />
              )}
            </button>
          </Tooltip>

          {/* ── Style bar button ── */}
          {onOpenStyleBar && (
            <button
              type="button"
              onClick={() => {
                onOpenStyleBar();
                onClose();
              }}
              aria-label={tr("Subtitle appearance")}
              className="flex h-9 w-9 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white"
            >
              <SlidersHorizontal size={18} strokeWidth={2} />
            </button>
          )}

          <button
            onClick={onClose}
            aria-label={tr("Close")}
            className="flex h-9 w-9 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>
      </header>

      {autoSync.canTrigger && autoSync.status !== "idle" && (
        <div className="flex shrink-0 items-center gap-2 border-b border-white/12 bg-white/[0.03] px-4 py-1.5 text-[11.5px]">
          {autoSync.status === "analyzing" && (
            <>
              <Loader2 size={12} className="animate-spin text-white" />
              <span className="text-white/70">{tr("Syncing subtitles…")}</span>
            </>
          )}
          {autoSync.status === "synced" && (
            <>
              <Check size={12} strokeWidth={2.5} className="text-emerald-400" />
              <span className="font-medium text-emerald-300">
                {autoSync.offsetSec === 0 || autoSync.offsetSec == null
                  ? tr("Already in sync")
                  : tr("Synced ({offset})", {
                      offset: `${autoSync.offsetSec >= 0 ? "+" : ""}${autoSync.offsetSec.toFixed(1)}s`,
                    })}
              </span>
            </>
          )}
          {(autoSync.status === "declined" || autoSync.status === "error") && (
            <span className="text-white/70">{tr("Could not auto-sync")}</span>
          )}
        </div>
      )}

      {/* ── Body ── */}
      <div className="flex min-h-0 flex-1">
        {/* Language sidebar */}
        <aside className="flex w-[128px] shrink-0 flex-col gap-0.5 overflow-y-auto border-e border-white/12 bg-white/[0.02] p-2">
          <button
            onClick={() => {
              if (offSelected) return;
              onSelect(null);
              onClose();
            }}
            disabled={offSelected}
            className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-start text-[12.5px] font-semibold transition-colors ${
              offSelected
                ? "text-white/45"
                : "bg-accent/18 text-white ring-1 ring-accent/45 hover:bg-accent/25"
            }`}
          >
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                offSelected ? "bg-white/10 text-white/45" : "bg-white text-[#0c141b]"
              }`}
            >
              {offSelected ? null : <Check size={9} strokeWidth={3} />}
            </span>
            {offSelected ? tr("Off") : tr("On")}
          </button>

          {groups.length > 0 && (
            <div className="mt-1.5 mb-0.5 px-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">
              {tr("Languages")}
            </div>
          )}
          {groups.length > 1 && (
            <button
              onClick={() => setActiveLang(ALL_LANGS)}
              className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-start text-[12.5px] font-medium transition-colors ${
                allLangs
                  ? "bg-accent/18 text-white ring-1 ring-accent/45"
                  : "text-white/70 hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              <Languages size={14} strokeWidth={2} className="shrink-0" />
              <span className="flex-1 truncate">{tr("All languages")}</span>
              <span className="text-[10.5px] tabular-nums text-white/50">{visibleTracks.length}</span>
            </button>
          )}
          {groups.map((g) => {
            const isActive = activeLang === g.langKey;
            const hasSelected = g.variants.some((v) => v.id === selectedId);
            return (
              <button
                key={g.langKey}
                onClick={() => setActiveLang(g.langKey)}
                className={`group flex items-center gap-2 rounded-md px-2.5 py-2 text-start text-[12.5px] transition-colors ${
                  isActive
                    ? "bg-accent/18 text-white ring-1 ring-accent/45"
                    : "text-white/70 hover:bg-white/[0.08] hover:text-white"
                }`}
              >
                <Flag language={g.langDisplay} size="sm" showLabel={false} />
                <span className="flex-1 truncate font-medium">{g.langDisplay}</span>
                {hasSelected && (
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-white" />
                )}
                <span className="text-[10.5px] tabular-nums text-white/50">
                  {g.variants.length}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Track list section */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!searchOpen && visibleTracks.length > 0 && (activeGroup || allLangs) && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-white/12 bg-white/[0.02] px-3 py-2">
              <Tab active={sourceFilter === "all"} onClick={() => setSourceFilter("all")}>
                {tr("All")} <Count value={visibleTracks.length} />
              </Tab>
              <Tab
                active={sourceFilter === "embedded"}
                onClick={() => setSourceFilter("embedded")}
                disabled={totalEmbedded === 0}
              >
                {tr("Embedded")} <Count value={totalEmbedded} />
              </Tab>
              <Tab
                active={sourceFilter === "external"}
                onClick={() => setSourceFilter("external")}
                disabled={totalExternal === 0}
              >
                {tr("External")} <Count value={totalExternal} />
              </Tab>
              <span className="ms-auto flex items-center gap-1">
                <ToggleChip
                  active={!hideHI}
                  onClick={() => setHideHI((v) => !v)}
                  label={tr("HI")}
                  hint={hideHI ? tr("Hidden") : tr("Shown")}
                />
                <ToggleChip
                  active={forcedOnly}
                  onClick={() => setForcedOnly((v) => !v)}
                  label={tr("Forced")}
                />
              </span>
            </div>
          )}

          {searchOpen ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <SearchSection {...props} />
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              {justImported && <ImportBanner name={justImported} />}
              {tracks.length === 0 ? (
                <EmptyState searchSettled={searchSettled} veryNewMovie={veryNewMovie} />
              ) : visibleVariants.length === 0 ? (
                <p className="px-5 py-6 text-[13.5px] text-white/70">
                  {tr("No tracks match these filters. Try toggling HI/SDH or Forced.")}
                </p>
              ) : (
                <div className="flex flex-col gap-0.5 p-2">
                  {visibleVariants.map((t) => (
                    <VariantRow
                      key={t.id}
                      track={t}
                      selected={t.id === selectedId}
                      onPick={() => {
                        onSelect(t.id);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {localError && (
            <div className="shrink-0 border-t border-white/12 bg-danger/10 px-3 py-1.5 text-[11.5px] text-rose-300">
              {localError}
            </div>
          )}

          {onTranslate && selectedId != null && (
            <button
              type="button"
              disabled={translating}
              onClick={async () => {
                if (translating) return;
                setTranslating(true);
                setLocalError(null);
                const r = await onTranslate(uiLang);
                setTranslating(false);
                if (!r.ok) {
                  setLocalError(r.error ?? tr("Translation failed. Check provider settings."));
                  return;
                }
                onClose();
              }}
              className="flex shrink-0 items-center gap-2 border-t border-white/12 px-3 py-2 text-start text-[12px] font-semibold text-white transition-colors hover:bg-white/[0.06] disabled:opacity-60"
            >
              {translating ? (
                <Loader2 size={12} strokeWidth={2.2} className="animate-spin" />
              ) : (
                <Languages size={12} strokeWidth={2.2} />
              )}
              {translating
                ? tr("Translating…")
                : tr("Translate subtitles to {lang}", { lang: targetLabel })}
            </button>
          )}

          <div className="flex shrink-0 items-stretch border-t border-white/12">
            <button
              onClick={() => setSearchOpen((v) => !v)}
              className="flex flex-1 items-center gap-2 px-3 py-2 text-start text-[12px] font-semibold text-white/70 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <SearchIcon size={12} strokeWidth={2.2} />
              {searchOpen ? tr("Hide search") : tr("Find more subtitles")}
            </button>
            {isTauri && (
              <Tooltip label={tr("Load a .srt or .ass from your computer")} align="end">
                <button
                  onClick={() => void loadLocal()}
                  className="flex h-full shrink-0 items-center gap-2 border-s border-white/12 px-3 py-2 text-[12px] font-semibold text-white/70 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <FolderOpen size={12} strokeWidth={2.2} />
                  {tr("Load file")}
                </button>
              </Tooltip>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

// ─── Helper components ────────────────────────────────────────────────────────

function Tab({
  active,
  onClick,
  disabled,
  children,
}: {
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
        active
          ? "bg-accent/18 text-white ring-1 ring-accent/45"
          : "text-white/70 hover:bg-white/[0.08] hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

function Count({ value }: { value: number }) {
  return <span className="text-[11.5px] tabular-nums text-white/55">{value}</span>;
}

function ToggleChip({
  active,
  onClick,
  label,
  hint,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      onClick={onClick}
      title={hint}
      className={`flex h-6 items-center rounded-full px-2 text-[11px] font-semibold transition-colors ${
        active ? "bg-white text-[#0c141b]" : "bg-white/10 text-white/70 hover:bg-white/18 hover:text-white"
      }`}
    >
      {label}
    </button>
  );
}

function ImportBanner({ name }: { name: string }) {
  const tr = useT();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <div
      className={`mx-2 mt-2 flex items-center gap-3 overflow-hidden rounded-xl border border-white/25 bg-white/12 px-3.5 py-2.5 transition-[transform,opacity,background-color,border-color,color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        shown ? "translate-y-0 scale-100 opacity-100" : "-translate-y-1 scale-[0.97] opacity-0"
      }`}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[#0c141b] shadow-[0_0_18px_-2px_rgba(255,255,255,0.45)]">
        <Check size={16} strokeWidth={3} />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] font-semibold text-white">{name}</span>
        <span className="text-[11px] font-medium text-[#bfd0df]">{tr("Imported and now playing")}</span>
      </div>
      <Sparkles size={15} className="ms-auto shrink-0 text-white" />
    </div>
  );
}

function EmptyState({ searchSettled, veryNewMovie }: { searchSettled: boolean; veryNewMovie: boolean }) {
  const tr = useT();
  if (!searchSettled) {
    return (
      <div className="flex items-center gap-2.5 px-5 py-6 text-[13.5px] text-white/70">
        <Loader2 size={14} className="animate-spin text-white/55" />
        {tr("Looking for subtitles…")}
      </div>
    );
  }
  if (veryNewMovie) {
    return (
      <div className="flex flex-col gap-1.5 px-5 py-6 text-[13.5px] leading-snug text-white/70">
        <span className="text-[14px] font-semibold text-white">{tr("Movie's too new")}</span>
        <span>{tr("Subtitles haven't been published yet. Try search below or check back in a few days.")}</span>
      </div>
    );
  }
  return (
    <p className="px-5 py-6 text-[13.5px] text-white/70">
      {tr("No subtitles found yet. Try the search at the bottom.")}
    </p>
  );
}
