import { useState } from "react";
import { Check, Copy, Crown, Link2, LogIn, LogOut, Plus, RadioTower, Trash2, UserPlus, Users } from "lucide-react";
import { CatAvatar } from "@/components/icons/cat-avatar";
import { ConfirmationDialog } from "@/components/confirmation-dialog";
import { avatarUrl } from "@/lib/avatars/url";
import { useCira } from "@/lib/cira/provider";
import { useSelfIdentity } from "@/lib/together/use-self-identity";
import { copyText } from "@/lib/clipboard";
import { useT } from "@/lib/i18n";
import { VaraError } from "@/lib/vara/errors";
import { useVara } from "@/lib/vara/provider";

function roomErrorText(t: ReturnType<typeof useT>, error: unknown): string {
  const code = error instanceof VaraError ? error.code : "UNKNOWN";
  switch (code) {
    case "VARA_ROOM_FULL":
      return t("This room is full. Ask the host to make room or create another private room.");
    case "VARA_INVITE_UNAVAILABLE":
    case "INVALID_VARA_INVITE":
      return t("This room invitation expired or was revoked.");
    case "VARA_ROOM_UNAVAILABLE":
      return t("This room expired or was closed.");
    case "VARA_SYNC_CONFLICT":
      return t("Leave the current local watch session before entering a room.");
    case "RATE_LIMITED":
      return t("Too many attempts. Wait a moment and try again.");
    case "NETWORK":
      return t("Network error. Check your connection and try again.");
    default:
      return t("Something went wrong. Try again.");
  }
}

