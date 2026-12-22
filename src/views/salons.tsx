import { lazy, Suspense, useRef, useState } from "react";
import { ArrowLeft, RadioTower, Settings as SettingsIcon, Sparkles, Users } from "lucide-react";
import { useCira } from "@/lib/cira/provider";
import { useT } from "@/lib/i18n";
import { hasNativeDesktopUx } from "@/lib/platform";
import { useVara } from "@/lib/vara/provider";
import { useScrollMemory, useView } from "@/lib/view";
import { FriendsTab } from "./salons/friends-tab";
import { GroupsTab } from "./salons/groups-tab";
import { SalonsTab } from "./salons/salons-tab";

const GroupPickerModal = lazy(() =>
  import("@/components/together/group-picker-modal").then((m) => ({ default: m.GroupPickerModal })),
);

type SalonsSubTab = "rooms" | "groups" | "friends";

export function SalonsView({ active }: { active: boolean }) {
  const t = useT();
  const scrollRef = useRef<HTMLElement>(null);
  useScrollMemory("salons", scrollRef, active);

  const { status, me, autoProvisioning, retryProvision, inbox, refresh: refreshCira } = useCira();
  const { status: varaStatus, invitations, activeRoom, refresh: refreshVara } = useVara();
  const { openSettings, canGoBack, goBack, meta } = useView();
  const [tab, setTab] = useState<SalonsSubTab>("rooms");
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const backLabel = meta ? t("Back to {title}", { title: meta.name }) : t("common.back");

  const incomingInvitationsCount = invitations.filter((inv) => inv.direction === "incoming").length;

  const tabs: Array<{ id: SalonsSubTab; label: string; count?: number }> = [
    { id: "rooms", label: t("nav.salons"), count: incomingInvitationsCount > 0 ? incomingInvitationsCount : undefined },
    { id: "groups", label: t("Groups"), count: (inbox?.groupInvitationCount ?? 0) > 0 ? inbox?.groupInvitationCount : undefined },
    { id: "friends", label: t("Friends"), count: (inbox?.friendRequestCount ?? 0) > 0 ? inbox?.friendRequestCount : undefined },
  ];

  return (
    <main
      ref={scrollRef}
      className={`flex-1 overflow-y-auto px-5 pb-14 sm:px-8 lg:px-12 max-sm:pt-[calc(5rem+var(--harbor-status-bar,1.75rem))] ${
        hasNativeDesktopUx() ? "pt-16 lg:pt-20" : "pt-24 lg:pt-28"
      }`}
    >
      <div data-tauri-drag-region className="flex w-full flex-col gap-6">
        <header className="flex flex-col gap-5">
          {canGoBack && (
            <div className="flex items-center">
              <button
                type="button"
                onClick={goBack}
                className="mac-secondary-button inline-flex h-9 max-w-full items-center gap-2"
              >
                <ArrowLeft size={14} strokeWidth={2.1} className="dir-icon shrink-0" />
                <span className="truncate">{backLabel}</span>
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="vayra-kicker">{t("Circle")}</span>
              <h1 className="mac-page-title">{t("nav.salons")}</h1>
              <p className="max-w-[60ch] text-[14px] leading-relaxed text-ink-muted">
                {t("Private synchronized watch rooms, shared collections, and your close Circle.")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setGroupPickerOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/40 bg-accent/14 px-3 text-[12.5px] font-semibold text-ink transition-colors hover:bg-accent/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <Sparkles size={13} className="text-accent" aria-hidden />
                {t("What should we watch?")}
              </button>
              {me && activeRoom && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/14 px-3 py-1 text-[12px] font-medium text-accent ring-1 ring-accent/40">
                  <RadioTower size={12} aria-hidden />
                  {t("Room active")}
                </span>
              )}
              {me && (
                <button
                  type="button"
                  onClick={() => openSettings("cira")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-edge/70 bg-surface/85 px-3 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <SettingsIcon size={13} aria-hidden />
                  {t("Circle settings")}
                </button>
              )}
            </div>
          </div>

          {me && (
            <div
              role="tablist"
              aria-label={t("nav.salons")}
              className="vayra-pill-track w-fit flex-wrap"
            >
              {tabs.map((item) => {
                const selected = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(item.id)}
                    className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                      selected
                        ? "bg-accent/16 text-ink ring-1 ring-inset ring-accent/35 font-semibold"
                        : "text-ink-muted hover:bg-elevated/80 hover:text-ink"
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.count != null && item.count > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums ${
                          selected ? "bg-accent/20 text-accent" : "bg-accent/14 text-accent"
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {status === "signedOut" ? (
          <section className="vayra-surface flex flex-col items-start gap-3 p-6">
            <Users size={22} className="text-ink-muted" aria-hidden />
            <div className="flex flex-col gap-1">
              <h2 className="text-[16px] font-semibold text-ink">
                {t("Sign in to your VAYRA account")}
              </h2>
              <p className="max-w-[52ch] text-[13.5px] text-ink-muted">
                {t("Rooms, shared collections, and your Circle are tied to your private VAYRA identity.")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openSettings("account")}
              className="inline-flex h-10 items-center rounded-full bg-ink px-5 text-[13px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {t("Go to Account")}
            </button>
          </section>
        ) : status === "restricted" || status === "unavailable" ? (
          <section className="vayra-surface flex flex-col items-start gap-3 p-6">
            <h2 className="text-[16px] font-semibold text-ink">{t("Private beta access")}</h2>
            <p className="max-w-[54ch] text-[13.5px] text-ink-muted">
              {t("Rooms and Circle are currently limited to invited beta accounts.")}
            </p>
            <button
              type="button"
              onClick={() => openSettings("cira")}
              className="inline-flex h-10 items-center rounded-full border border-edge/70 bg-elevated/80 px-4 text-[13px] font-medium text-ink transition-colors hover:border-edge hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {t("Circle settings")}
            </button>
          </section>
        ) : status === "error" || (status === "ready" && varaStatus === "error") ? (
          <section
            role="alert"
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-danger/35 bg-danger/10 p-5"
          >
            <div className="flex flex-col gap-1">
              <h2 className="text-[15px] font-semibold text-ink">
                {t("Could not load Watch Rooms")}
              </h2>
              <p className="text-[13px] text-ink-muted">
                {t("Check your connection and try again.")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                void refreshCira();
                void refreshVara();
              }}
              className="mac-secondary-button"
            >
              {t("Try again")}
            </button>
          </section>
        ) : status === "loading" || (!me && autoProvisioning) ? (
          <div role="status" className="grid gap-4 sm:grid-cols-2" aria-label={t("Loading…")}>
            <p className="col-span-full text-[13.5px] text-ink-subtle">
              {autoProvisioning ? t("Setting up your VAYRA identity…") : t("Loading…")}
            </p>
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                aria-hidden
                className="h-28 animate-pulse rounded-2xl border border-edge/70 bg-surface/70"
              />
            ))}
          </div>
        ) : !me ? (
          <section className="vayra-surface flex flex-wrap items-center justify-between gap-4 p-5">
            <p className="text-[13px] text-ink-muted">
              {t("Your Circle identity could not be prepared automatically.")}
            </p>
            <button
              type="button"
              onClick={() => void retryProvision()}
              className="inline-flex h-9 items-center rounded-full bg-ink px-4 text-[12.5px] font-semibold text-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {t("Try again")}
            </button>
          </section>
        ) : (
          <>
            {tab === "rooms" && <SalonsTab />}
            {tab === "groups" && <GroupsTab onRoomStarted={() => setTab("rooms")} />}
            {tab === "friends" && <FriendsTab />}
          </>
        )}
      </div>
      {groupPickerOpen && (
        <Suspense fallback={null}>
          <GroupPickerModal onClose={() => setGroupPickerOpen(false)} />
        </Suspense>
      )}
    </main>
  );
}
