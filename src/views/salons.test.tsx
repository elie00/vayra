// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSalonsIndicator } from "@/chrome/sidebar/use-salons-indicator";
import { CiraError } from "@/lib/cira";
import { SalonsView } from "./salons";

const mocks = vi.hoisted(() => ({
  openSettings: vi.fn(),
  openMeta: vi.fn(),
  canGoBack: false,
  goBack: vi.fn(),
  meta: null as { id: string; name: string } | null,
  selfAvatar: null as string | null,
  activateRoom: vi.fn().mockResolvedValue(undefined),
  leaveActiveRoom: vi.fn().mockResolvedValue(undefined),
  closeActiveRoom: vi.fn().mockResolvedValue(undefined),
  copyText: vi.fn().mockResolvedValue(true),
  confirmDialog: vi.fn().mockResolvedValue(true),
  ciraStatus: "ready" as "ready" | "signedOut" | "restricted",
  ciraMe: {
    userId: "u-1",
    handle: "alice_01",
    displayName: "Alice",
    avatarKey: null,
    presenceOptIn: true,
    createdAt: "2026-11-26T00:00:00Z",
    updatedAt: "2026-11-26T00:00:00Z",
  } as Record<string, unknown> | null,
  ciraInbox: { friendRequestCount: 0, groupInvitationCount: 0, unreadCount: 0 },
  ciraRelationships: [
    {
      id: "rel-1",
      direction: "accepted",
      status: "accepted",
      presence: "in_vara",
      profile: { userId: "u-2", handle: "bob_02", displayName: "Bob", avatarKey: null },
    },
  ] as Array<Record<string, unknown>>,
  ciraGroupInvitations: [] as Array<Record<string, unknown>>,
  ciraRepo: {
    sendRequest: vi.fn().mockResolvedValue(undefined),
    acceptRequest: vi.fn().mockResolvedValue(undefined),
    declineRequest: vi.fn().mockResolvedValue(undefined),
    removeFriend: vi.fn().mockResolvedValue(undefined),
    blockUser: vi.fn().mockResolvedValue(undefined),
    createInvitation: vi.fn().mockResolvedValue({ url: "https://vayra.app/i/abc" }),
    createGroup: vi.fn().mockResolvedValue(undefined),
    acceptGroupInvitation: vi.fn().mockResolvedValue(undefined),
    declineGroupInvitation: vi.fn().mockResolvedValue(undefined),
    cancelGroupInvitation: vi.fn().mockResolvedValue(undefined),
  },
  activeRoom: null as Record<string, unknown> | null,
  varaRooms: [] as Array<Record<string, unknown>>,
  varaInvitations: [] as Array<Record<string, unknown>>,
  syncConflict: false,
  varaRepo: {
    createRoom: vi.fn().mockResolvedValue({ id: "room-new", ownerId: "u-1", hostId: "u-1", members: [] }),
    createLink: vi.fn().mockResolvedValue({ url: "https://vayra.app/r/abc" }),
    acceptInvitation: vi.fn().mockResolvedValue({ id: "room-joined", ownerId: "u-2", hostId: "u-2", members: [] }),
    declineInvitation: vi.fn().mockResolvedValue(undefined),
    cancelInvitation: vi.fn().mockResolvedValue(undefined),
    listGroupCollectionsPage: vi.fn().mockResolvedValue({
      items: [{ id: "col-1", name: "Sci-Fi", description: null }],
      hasMore: false,
    }),
    listCollectionItemsPage: vi.fn().mockResolvedValue({
      items: [
        {
          id: "item-1",
          metaId: "tt15239678",
          mediaType: "movie",
          title: "Dune: Part Two",
          posterUrl: "https://image.tmdb.org/t/p/w300/dune.jpg",
        },
      ],
      hasMore: false,
    }),
  },
}));

vi.mock("@/lib/clipboard", () => ({
  copyText: mocks.copyText,
}));

vi.mock("@/lib/dialog", () => ({
  confirmDialog: mocks.confirmDialog,
}));

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    key.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? "")),
}));

vi.mock("@/lib/platform", () => ({
  hasNativeDesktopUx: () => true,
}));

