import { useEffect, useState } from "react";
import { Film, Plus, RadioTower, Users } from "lucide-react";
import type { Meta, MetaType } from "@/lib/cinemeta";
import { CiraError, type CiraGroup } from "@/lib/cira";
import { useCira } from "@/lib/cira/provider";
import { useT } from "@/lib/i18n";
import { VaraError } from "@/lib/vara/errors";
import { useVara } from "@/lib/vara/provider";
import type { VaraCollection, VaraCollectionItem } from "@/lib/vara/types";
import { useView } from "@/lib/view";

function groupTabErrorText(t: ReturnType<typeof useT>, error: unknown): string {
  if (error instanceof VaraError) {
    switch (error.code) {
      case "VARA_SYNC_CONFLICT":
        return t("Leave the current local watch session before entering a room.");
      case "GROUP_ARCHIVED":
        return t("This group is archived. Restore it to make changes.");
      case "RATE_LIMITED":
        return t("Too many attempts. Wait a moment and try again.");
      case "NETWORK":
        return t("Network error. Check your connection and try again.");
      default:
        return t("Something went wrong. Try again.");
    }
  }
  const code = error instanceof CiraError ? error.code : "UNKNOWN";
  switch (code) {
    case "GROUP_INVITE_UNAVAILABLE":
      return t("This group invitation is no longer available.");
    case "GROUP_FULL":
      return t("This group has reached its member limit.");
    case "ALREADY_GROUP_MEMBER":
      return t("This person is already in the group.");
    case "GROUP_ARCHIVED":
      return t("This group is archived. Restore it to make changes.");
    case "RATE_LIMITED":
      return t("Too many attempts. Wait a moment and try again.");
    case "NETWORK":
      return t("Network error. Check your connection and try again.");
    default:
      return t("Something went wrong. Try again.");
  }
}

function itemToMeta(item: VaraCollectionItem): Meta {
  return {
    id: item.metaId,
    type: item.mediaType as MetaType,
    name: item.title,
    poster: item.posterUrl ?? undefined,
  };
}

