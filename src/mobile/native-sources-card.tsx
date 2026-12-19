import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Sparkles,
} from "lucide-react";
import { openInstallerViewport } from "@/components/installer-viewport";
import { installFromUrl, loadInstalled } from "@/lib/addon-store";
import {
  NATIVE_DEBRID_PROVIDERS,
  NATIVE_STARTER_FREE_SOURCES,
  describeNativeDebridSources,
  nativeDebridProviderMeta,
  type NativeDebridProviderId,
} from "@/lib/addons-store/native-source-builder";
import { hasAndroidAddonBrowser } from "@/lib/android-addon-browser";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { openUrl } from "@/lib/window";
import { haptic } from "./haptics";

type SourceSyncStatus =
  | { state: "idle" }
  | { state: "updating" }
  | { state: "installed" }
  | { state: "error"; message: string };

function readInstalledIds(): Set<string> {
  return new Set(loadInstalled().map((a) => a.id));
}

function initialProviderFor(settings: ReturnType<typeof useSettings>["settings"]): NativeDebridProviderId {
  for (const p of NATIVE_DEBRID_PROVIDERS) {
    if ((settings[p.settingsKey] ?? "").trim().length > 0) return p.id;
  }
  return "rd";
}

export function NativeSourcesCard({
  onSynced,
}: {
  onSynced?: () => void;
}) {
  const t = useT();
  const { settings, update } = useSettings();
  const [provider, setProvider] = useState<NativeDebridProviderId>(() => initialProviderFor(settings));
  const [keyDraft, setKeyDraft] = useState<string>(() => settings[nativeDebridProviderMeta(initialProviderFor(settings)).settingsKey] ?? "");
  const [showKey, setShowKey] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<Record<string, SourceSyncStatus>>({});
  const [freeOpen, setFreeOpen] = useState(false);
  const [freeStatus, setFreeStatus] = useState<Record<string, SourceSyncStatus>>({});
  const [installedIds, setInstalledIds] = useState<Set<string>>(() => readInstalledIds());

  useEffect(() => {
    const refresh = () => setInstalledIds(readInstalledIds());
    window.addEventListener("vayra:addons-changed", refresh);
    return () => window.removeEventListener("vayra:addons-changed", refresh);
  }, []);

  const meta = nativeDebridProviderMeta(provider);
  const nativeBrowserReady = hasAndroidAddonBrowser();

  const plannedSources = useMemo(
    () => describeNativeDebridSources(provider, keyDraft, settings.preferredLanguages),
    [provider, keyDraft, settings.preferredLanguages],
  );

  const selectProvider = (next: NativeDebridProviderId) => {
    haptic("tick");
    setProvider(next);
    setKeyDraft(settings[nativeDebridProviderMeta(next).settingsKey] ?? "");
    setSyncStatus({});
  };

  const installAndSync = async () => {
    const trimmed = keyDraft.trim();
    if (!trimmed || syncing) return;
    haptic("confirm");
    setSyncing(true);
    update({ [meta.settingsKey]: trimmed });

    const targets = describeNativeDebridSources(provider, trimmed, settings.preferredLanguages);
    const initial: Record<string, SourceSyncStatus> = {};
    for (const src of targets) initial[src.id] = { state: "idle" };
    setSyncStatus(initial);

    let anyInstalled = false;
    for (const src of targets) {
      setSyncStatus((prev) => ({ ...prev, [src.id]: { state: "updating" } }));
      try {
        const result = await installFromUrl(src.url);
        anyInstalled = true;
        setSyncStatus((prev) => ({ ...prev, [src.id]: { state: "installed" } }));
        window.dispatchEvent(
          new CustomEvent("vayra:addons-changed", {
            detail: { id: result.addon.manifest.id, installed: true },
          }),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : t("Install failed.");
        setSyncStatus((prev) => ({ ...prev, [src.id]: { state: "error", message } }));
      }
    }

    setInstalledIds(readInstalledIds());
    if (anyInstalled) onSynced?.();
    setSyncing(false);
  };

  const installFreeSource = async (id: string, url: string) => {
    if (freeStatus[id]?.state === "updating") return;
    haptic("confirm");
    setFreeStatus((prev) => ({ ...prev, [id]: { state: "updating" } }));
    try {
      const result = await installFromUrl(url);
      setFreeStatus((prev) => ({ ...prev, [id]: { state: "installed" } }));
      setInstalledIds(readInstalledIds());
      window.dispatchEvent(
        new CustomEvent("vayra:addons-changed", {
          detail: { id: result.addon.manifest.id, installed: true },
        }),
      );
      onSynced?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Install failed.");
      setFreeStatus((prev) => ({ ...prev, [id]: { state: "error", message } }));
    }
  };

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-edge-soft/75 bg-[#111F2C] p-4 shadow-[0_12px_32px_-20px_rgba(0,0,0,0.65)]">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent/16 text-accent ring-1 ring-inset ring-accent/35">
          <Sparkles size={19} strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="type-callout font-semibold text-ink">{t("Set up playback sources")}</h2>
          <p className="type-footnote leading-snug text-ink-muted">
            {t("Pick your debrid service and paste your API key to install Torrentio and Comet directly on this phone.")}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("Debrid provider")}>
        {NATIVE_DEBRID_PROVIDERS.map((p) => {
          const active = provider === p.id;
          const hasSavedKey = (settings[p.settingsKey] ?? "").trim().length > 0;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectProvider(p.id)}
              className={`flex h-11 items-center gap-1.5 rounded-full px-3.5 type-footnote font-semibold transition-colors ${
                active
                  ? "bg-accent/18 text-ink ring-1 ring-inset ring-accent/45"
                  : "bg-[#0C141B]/70 text-ink-muted ring-1 ring-inset ring-white/10 active:bg-elevated"
              }`}
            >
              <span>{p.label}</span>
              {hasSavedKey && <Check size={13} strokeWidth={2.8} className="text-accent" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="vayra-native-debrid-key" className="type-footnote font-medium text-ink-muted">
            {t("{provider} API key", { provider: meta.label })}
          </label>
          <button
            type="button"
            onClick={() => openUrl(meta.keyHelpUrl)}
            className="flex min-h-11 items-center gap-1 px-2 type-footnote font-medium text-accent active:opacity-80"
          >
            <span>{t("Get key")}</span>
            <ExternalLink size={12} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
        <div className="flex h-12 items-center gap-1 rounded-xl border border-edge-soft/75 bg-[#0C141B] ps-3.5 pe-1 focus-within:border-accent/60">
          <input
            id="vayra-native-debrid-key"
            type={showKey ? "text" : "password"}
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            placeholder={t("Paste your API key")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent type-body text-ink outline-none placeholder:text-ink-subtle"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            aria-label={showKey ? t("Hide key") : t("Show key")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-subtle active:bg-elevated active:text-ink"
          >
            {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
      </div>

      <button
        type="button"
        disabled={!keyDraft.trim() || syncing}
        onClick={() => void installAndSync()}
        className="flex h-12 items-center justify-center gap-2 rounded-full bg-ink px-5 type-callout font-semibold text-canvas transition-transform active:scale-[0.98] disabled:opacity-45"
      >
        {syncing && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
        <span>{syncing ? t("Syncing sources…") : t("Install & sync sources")}</span>
      </button>

      {plannedSources.length > 0 && Object.keys(syncStatus).length > 0 && (
        <div className="flex flex-col divide-y divide-white/6 rounded-xl bg-[#0C141B]/65 px-3" role="status">
          {plannedSources.map((src) => {
            const st = syncStatus[src.id] ?? { state: "idle" };
            return (
              <div key={src.id} className="flex min-h-11 items-center justify-between gap-3 py-2">
                <span className="truncate type-footnote font-semibold text-ink">{src.name}</span>
                {st.state === "updating" ? (
                  <span className="flex shrink-0 items-center gap-1.5 type-footnote text-ink-muted">
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    {t("Installing…")}
                  </span>
                ) : st.state === "installed" ? (
                  <span className="flex shrink-0 items-center gap-1 type-footnote font-semibold text-success">
                    <Check size={14} strokeWidth={2.8} aria-hidden="true" />
                    {t("Source installed")}
                  </span>
                ) : st.state === "error" ? (
                  <span className="flex min-w-0 items-center gap-1 truncate type-footnote text-danger" title={st.message}>
                    <AlertCircle size={13} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{st.message}</span>
                  </span>
                ) : (
                  <span className="type-footnote text-ink-subtle">{t("Waiting…")}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {nativeBrowserReady && (
        <button
          type="button"
          onClick={() => openInstallerViewport("https://torrentio.strem.fun/configure", "Torrentio")}
          className="flex h-11 items-center justify-center gap-2 rounded-full border border-edge-soft/80 bg-[#0C141B]/60 px-4 type-footnote font-semibold text-ink-muted active:bg-elevated active:text-ink"
        >
          <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>{t("Open addon configurator")}</span>
        </button>
      )}

      <div className="border-t border-white/8 pt-2">
        <button
          type="button"
          aria-expanded={freeOpen}
          onClick={() => {
            haptic("tick");
            setFreeOpen((v) => !v);
          }}
          className="flex h-11 w-full items-center justify-between gap-2 rounded-xl px-1 text-start type-callout font-semibold text-ink-muted active:text-ink"
        >
          <span>{t("Without debrid (free)")}</span>
          <ChevronDown
            size={18}
            className={`shrink-0 transition-transform duration-200 ${freeOpen ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
        {freeOpen && (
          <div className="mt-2 flex flex-col divide-y divide-white/6 rounded-xl bg-[#0C141B]/65">
            {NATIVE_STARTER_FREE_SOURCES.map((src) => {
              const st = freeStatus[src.id];
              const isInstalled = st?.state === "installed" || installedIds.has(src.id);
              const busy = st?.state === "updating";
              return (
                <div key={src.id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate type-footnote font-semibold text-ink">{src.name}</p>
                    <p className="line-clamp-2 type-micro text-ink-subtle">
                      {st?.state === "error" ? st.message : t(src.description)}
                    </p>
                  </div>
                  {isInstalled ? (
                    <span className="flex h-11 shrink-0 items-center gap-1 rounded-full bg-success/15 px-3 type-footnote font-semibold text-success">
                      <Check size={14} strokeWidth={2.8} aria-hidden="true" />
                      {t("Source installed")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void installFreeSource(src.id, src.url)}
                      className="flex h-11 min-w-[4.75rem] shrink-0 items-center justify-center rounded-full bg-ink px-4 type-footnote font-semibold text-canvas active:scale-95 disabled:opacity-60"
                    >
                      {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : t("Install")}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