vi.mock("@/lib/view", () => ({
  useScrollMemory: () => undefined,
  useView: () => ({
    openSettings: mocks.openSettings,
    openMeta: mocks.openMeta,
    canGoBack: mocks.canGoBack,
    goBack: mocks.goBack,
    meta: mocks.meta,
    setView: vi.fn(),
  }),
}));

vi.mock("@/lib/cira/provider", () => ({
  useCira: () => ({
    status: mocks.ciraStatus,
    me: mocks.ciraMe,
    autoProvisioning: false,
    autoProvisionError: null,
    retryProvision: vi.fn(),
    inbox: mocks.ciraInbox,
    relationships: mocks.ciraRelationships,
    groups: [
      {
        id: "grp-1",
        name: "Ciné Club",
        description: "Vendredi soir",
        memberCount: 3,
        archivedAt: null,
      },
    ],
    groupInvitations: mocks.ciraGroupInvitations,
    repo: mocks.ciraRepo,
    refresh: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("@/lib/together/use-self-identity", () => ({
  useSelfIdentity: () => ({ avatar: mocks.selfAvatar, color: null }),
}));

vi.mock("@/lib/vara/provider", () => ({
  useVara: () => ({
    status: "ready",
    activeRoom: mocks.activeRoom,
    rooms: mocks.varaRooms,
    invitations: mocks.varaInvitations,
    syncConflict: mocks.syncConflict,
    activateRoom: mocks.activateRoom,
    leaveActiveRoom: mocks.leaveActiveRoom,
    closeActiveRoom: mocks.closeActiveRoom,
    refresh: vi.fn().mockResolvedValue(undefined),
    repo: mocks.varaRepo,
  }),
}));

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(<SalonsView active />);
  });
  return host;
}

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  mocks.ciraStatus = "ready";
  mocks.selfAvatar = null;
  mocks.ciraMe = {
    userId: "u-1",
    handle: "alice_01",
    displayName: "Alice",
    avatarKey: null,
    presenceOptIn: true,
    createdAt: "2026-11-26T00:00:00Z",
    updatedAt: "2026-11-26T00:00:00Z",
  };
  mocks.activeRoom = null;
  mocks.varaRooms = [];
  mocks.varaInvitations = [];
  mocks.syncConflict = false;
  mocks.ciraInbox = { friendRequestCount: 0, groupInvitationCount: 0, unreadCount: 0 };
  mocks.ciraRelationships = [
    {
      id: "rel-1",
      direction: "accepted",
      status: "accepted",
      presence: "in_vara",
      profile: { userId: "u-2", handle: "bob_02", displayName: "Bob", avatarKey: null },
    },
  ];
  mocks.ciraGroupInvitations = [];
  mocks.openSettings.mockReset();
  mocks.openMeta.mockReset();
  mocks.activateRoom.mockReset().mockResolvedValue(undefined);
  mocks.copyText.mockReset().mockResolvedValue(true);
  mocks.confirmDialog.mockReset().mockResolvedValue(true);
  mocks.varaRepo.createLink.mockReset().mockResolvedValue({ url: "https://vayra.app/r/abc" });
  mocks.varaRepo.cancelInvitation.mockReset().mockResolvedValue(undefined);
  mocks.ciraRepo.acceptGroupInvitation.mockReset().mockResolvedValue(undefined);
  mocks.ciraRepo.cancelGroupInvitation.mockReset().mockResolvedValue(undefined);
  mocks.ciraRepo.acceptRequest.mockReset().mockResolvedValue(undefined);
  mocks.ciraRepo.removeFriend.mockReset().mockResolvedValue(undefined);
  vi.unstubAllGlobals();
});