function GroupCard({
  group,
  onStartInRoom,
  busy,
}: {
  group: CiraGroup;
  onStartInRoom: (groupId: string) => void;
  busy: boolean;
}) {
  const t = useT();
  const { repo } = useVara();
  const { openMeta } = useView();
  const [collections, setCollections] = useState<VaraCollection[]>([]);
  const [itemsByCollection, setItemsByCollection] = useState<Record<string, VaraCollectionItem[]>>({});

  useEffect(() => {
    if (!repo) return;
    let cancelled = false;
    void repo
      .listGroupCollectionsPage(group.id, 0, 20)
      .then(async (page) => {
        if (cancelled) return;
        setCollections(page.items);
        const entries = await Promise.all(
          page.items.map(async (col) => {
            const itemsPage = await repo.listCollectionItemsPage(col.id, 0, 50);
            return [col.id, itemsPage.items] as const;
          }),
        );
        if (!cancelled) {
          setItemsByCollection(Object.fromEntries(entries));
        }
      })
      .catch(() => {
        if (!cancelled) setCollections([]);
      });
    return () => {
      cancelled = true;
    };
  }, [repo, group.id]);

  return (
    <article className="vayra-surface flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-ink">{group.name}</h3>
            {group.archivedAt && (
              <span className="rounded-full bg-elevated px-2 py-0.5 text-[10.5px] font-medium text-ink-subtle ring-1 ring-edge/60">
                {t("Archived")}
              </span>
            )}
          </div>
          <p className="text-[12px] text-ink-subtle">
            {t("{count} members", { count: group.memberCount })}
            {group.description ? ` · ${group.description}` : ""}
          </p>
        </div>
        {!group.archivedAt && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onStartInRoom(group.id)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-ink px-3.5 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
          >
            <RadioTower size={13} aria-hidden />
            {t("Start in room")}
          </button>
        )}
      </div>

      {collections.length > 0 ? (
        <div className="flex flex-col gap-4 border-t border-edge/60 pt-4">
          {collections.map((col) => {
            const items = itemsByCollection[col.id] ?? [];
            return (
              <div key={col.id} className="flex flex-col gap-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="text-[13px] font-semibold text-ink">{col.name}</h4>
                  <span className="text-[11.5px] tabular-nums text-ink-subtle">
                    {t("{count} titles", { count: items.length })}
                  </span>
                </div>
                {items.length > 0 ? (
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
                    {items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => openMeta(itemToMeta(item))}
                        className="group flex flex-col gap-1.5 text-start focus-visible:outline-none"
                      >
                        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-elevated ring-1 ring-edge/70 transition-[transform,border-color,box-shadow] duration-150 group-hover:scale-[1.02] group-hover:ring-accent/50 group-focus-visible:ring-2 group-focus-visible:ring-accent/60">
                          {item.posterUrl ? (
                            <img
                              src={item.posterUrl}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-ink-subtle">
                              <Film size={20} aria-hidden />
                            </div>
                          )}
                        </div>
                        <span className="line-clamp-2 text-[11.5px] font-medium leading-tight text-ink-muted group-hover:text-ink">
                          {item.title}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[12px] text-ink-subtle">
                    {t("No titles in this collection yet.")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[12.5px] text-ink-subtle">
          {t("Shared collections added to this group appear here with posters.")}
        </p>
      )}
    </article>
  );
}

export function GroupsTab({ onRoomStarted }: { onRoomStarted: () => void }) {
  const t = useT();
  const { groups, groupInvitations, repo: ciraRepo, refresh: refreshCira } = useCira();
  const { repo: varaRepo, syncConflict, activateRoom } = useVara();

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  const incomingInvitations = groupInvitations.filter((inv) => inv.direction === "incoming" && !hiddenIds.has(inv.id));
  const outgoingInvitations = groupInvitations.filter((inv) => inv.direction === "outgoing" && !hiddenIds.has(inv.id));
  const isPending = (key: string) => pendingIds.has(key);

  const runGroupAction = async (key: string, action: () => Promise<void>, optimisticHideId?: string) => {
    if (pendingIds.has(key)) return;
    setPendingIds((prev) => new Set(prev).add(key));
    if (optimisticHideId) {
      setHiddenIds((prev) => new Set(prev).add(optimisticHideId));
    }
    setError(null);
    try {
      await action();
    } catch (err) {
      if (optimisticHideId) {
        setHiddenIds((prev) => {
          const next = new Set(prev);
          next.delete(optimisticHideId);
          return next;
        });
      }
      setError(groupTabErrorText(t, err));
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const createGroup = () =>
    runGroupAction("create-group", async () => {
      if (!ciraRepo || !name.trim()) return;
      await ciraRepo.createGroup({
        name: name.trim(),
        description: description.trim() || null,
        avatarKey: null,
        maxMembers: 12,
      });
      await refreshCira();
      setName("");
      setDescription("");
      setCreating(false);
    });

  const startInRoom = (groupId: string) =>
    runGroupAction(`start:${groupId}`, async () => {
      if (!varaRepo) return;
      if (syncConflict) throw new VaraError("VARA_SYNC_CONFLICT");
      const room = await varaRepo.createRoom(undefined, undefined, groupId);
      activateRoom(room);
      onRoomStarted();
    });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-ink-muted">
          {t("Private groups with shared collections and 1-click rooms.")}
        </p>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-[12.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <Plus size={14} strokeWidth={2.4} aria-hidden />
          {t("New group")}
        </button>
      </div>

      {creating && (
        <div className="vayra-surface flex flex-col gap-3 p-4">
          <div className="flex flex-wrap gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("Group name")}
              maxLength={48}
              className="h-10 min-w-52 flex-1 rounded-xl border border-edge/70 bg-canvas px-3 text-[13.5px] text-ink outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/60"
            />
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("Description (optional)")}
              maxLength={120}
              className="h-10 min-w-52 flex-1 rounded-xl border border-edge/70 bg-canvas px-3 text-[13.5px] text-ink outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/60"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!name.trim() || isPending("create-group")}
              onClick={() => void createGroup()}
              className="inline-flex h-9 items-center rounded-full bg-ink px-4 text-[12.5px] font-semibold text-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
            >
              {isPending("create-group") ? t("Saving…") : t("Create group")}
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="inline-flex h-9 items-center rounded-full border border-edge/70 px-3.5 text-[12.5px] font-medium text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {t("Cancel")}
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-[12.5px] text-danger">{error}</p>}

      {(incomingInvitations.length > 0 || outgoingInvitations.length > 0) && ciraRepo && (
        <section className="flex flex-col gap-2">
          <h3 className="vayra-kicker">
            {t("Group invitations")}
          </h3>
          {incomingInvitations.map((inv) => (
            <div
              key={inv.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-medium text-ink">{inv.groupName}</p>
                <p className="truncate text-[12px] text-ink-subtle">
                  {t("Invited by {name}", { name: inv.inviter.displayName })}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending(inv.id)}
                  onClick={() =>
                    void runGroupAction(
                      inv.id,
                      async () => {
                        await ciraRepo.acceptGroupInvitation(inv.id);
                        await refreshCira();
                      },
                      inv.id,
                    )
                  }
                  className="inline-flex h-8 items-center rounded-full bg-ink px-3.5 text-[12px] font-semibold text-canvas disabled:opacity-45"
                >
                  {t("Accept")}
                </button>
                <button
                  type="button"
                  disabled={isPending(inv.id)}
                  onClick={() =>
                    void runGroupAction(
                      inv.id,
                      async () => {
                        await ciraRepo.declineGroupInvitation(inv.id);
                        await refreshCira();
                      },
                      inv.id,
                    )
                  }
                  className="inline-flex h-8 items-center rounded-lg border border-edge-soft px-3 text-[12px] font-medium text-ink-muted hover:text-ink disabled:opacity-45"
                >
                  {t("Decline")}
                </button>
              </div>
            </div>
          ))}
          {outgoingInvitations.map((inv) => (
            <div
              key={inv.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge/70 bg-surface/85 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-medium text-ink">{inv.groupName}</p>
                <p className="truncate text-[12px] text-ink-subtle">
                  {t("Invited {name}", { name: inv.invitee.displayName })}
                </p>
              </div>
              <button
                type="button"
                disabled={isPending(inv.id)}
                onClick={() =>
                  void runGroupAction(
                    inv.id,
                    async () => {
                      await ciraRepo.cancelGroupInvitation(inv.id);
                      await refreshCira();
                    },
                    inv.id,
                  )
                }
                className="inline-flex h-8 items-center rounded-lg border border-edge/70 px-3 text-[12px] font-medium text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-45"
              >
                {t("Cancel")}
              </button>
            </div>
          ))}
        </section>
      )}

      {groups.length === 0 ? (
        <div className="vayra-surface flex flex-col items-center gap-2 px-6 py-12 text-center">
          <Users size={22} className="text-ink-subtle" aria-hidden />
          <p className="text-[14px] font-medium text-ink">{t("No groups yet")}</p>
          <p className="max-w-md text-[12.5px] text-ink-subtle">
            {t("Create a private group to curate shared movie collections and launch rooms together.")}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((g) => (
            <GroupCard
              key={g.id}
              group={g}
              busy={isPending(`start:${g.id}`)}
              onStartInRoom={(id) => void startInRoom(id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
