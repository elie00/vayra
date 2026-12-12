import { Check, Languages, Loader2, Search as SearchIcon, SlidersHorizontal, Timer, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Flag } from "@/components/flag";
import { LANGUAGES, useT, useUiLanguage } from "@/lib/i18n";
import { triggerManualAutoSync, useAutoSyncState } from "@/lib/player/auto-sync-state";
import { useImportedSubs } from "@/lib/player/imported-subs";
import { openSyncBar } from "@/lib/player/sub-sync";
import { useSettings } from "@/lib/settings";
import { filterToPreferredSubLangs, languageName } from "@/lib/subtitles/language";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { haptic } from "@/mobile/haptics";
import { useSheetClose } from "@/mobile/sheet-presence";
import { useSheetDrag } from "@/mobile/use-sheet-drag";
import { SearchSection } from "./search-section";
import type { SubtitleMenuProps } from "./types";
import { groupByLang, isLocalSubtitleTrack, variantTitle } from "./utils";

const ALL_LANGS = "__all__";

/**
 * Mobile/Android subtitle picker sheet. Bottom sheet in portrait so the video
 * stays visible above; side panel in landscape. Notifies `SubtitleOverlay` via
 * `mobileSubSheetOpen` and `vayra:mobile-sub-sheet` so portrait subtitles lift
 * above the sheet.
 */