describe("SalonsView", () => {
  it("shows signed-out card pointing to Account settings", () => {
    mocks.ciraStatus = "signedOut";
    mocks.ciraMe = null;
    const el = mount();
    expect(el.textContent).toContain("Sign in to your VAYRA account");
    const btn = [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Go to Account"));
    act(() => btn?.click());
    expect(mocks.openSettings).toHaveBeenCalledWith("account");
  });

  it("renders 3 tabs (Salons, Groups, Friends) with poster collections and live presence", async () => {
    const el = mount();
    expect(el.textContent).toContain("New room");
    expect(el.querySelectorAll('[role="tab"]').length).toBe(3);

    // Switch to Groups tab and verify poster tile opens detail page
    const groupsTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Groups"),
    );
    await act(async () => {
      groupsTab?.click();
      await Promise.resolve();
    });
    expect(el.textContent).toContain("Ciné Club");
    await vi.waitFor(() => {
      expect(el.textContent).toContain("Dune: Part Two");
    });
    const posterBtn = [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Dune: Part Two"),
    );
    act(() => posterBtn?.click());
    expect(mocks.openMeta).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tt15239678", name: "Dune: Part Two" }),
    );

    // Switch to Friends tab and verify presence label
    const friendsTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Friends"),
    );
    act(() => friendsTab?.click());
    expect(el.textContent).toContain("Bob");
    expect(el.textContent).toContain("In a room");
  });

  it("filters outgoing invitations from badge counts and separates incoming vs outgoing actions", async () => {
    mocks.varaInvitations = [
      {
        id: "vi-in",
        roomId: "r-in",
        direction: "incoming",
        inviter: { userId: "u-2", handle: "bob_02", displayName: "Bob" },
        invitee: { userId: "u-1", handle: "alice_01", displayName: "Alice" },
        memberCount: 2,
      },
      {
        id: "vi-out",
        roomId: "r-out",
        direction: "outgoing",
        inviter: { userId: "u-1", handle: "alice_01", displayName: "Alice" },
        invitee: { userId: "u-3", handle: "claire_03", displayName: "Claire" },
        memberCount: 1,
      },
    ];
    mocks.ciraGroupInvitations = [
      {
        id: "gi-in",
        groupId: "g-1",
        groupName: "Incoming Club",
        direction: "incoming",
        inviter: { userId: "u-2", handle: "bob_02", displayName: "Bob" },
        invitee: { userId: "u-1", handle: "alice_01", displayName: "Alice" },
      },
      {
        id: "gi-out",
        groupId: "g-2",
        groupName: "Outgoing Club",
        direction: "outgoing",
        inviter: { userId: "u-1", handle: "alice_01", displayName: "Alice" },
        invitee: { userId: "u-3", handle: "claire_03", displayName: "Claire" },
      },
    ];

    function IndicatorProbe() {
      const ind = useSalonsIndicator();
      return <span data-testid="indicator">{ind.pendingCount}</span>;
    }

    const el = mount();
    // Mount indicator probe separately to check count.
    const probeHost = document.createElement("div");
    document.body.appendChild(probeHost);
    const probeRoot = createRoot(probeHost);
    act(() => {
      probeRoot.render(<IndicatorProbe />);
    });
    expect(probeHost.textContent).toBe("1");
    act(() => probeRoot.unmount());
    probeHost.remove();

    const roomsTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("nav.salons"),
    )!;
    // Only 1 incoming room invitation counted in the tab badge.
    expect(roomsTab.textContent).toContain("1");
    expect(el.textContent).toContain("Room invitations");
    expect(el.textContent).toContain("Active invitations");
    expect(el.textContent).toContain("Invited Claire");

    const cancelInviteBtn = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Cancel invitation"),
    )!;
    await act(async () => {
      cancelInviteBtn.click();
    });
    expect(mocks.varaRepo.cancelInvitation).toHaveBeenCalledWith("vi-out");

    const groupsTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Groups"),
    )!;
    await act(async () => {
      groupsTab.click();
      await Promise.resolve();
    });
    expect(el.textContent).toContain("Invited by Bob");
    expect(el.textContent).toContain("Invited Claire");
    const cancelGroupBtn = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.trim() === "Cancel",
    )!;
    await act(async () => {
      cancelGroupBtn.click();
    });
    expect(mocks.ciraRepo.cancelGroupInvitation).toHaveBeenCalledWith("gi-out");
  });

  it("does not claim link copied when createLink or copyText fails, and surfaces sync conflict on Open room", async () => {
    mocks.copyText.mockResolvedValueOnce(false);
    mocks.varaRooms = [
      { id: "r-open", ownerId: "u-1", hostId: "u-1", members: [{ userId: "u-1" }] },
    ];
    const el = mount();

    const newRoomBtn = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("New room"),
    )!;
    await act(async () => {
      newRoomBtn.click();
    });
    expect(mocks.activateRoom).toHaveBeenCalled();
    expect(el.textContent).not.toContain("Room created and link copied");
    expect(el.textContent).toContain("Could not copy invite link");

    mocks.syncConflict = true;
    act(() => {
      root?.render(<SalonsView active />);
    });
    const openRoomBtn = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Open room"),
    )!;
    await act(async () => {
      openRoomBtn.click();
    });
    expect(el.textContent).toContain("Leave the current local watch session before entering a room.");
  });

  it("surfaces error feedback when group or friend RPC calls fail", async () => {
    mocks.ciraGroupInvitations = [
      {
        id: "gi-in",
        groupId: "g-1",
        groupName: "Incoming Club",
        direction: "incoming",
        inviter: { userId: "u-2", handle: "bob_02", displayName: "Bob" },
        invitee: { userId: "u-1", handle: "alice_01", displayName: "Alice" },
      },
    ];
    mocks.ciraRelationships = [
      {
        id: "rel-in",
        direction: "incoming",
        status: "pending",
        presence: null,
        profile: { userId: "u-4", handle: "dave_04", displayName: "Dave", avatarKey: null },
      },
      {
        id: "rel-1",
        direction: "accepted",
        status: "accepted",
        presence: "in_vara",
        profile: { userId: "u-2", handle: "bob_02", displayName: "Bob", avatarKey: null },
      },
    ];
    mocks.ciraRepo.acceptGroupInvitation.mockRejectedValueOnce(
      new CiraError("GROUP_INVITE_UNAVAILABLE"),
    );
    mocks.ciraRepo.acceptRequest.mockRejectedValueOnce(new CiraError("NETWORK"));
    mocks.ciraRepo.removeFriend.mockRejectedValueOnce(new Error("boom"));

    const el = mount();
    const groupsTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Groups"),
    )!;
    await act(async () => {
      groupsTab.click();
      await Promise.resolve();
    });
    const acceptGroupBtn = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.trim() === "Accept",
    )!;
    await act(async () => {
      acceptGroupBtn.click();
    });
    expect(el.textContent).toContain("This group invitation is no longer available.");

    const friendsTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Friends"),
    )!;
    act(() => friendsTab.click());
    const acceptFriendBtn = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.trim() === "Accept",
    )!;
    await act(async () => {
      acceptFriendBtn.click();
    });
    expect(el.textContent).toContain("Network error. Check your connection and try again.");

    const removeBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Remove friend"]')!;
    act(() => {
      removeBtn.click();
    });
    const confirmRemoveBtn = [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (b) => b.textContent?.trim() === "Remove",
    )!;
    await act(async () => {
      confirmRemoveBtn.click();
      await Promise.resolve();
    });
    expect(el.textContent).toContain("Something went wrong. Try again.");
  });

  it("shows a back button returning to the originating movie/series when opened from detail", () => {
    mocks.canGoBack = true;
    mocks.meta = { id: "tt1", name: "Black Clover" };
    mocks.goBack.mockClear();
    try {
      const el = mount();
      const backBtn = [...el.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Back to Black Clover"),
      );
      expect(backBtn).toBeTruthy();
      act(() => {
        backBtn!.click();
      });
      expect(mocks.goBack).toHaveBeenCalledTimes(1);
    } finally {
      mocks.canGoBack = false;
      mocks.meta = null;
    }
  });

  it("uses the settings profile avatar for the current user inside an active room even when avatarKey is null", () => {
    mocks.selfAvatar = "/avatars/gandalf.webp";
    mocks.activeRoom = {
      id: "room-1",
      code: "GAND42",
      ownerId: "u-1",
      hostId: "u-1",
      maxMembers: 4,
      state: "idle",
      members: [
        { userId: "u-1", handle: "alice_01", displayName: "Alice", avatarKey: null, isHost: true, joinedAt: "2026-12-04T12:00:00Z" },
        { userId: "u-2", handle: "bob_02", displayName: "Bob", avatarKey: null, isHost: false, joinedAt: "2026-12-04T12:00:00Z" },
      ],
    };

    const el = mount();
    const imgs = [...el.querySelectorAll<HTMLImageElement>("img")].map((img) => img.getAttribute("src"));
    expect(imgs).toContain("/avatars/gandalf.webp");
    expect(el.querySelectorAll("svg")).not.toHaveLength(0);
  });
});
