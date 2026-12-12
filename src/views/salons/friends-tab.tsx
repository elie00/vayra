import { useState } from "react";
import { Check, Copy, Link2, ShieldOff, UserMinus, UserPlus, X } from "lucide-react";
import { CatAvatar } from "@/components/icons/cat-avatar";
import { ConfirmationDialog } from "@/components/confirmation-dialog";
import { avatarUrl } from "@/lib/avatars/url";
import { CiraError, type CiraRelationship } from "@/lib/cira";
import { useCira } from "@/lib/cira/provider";
import { copyText } from "@/lib/clipboard";
import { useT } from "@/lib/i18n";

function PresenceLabel({ presence }: { presence: CiraRelationship["presence"] }) {
  const t = useT();
  if (presence === "in_vara") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-success">
        <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
        {t("In a room")}
      </span>
    );
  }
  if (presence === "online") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-accent">
        <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
        {t("Online")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-subtle">
      <span className="h-1.5 w-1.5 rounded-full bg-edge" aria-hidden />
      {t("Offline")}
    </span>
  );
}

export function FriendsTab() {
  const t = useT();
  const { relationships, repo, refresh } = useCira();

  const [addOpen, setAddOpen] = useState(false);
  const [handleDraft, setHandleDraft] = useState("");
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [optimisticAccepted, setOptimisticAccepted] = useState<CiraRelationship[]>([]);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const incoming = relationships.filter(
    (r) => r.status === "pending" && r.direction === "incoming" && !hiddenIds.has(r.id),
  );
  const baseFriends = relationships.filter((r) => r.status === "accepted" && !hiddenIds.has(r.id));
  const friendIds = new Set(baseFriends.map((f) => f.id));
  const friends = [...baseFriends, ...optimisticAccepted.filter((f) => !friendIds.has(f.id) && !hiddenIds.has(f.id))];
  const isPending = (key: string) => pendingIds.has(key);

  const friendErrorText = (err: unknown): string => {
    const code = err instanceof CiraError ? err.code : "UNKNOWN";
    if (code === "RATE_LIMITED") return t("Too many attempts. Wait a moment and try again.");
    if (code === "NETWORK") return t("Network error. Check your connection and try again.");
    return t("Something went wrong. Try again.");
  };

  const runAction = async (
    key: string,
    action: () => Promise<void>,
    opts?: { hideId?: string; promote?: CiraRelationship },
  ) => {
    if (pendingIds.has(key)) return;
    setPendingIds((prev) => new Set(prev).add(key));
    if (opts?.hideId) setHiddenIds((prev) => new Set(prev).add(opts.hideId!));
    if (opts?.promote) {
      setOptimisticAccepted((prev) => [...prev.filter((x) => x.id !== opts.promote!.id), { ...opts.promote!, status: "accepted" }]);
    }
    setNotice(null);
    try {
      await action();
    } catch (err) {
      if (opts?.hideId) {
        setHiddenIds((prev) => {
          const next = new Set(prev);
          next.delete(opts.hideId!);
          return next;
        });
      }
      if (opts?.promote) {
        setOptimisticAccepted((prev) => prev.filter((x) => x.id !== opts.promote!.id));
      }
      setNotice({ tone: "error", text: friendErrorText(err) });
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const sendRequest = async () => {
    if (!repo || isPending("send-request")) return;
    const target = handleDraft.trim().toLowerCase().replace(/^@/, "");
    if (!target) return;
    setPendingIds((prev) => new Set(prev).add("send-request"));
    setNotice(null);
    try {
      await repo.sendRequest(target);
      await refresh();
      setHandleDraft("");
      setNotice({
        tone: "ok",
        text: t("If the handle can receive requests, the request was sent."),
      });
    } catch (err) {
      const code = err instanceof CiraError ? err.code : "UNKNOWN";
      setNotice({
        tone: "error",
        text:
          code === "ALREADY_RELATED"
            ? t("You're already connected with this person.")
            : code === "RATE_LIMITED"
              ? t("Too many attempts. Wait a moment and try again.")
              : code === "NETWORK"
                ? t("Network error. Check your connection and try again.")
                : t("This request can't be sent. Check the handle and try again."),
      });
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete("send-request");
        return next;
      });
    }
  };

  const createInviteLink = async () => {
    if (!repo || isPending("invite-link")) return;
    setPendingIds((prev) => new Set(prev).add("invite-link"));
    setNotice(null);
    try {
      const secret = await repo.createInvitation(3600);
      const copied = await copyText(secret.url);
      if (!copied) {
        setNotice({ tone: "error", text: t("Could not copy invite link") });
        return;
      }
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2000);
      setNotice({ tone: "ok", text: t("Invite link copied") });
    } catch (err) {
      setNotice({ tone: "error", text: friendErrorText(err) });
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete("invite-link");
        return next;
      });
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-ink-muted">
          {t("Your Circle. Presence only shows for friends who share it.")}
        </p>
        <button
          type="button"
          onClick={() => setAddOpen((v) => !v)}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <UserPlus size={14} strokeWidth={2.2} aria-hidden />
          {t("Add a friend")}
        </button>
      </div>

      {addOpen && (
        <div className="vayra-surface flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-ink">{t("Add by exact handle")}</span>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              aria-label={t("common.close")}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-subtle hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              value={handleDraft}
              onChange={(e) => setHandleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void sendRequest();
              }}
              placeholder={t("Add by handle, e.g. @marie_04")}
              spellCheck={false}
              autoComplete="off"
              className="h-10 min-w-52 flex-1 rounded-xl border border-edge/70 bg-canvas px-3 font-mono text-[13.5px] text-ink outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/60"
            />
            <button
              type="button"
              disabled={isPending("send-request") || handleDraft.trim().length === 0}
              onClick={() => void sendRequest()}
              className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-[12.5px] font-semibold text-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
            >
              {t("Send request")}
            </button>
            <button
              type="button"
              disabled={isPending("invite-link")}
              onClick={() => void createInviteLink()}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-edge/70 bg-elevated/80 px-3.5 text-[12.5px] font-medium text-ink transition-colors hover:border-edge hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {copiedInvite ? <Check size={13} aria-hidden /> : <Link2 size={13} aria-hidden />}
              {copiedInvite ? t("Copied") : <><Copy size={12} className="hidden" aria-hidden />{t("Copy invite link")}</>}
            </button>
          </div>
        </div>
      )}

      {notice && (
        <p className={`text-[12.5px] ${notice.tone === "error" ? "text-danger" : "text-accent"}`}>
          {notice.text}
        </p>
      )}

      {incoming.length > 0 && repo && (
        <section className="flex flex-col gap-2">
          <h3 className="vayra-kicker">
            {t("Incoming requests")}
          </h3>
          {incoming.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-elevated ring-1 ring-edge/70">
                  {r.profile.avatarKey ? (
                    <img src={avatarUrl(r.profile.avatarKey)} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <CatAvatar className="h-full w-full" />
                  )}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-medium text-ink">{r.profile.displayName}</p>
                  <p className="truncate font-mono text-[12px] text-ink-subtle">@{r.profile.handle}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending(r.id)}
                  onClick={() =>
                    void runAction(
                      r.id,
                      async () => {
                        await repo.acceptRequest(r.id);
                        await refresh();
                      },
                      { hideId: r.id, promote: r },
                    )
                  }
                  className="inline-flex h-8 items-center rounded-full bg-ink px-3.5 text-[12px] font-semibold text-canvas disabled:opacity-45"
                >
                  {t("Accept")}
                </button>
                <button
                  type="button"
                  disabled={isPending(r.id)}
                  onClick={() =>
                    void runAction(
                      r.id,
                      async () => {
                        await repo.declineRequest(r.id);
                        await refresh();
                      },
                      { hideId: r.id },
                    )
                  }
                  className="inline-flex h-8 items-center rounded-lg border border-edge-soft px-3 text-[12px] font-medium text-ink-muted hover:text-ink disabled:opacity-45"
                >
                  {t("Decline")}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {friends.length === 0 ? (
        <div className="vayra-surface flex flex-col items-center gap-2 px-6 py-12 text-center">
          <p className="text-[14px] font-medium text-ink">{t("No friends in your Circle yet")}</p>
          <p className="max-w-md text-[12.5px] text-ink-subtle">
            {t("Add someone by exact handle or share a private invite link.")}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {friends.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-elevated ring-1 ring-edge/70">
                  {r.profile.avatarKey ? (
                    <img src={avatarUrl(r.profile.avatarKey)} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <CatAvatar className="h-full w-full" />
                  )}
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[14px] font-medium text-ink">{r.profile.displayName}</span>
                  <span className="flex items-center gap-2 text-[12px] text-ink-subtle">
                    <span className="font-mono">@{r.profile.handle}</span>
                    <PresenceLabel presence={r.presence} />
                  </span>
                </div>
              </div>
              {repo && (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isPending(r.id)}
                    aria-label={t("Remove friend")}
                    onClick={() => {
                      if (!r.profile.userId) return;
                      const targetId = r.profile.userId;
                      setPendingConfirm({
                        title: t("Remove {name} from your Circle?", { name: r.profile.displayName }),
                        body: t("You will no longer see each other's presence or private invitations."),
                        confirmLabel: t("Remove"),
                        onConfirm: () =>
                          runAction(
                            r.id,
                            async () => {
                              await repo.removeFriend(targetId);
                              await refresh();
                            },
                            { hideId: r.id },
                          ),
                      });
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-edge/70 text-ink-subtle transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
                  >
                    <UserMinus size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={isPending(r.id)}
                    aria-label={t("Block user")}
                    onClick={() => {
                      if (!r.profile.userId) return;
                      const targetId = r.profile.userId;
                      setPendingConfirm({
                        title: t("Block {name}?", { name: r.profile.displayName }),
                        body: t("They won't be able to contact you again."),
                        confirmLabel: t("Block"),
                        onConfirm: () =>
                          runAction(
                            r.id,
                            async () => {
                              await repo.blockUser(targetId);
                              await refresh();
                            },
                            { hideId: r.id },
                          ),
                      });
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-edge/70 text-ink-subtle transition-colors hover:border-danger/40 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
                  >
                    <ShieldOff size={14} aria-hidden />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {pendingConfirm && (
        <ConfirmationDialog
          danger
          title={pendingConfirm.title}
          confirmLabel={pendingConfirm.confirmLabel}
          cancelLabel={t("Cancel")}
          onCancel={() => setPendingConfirm(null)}
          onConfirm={() => {
            const job = pendingConfirm.onConfirm;
            setPendingConfirm(null);
            void job();
          }}
        >
          <p>{pendingConfirm.body}</p>
        </ConfirmationDialog>
      )}
    </div>
  );
}