export function SalonsTab() {
  const t = useT();
  const { me, relationships } = useCira();
  const { avatar: selfAvatar } = useSelfIdentity();
  const {
    repo,
    rooms,
    invitations,
    activeRoom,
    syncConflict,
    refresh,
    activateRoom,
    leaveActiveRoom,
    closeActiveRoom,
  } = useVara();

  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [invitePickerOpen, setInvitePickerOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const friends = relationships.filter(
    (r) => r.status === "accepted" && Boolean(r.profile.userId),
  );
  const incomingInvitations = invitations.filter((inv) => inv.direction === "incoming" && !hiddenIds.has(inv.id));
  const outgoingInvitations = invitations.filter((inv) => inv.direction === "outgoing" && !hiddenIds.has(inv.id));
  const activeMemberIds = new Set(activeRoom?.members.map((m) => m.userId) ?? []);
  const isOwner = Boolean(activeRoom && me && activeRoom.ownerId === me.userId);
  const isHost = Boolean(activeRoom && me && activeRoom.hostId === me.userId);
  const canManage = isOwner || isHost;
  const isPending = (key: string) => pendingIds.has(key);

  const run = async (key: string, action: () => Promise<void>, okText?: string, optimisticHideId?: string) => {
    if (pendingIds.has(key)) return;
    setPendingIds((prev) => new Set(prev).add(key));
    if (optimisticHideId) {
      setHiddenIds((prev) => new Set(prev).add(optimisticHideId));
    }
    setNotice(null);
    try {
      await action();
      if (okText) setNotice({ tone: "ok", text: okText });
    } catch (err) {
      if (optimisticHideId) {
        setHiddenIds((prev) => {
          const next = new Set(prev);
          next.delete(optimisticHideId);
          return next;
        });
      }
      setNotice({ tone: "error", text: roomErrorText(t, err) });
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const createAndCopyRoom = async () => {
    if (!repo) return;
    if (syncConflict) throw new VaraError("VARA_SYNC_CONFLICT");
    const room = await repo.createRoom();
    activateRoom(room);
    let copied = false;
    try {
      const link = await repo.createLink(room.id, 1800, 4);
      copied = await copyText(link.url);
    } catch {
      copied = false;
    }
    if (copied) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
      setNotice({ tone: "ok", text: t("Room created and link copied") });
    } else {
      setNotice({ tone: "error", text: t("Could not copy invite link") });
    }
  };

  const copyRoomLink = async () => {
    if (!repo || !activeRoom) return;
    const link = await repo.createLink(activeRoom.id, 1800, 4);
    const copied = await copyText(link.url);
    if (!copied) {
      setNotice({ tone: "error", text: t("Could not copy invite link") });
      return;
    }
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2000);
    setNotice({ tone: "ok", text: t("Invite link copied") });
  };

  const otherRooms = rooms.filter((r) => r.id !== activeRoom?.id);

  return (
    <div className="flex flex-col gap-6">
      {notice && (
        <p className={`text-[13px] ${notice.tone === "error" ? "text-danger" : "text-accent"}`}>
          {notice.text}
        </p>
      )}

      {activeRoom ? (
        <section
          aria-label={t("Active room")}
          className="vayra-surface flex flex-col gap-4 border-accent/35 bg-surface/85 p-5 backdrop-blur-md"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/14 text-accent ring-1 ring-accent/40">
                <RadioTower size={18} strokeWidth={2} aria-hidden />
              </span>
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-accent animate-pulse motion-reduce:animate-none" aria-hidden />
                  <h2 className="text-[15px] font-semibold text-ink">{t("Active room")}</h2>
                  <span className="rounded-full bg-accent/14 px-2 py-0.5 text-[11px] font-semibold text-accent ring-1 ring-accent/40">
                    {isHost ? t("Sync host") : t("Participant")}
                  </span>
                </div>
                <p className="text-[12.5px] text-ink-subtle">
                  {t("{count} participants · Playback synced without sharing streams.", {
                    count: activeRoom.members.length,
                  })}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canManage && (
                <button
                  type="button"
                  disabled={isPending("copy-link")}
                  onClick={() => void run("copy-link", copyRoomLink)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
                >
                  {copiedLink ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                  {copiedLink ? t("Copied") : t("Copy invite link")}
                </button>
              )}
              {canManage && friends.length > 0 && (
                <button
                  type="button"
                  disabled={isPending("room")}
                  onClick={() => setInvitePickerOpen((v) => !v)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-edge/70 bg-elevated/80 px-3.5 text-[12.5px] font-medium text-ink transition-colors hover:border-edge hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <UserPlus size={14} aria-hidden />
                  {t("Invite friend")}
                </button>
              )}
              <button
                type="button"
                disabled={isPending("room")}
                onClick={() => void run("room", () => leaveActiveRoom())}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-edge/70 px-3 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:bg-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <LogOut size={14} aria-hidden />
                {t("Leave")}
              </button>
              {isOwner && (
                <button
                  type="button"
                  disabled={isPending("room")}
                  onClick={() =>
                    setPendingConfirm({
                      title: t("Close this room for everyone?"),
                      body: t("All participants will be disconnected and the invitation link will expire."),
                      confirmLabel: t("Close room"),
                      danger: true,
                      onConfirm: () => run("room", () => closeActiveRoom()),
                    })
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-danger/35 px-3 text-[12.5px] font-medium text-danger transition-colors hover:bg-danger/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <Trash2 size={14} aria-hidden />
                  {t("Close room")}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeRoom.members.map((m) => {
              const memberIsHost = m.userId === activeRoom.hostId;
              const isSelfMember = Boolean(me && m.userId === me.userId);
              const memberAvatar = isSelfMember
                ? selfAvatar ?? (m.avatarKey ? avatarUrl(m.avatarKey) : null)
                : m.avatarKey
                  ? avatarUrl(m.avatarKey)
                  : null;
              return (
                <div
                  key={m.userId}
                  className="flex items-center gap-2 rounded-full border border-edge/70 bg-elevated/75 py-1 pe-3 ps-1.5 text-[12.5px] text-ink"
                >
                  <span className="h-6 w-6 overflow-hidden rounded-full bg-surface ring-1 ring-edge/60">
                    {memberAvatar ? (
                      <img src={memberAvatar} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <CatAvatar className="h-full w-full" />
                    )}
                  </span>
                  <span className="font-medium">{m.displayName}</span>
                  {memberIsHost && (
                    <Crown size={12} className="text-accent" aria-label={t("Sync host")} />
                  )}
                  {isHost && m.userId !== me?.userId && repo && (
                    <button
                      type="button"
                      disabled={isPending(`host:${m.userId}`)}
                      onClick={() =>
                        setPendingConfirm({
                          title: t("Transfer host to {name}?", { name: m.displayName }),
                          body: t("They will take control of playback for everyone in the room."),
                          confirmLabel: t("Make host"),
                          danger: false,
                          onConfirm: () =>
                            run(`host:${m.userId}`, async () => {
                              await repo.transferHost(activeRoom.id, m.userId);
                              await refresh();
                            }, t("Host transferred")),
                        })
                      }
                      className="ms-1 text-[11px] font-medium text-ink-subtle transition-colors hover:text-ink"
                    >
                      {t("Make host")}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {invitePickerOpen && repo && (
            <div className="flex flex-col gap-2 rounded-xl border border-edge/70 bg-canvas/50 p-3.5">
              <p className="text-[12px] font-medium text-ink-muted">{t("Invite from your Circle")}</p>
              <div className="flex flex-wrap gap-2">
                {friends
                  .filter((f) => f.profile.userId && !activeMemberIds.has(f.profile.userId))
                  .map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      disabled={isPending(`invite-friend:${f.id}`)}
                      onClick={() =>
                        void run(`invite-friend:${f.id}`, async () => {
                          if (!f.profile.userId) return;
                          await repo.inviteMember(activeRoom.id, f.profile.userId);
                          await refresh();
                        }, t("Invitation sent"))
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-edge/70 bg-elevated/80 px-2.5 text-[12px] font-medium text-ink transition-colors hover:border-edge hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    >
                      <UserPlus size={12} aria-hidden />
                      {f.profile.displayName}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="vayra-surface flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-[16px] font-semibold text-ink">{t("Watch together in sync")}</h2>
            <p className="max-w-[54ch] text-[13px] text-ink-muted">
              {t("Create a private room, share a short-lived link or invite your Circle. Everyone plays their own source while playback stays synchronized.")}
            </p>
          </div>
          <button
            type="button"
            disabled={isPending("create-room") || !repo}
            onClick={() => void run("create-room", createAndCopyRoom)}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-ink px-5 text-[13.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
          >
            <Plus size={15} strokeWidth={2.4} aria-hidden />
            {t("New room")}
          </button>
        </section>
      )}

      {incomingInvitations.length > 0 && repo && (
        <section className="flex flex-col gap-2.5">
          <h3 className="vayra-kicker">
            {t("Room invitations")}
          </h3>
          <div className="flex flex-col gap-2">
            {incomingInvitations.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-elevated text-accent ring-1 ring-edge/60">
                    <Users size={15} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-medium text-ink">
                      {inv.inviter.displayName}
                    </p>
                    <p className="truncate text-[12px] text-ink-subtle">
                      @{inv.inviter.handle} · {t("{count} participants", { count: inv.memberCount })}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isPending(inv.id)}
                    onClick={() =>
                      void run(inv.id, async () => {
                        if (syncConflict) throw new VaraError("VARA_SYNC_CONFLICT");
                        const joined = await repo.acceptInvitation(inv.id);
                        activateRoom(joined);
                      }, undefined, inv.id)
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
                  >
                    <LogIn size={13} aria-hidden />
                    {t("Join")}
                  </button>
                  <button
                    type="button"
                    disabled={isPending(inv.id)}
                    onClick={() =>
                      void run(inv.id, async () => {
                        await repo.declineInvitation(inv.id);
                        await refresh();
                      }, undefined, inv.id)
                    }
                    className="inline-flex h-9 items-center rounded-lg border border-edge/70 px-3 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    {t("Decline")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {outgoingInvitations.length > 0 && repo && (
        <section className="flex flex-col gap-2.5">
          <h3 className="vayra-kicker">
            {t("Active invitations")}
          </h3>
          <div className="flex flex-col gap-2">
            {outgoingInvitations.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-elevated text-ink-muted ring-1 ring-edge/60">
                    <Users size={15} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-medium text-ink">
                      {t("Invited {name}", { name: inv.invitee.displayName })}
                    </p>
                    <p className="truncate text-[12px] text-ink-subtle">
                      @{inv.invitee.handle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isPending(inv.id)}
                  onClick={() =>
                    void run(inv.id, async () => {
                      await repo.cancelInvitation(inv.id);
                      await refresh();
                    }, undefined, inv.id)
                  }
                  className="inline-flex h-9 items-center rounded-lg border border-edge/70 px-3 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
                >
                  {t("Cancel invitation")}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {otherRooms.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h3 className="vayra-kicker">
            {t("Your open rooms")}
          </h3>
          <div className="flex flex-col gap-2">
            {otherRooms.map((room) => (
              <div
                key={room.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-3"
              >
                <div className="flex items-center gap-2.5">
                  <Link2 size={14} className="text-ink-subtle" aria-hidden />
                  <span className="text-[13.5px] font-medium text-ink">
                    {t("{count} participants", { count: room.members.length })}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isPending(`open:${room.id}`)}
                  onClick={() =>
                    void run(`open:${room.id}`, async () => {
                      if (syncConflict) throw new VaraError("VARA_SYNC_CONFLICT");
                      activateRoom(room);
                    })
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-edge/70 bg-elevated/80 px-3 text-[12.5px] font-medium text-ink transition-colors hover:border-edge hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                >
                  <LogIn size={13} aria-hidden />
                  {t("Open room")}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {pendingConfirm && (
        <ConfirmationDialog
          danger={pendingConfirm.danger}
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