export function MobileSubtitleSheet(props: SubtitleMenuProps & { onClose: () => void }) {
  const tr = useT();
  const { tracks, selectedId, delaySec, onSelect, onClose, onOpenStyleBar, onTranslate } = props;
  const { settings } = useSettings();
  const importedSubs = useImportedSubs();
  const autoSync = useAutoSyncState();
  const [closing, close] = useSheetClose(onClose);
  const sheetRef = useRef<HTMLElement>(null);
  useSheetDrag(sheetRef, close, !closing);
  useFocusTrap(sheetRef, !closing);

  const [activeLang, setActiveLang] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const uiLang = useUiLanguage();
  const targetLabel = LANGUAGES.find((l) => l.code === uiLang)?.nativeLabel ?? uiLang;

  useEffect(() => {
    document.documentElement.dataset.mobileSubSheetOpen = "true";
    window.dispatchEvent(new CustomEvent("vayra:mobile-sub-sheet", { detail: { open: true } }));
    return () => {
      delete document.documentElement.dataset.mobileSubSheetOpen;
      window.dispatchEvent(new CustomEvent("vayra:mobile-sub-sheet", { detail: { open: false } }));
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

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

  const allLangs = activeLang === ALL_LANGS;
  const activeGroup = useMemo(
    () => groups.find((g) => g.langKey === activeLang) ?? null,
    [groups, activeLang],
  );
  const displayedTracks = allLangs ? visibleTracks : (activeGroup?.variants ?? []);
  const offSelected = selectedId == null;

  return (
    <div
      data-closing={closing ? "" : undefined}
      className={`${closing ? "" : "pointer-events-auto "}fixed inset-0 z-[60]`}
    >
      <button
        type="button"
        aria-label={tr("Close")}
        onClick={close}
        className="vayra-scrim absolute inset-0 bg-black/35"
      />
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={tr("Subtitles")}
        className="vayra-sheet absolute inset-x-0 bottom-0 flex max-h-[55vh] flex-col rounded-t-[28px] border-t border-white/12 bg-[#0e1a26]/95 pb-[var(--vayra-safe-bottom,0px)] text-white backdrop-blur-xl landscape:inset-y-0 landscape:start-auto landscape:w-[min(380px,48%)] landscape:max-h-none landscape:rounded-none landscape:rounded-s-[28px] landscape:border-s landscape:border-t-0 landscape:pe-[var(--vayra-safe-right,0px)]"
      >
        <div aria-hidden className="flex shrink-0 justify-center pt-2.5 landscape:hidden">
          <span className="h-1 w-8 rounded-full bg-white/25" />
        </div>

        <header className="flex h-14 shrink-0 items-center justify-between ps-5 pe-2">
          <div className="flex items-center gap-2">
            <h2 className="type-title-3 font-semibold">{tr("Subtitles")}</h2>
            {visibleTracks.length > 0 && (
              <span className="text-[12px] tabular-nums text-white/55">{visibleTracks.length}</span>
            )}
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={tr("Close")}
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/75 active:bg-white/12"
          >
            <X size={20} />
          </button>
        </header>

        {/* Quick actions */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-2.5">
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              openSyncBar();
              close();
            }}
            className="relative flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.08] px-3.5 text-[12.5px] font-medium text-white/80 active:scale-95 active:bg-white/14"
          >
            <Timer size={15} />
            <span>{tr("Subtitle sync")}</span>
            {delaySec !== 0 && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
          </button>

          {autoSync.canTrigger && (
            <button
              type="button"
              disabled={autoSync.status === "analyzing"}
              onClick={() => {
                haptic("tick");
                triggerManualAutoSync();
              }}
              className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.08] px-3.5 text-[12.5px] font-medium text-white/80 active:scale-95 disabled:opacity-60"
            >
              {autoSync.status === "analyzing" ? (
                <Loader2 size={14} className="animate-spin text-white" />
              ) : (
                <Wand2 size={14} className="text-white" />
              )}
              <span>{tr("Auto-Sync")}</span>
            </button>
          )}

          {onOpenStyleBar && (
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                onOpenStyleBar();
                close();
              }}
              className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.08] px-3.5 text-[12.5px] font-medium text-white/80 active:scale-95"
            >
              <SlidersHorizontal size={15} />
              <span>{tr("Subtitle appearance")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setSearchOpen((v) => !v);
            }}
            aria-pressed={searchOpen}
            className={`flex min-h-[40px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium active:scale-95 ${
              searchOpen ? "bg-accent/18 text-white ring-1 ring-accent/45" : "border border-white/12 bg-white/[0.08] text-white/80"
            }`}
          >
            <SearchIcon size={15} />
            <span>{searchOpen ? tr("Hide search") : tr("Find more subtitles")}</span>
          </button>

          {onTranslate && selectedId != null && (
            <button
              type="button"
              disabled={translating}
              onClick={async () => {
                if (translating) return;
                haptic("tick");
                setTranslating(true);
                setTranslateError(null);
                const r = await onTranslate(uiLang);
                setTranslating(false);
                if (!r.ok) {
                  setTranslateError(r.error ?? tr("Translation failed. Check provider settings."));
                  return;
                }
                close();
              }}
              className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.08] px-3.5 text-[12.5px] font-medium text-white active:scale-95 disabled:opacity-60"
            >
              {translating ? <Loader2 size={14} className="animate-spin" /> : <Languages size={14} />}
              <span>
                {translating
                  ? tr("Translating…")
                  : tr("Translate subtitles to {lang}", { lang: targetLabel })}
              </span>
            </button>
          )}
        </div>

        {autoSync.canTrigger && autoSync.status !== "idle" && (
          <div className="shrink-0 px-5 pb-2 text-[12px] text-white/70">
            {autoSync.status === "analyzing"
              ? tr("Syncing subtitles…")
              : autoSync.status === "synced"
                ? autoSync.offsetSec === 0 || autoSync.offsetSec == null
                  ? tr("Already in sync")
                  : tr("Synced ({offset})", {
                      offset: `${autoSync.offsetSec >= 0 ? "+" : ""}${autoSync.offsetSec.toFixed(1)}s`,
                    })
                : tr("Could not auto-sync")}
          </div>
        )}

        {translateError && (
          <div className="shrink-0 bg-danger/10 px-5 py-1.5 text-[12px] text-rose-300">
            {translateError}
          </div>
        )}

        {!searchOpen && (
          <div className="flex shrink-0 items-center gap-2 overflow-x-auto px-4 pb-3">
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                onSelect(null);
                close();
              }}
              aria-pressed={offSelected}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors active:scale-95 ${
                offSelected ? "bg-accent/18 text-white ring-1 ring-accent/45" : "bg-white/[0.08] text-white/80"
              }`}
            >
              {tr("Off")}
            </button>

            {groups.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  haptic("tick");
                  setActiveLang(ALL_LANGS);
                }}
                aria-pressed={allLangs}
                className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors active:scale-95 ${
                  allLangs ? "bg-accent/18 text-white ring-1 ring-accent/45" : "bg-white/[0.08] text-white/80"
                }`}
              >
                <Languages size={14} />
                <span>{tr("All")}</span>
                <span className="text-[11px] tabular-nums opacity-70">{visibleTracks.length}</span>
              </button>
            )}

            {groups.map((g) => {
              const isActive = activeLang === g.langKey;
              return (
                <button
                  key={g.langKey}
                  type="button"
                  onClick={() => {
                    haptic("tick");
                    setActiveLang(g.langKey);
                  }}
                  aria-pressed={isActive}
                  className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors active:scale-95 ${
                    isActive ? "bg-accent/18 text-white ring-1 ring-accent/45" : "bg-white/[0.08] text-white/80"
                  }`}
                >
                  <Flag language={g.langDisplay} size="sm" showLabel={false} />
                  <span>{g.langDisplay}</span>
                  <span className="text-[11px] tabular-nums opacity-70">{g.variants.length}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="min-h-0 grow basis-0 overflow-y-auto overscroll-contain pb-3">
          {searchOpen ? (
            <SearchSection {...props} />
          ) : displayedTracks.length === 0 ? (
            <p className="px-5 py-6 text-[13.5px] text-white/70">
              {tr("No subtitles found.")}
            </p>
          ) : (
            <div className="flex flex-col gap-1 px-3">
              {displayedTracks.map((t) => {
                const selected = t.id === selectedId;
                const label = variantTitle(t);
                const langLabel = t.lang ? languageName(t.lang) : tr("Unknown");
                const metaParts: string[] = [
                  langLabel,
                  t.external ? tr("External") : tr("Embedded"),
                ];
                if (t.codec) metaParts.push(t.codec.toUpperCase());
                if (t.forced) metaParts.push(tr("Forced"));
                if (t.hearingImpaired) metaParts.push(tr("HI/SDH"));
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      haptic("tick");
                      onSelect(t.id);
                      close();
                    }}
                    aria-pressed={selected}
                    className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-start transition-colors active:bg-white/14 ${
                      selected ? "bg-accent/18 text-white ring-1 ring-accent/45" : "hover:bg-white/[0.08]"
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                        selected ? "bg-white text-[#0c141b]" : "bg-white/10 text-white/55"
                      }`}
                    >
                      {selected ? <Check size={12} strokeWidth={3} /> : null}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium text-white">{label}</p>
                      <p className="truncate text-[11.5px] text-white/55">
                        {metaParts.join(" · ")}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
