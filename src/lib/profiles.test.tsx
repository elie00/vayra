// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProfilesProvider, useProfiles } from "./profiles";
import { ParentalProvider, useParental } from "./parental";
import { hashProfilePassword } from "./profile-password";

const primary = (name: string) => JSON.stringify({
  profiles: [{ id: "p_fixture", name, avatar: null, color: "#7dd3fc", isPrimary: true, shareStremioWith: null, passwordHash: null, hideContent: null, lockedTabs: null, kid: null, createdAt: 1 }],
  activeId: "p_fixture",
});

async function launchName(): Promise<string> {
  let name = "";
  function Probe() {
    name = useProfiles().profiles[0]?.name ?? "";
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ProfilesProvider><Probe /></ProfilesProvider>));
  await act(async () => root.unmount());
  return name;
}

beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

it("keeps the same guest name from one launch to the next", async () => {
  localStorage.setItem("harbor.profiles.v1", primary("Guest 3914"));
  localStorage.setItem("harbor.together.name", "Guest 7781");
  expect(await launchName()).toBe("Guest 3914");
  expect(await launchName()).toBe("Guest 3914");
});

it("still replaces a placeholder with the name chosen for watch parties", async () => {
  localStorage.setItem("harbor.profiles.v1", primary("Guest 3914"));
  localStorage.setItem("harbor.together.name", "Camille");
  expect(await launchName()).toBe("Camille");
});

it("never opens the profile picker and keeps the primary profile active & linked when legacy secondary profiles exist", async () => {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      profiles: [
        { id: "p_primary", name: "Elie", avatar: null, color: "#7dd3fc", isPrimary: true, shareStremioWith: null, passwordHash: null, hideContent: null, lockedTabs: null, kid: null, settingsLinked: false, createdAt: 1 },
        { id: "p_second", name: "Second", avatar: null, color: "#60a5fa", isPrimary: false, shareStremioWith: "p_primary", passwordHash: null, hideContent: null, lockedTabs: null, kid: null, settingsLinked: false, createdAt: 2 },
      ],
      activeId: "p_second",
    }),
  );
  let snapshot: { activeId: string | null; pickerOpen: boolean; settingsLinked?: boolean } | null = null;
  function Probe() {
    const p = useProfiles();
    snapshot = { activeId: p.activeId, pickerOpen: p.pickerOpen, settingsLinked: p.activeProfile?.settingsLinked };
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ProfilesProvider><Probe /></ProfilesProvider>));
  await act(async () => root.unmount());
  expect(snapshot).toEqual({ activeId: "p_primary", pickerOpen: false, settingsLinked: true });
});

it("returns the newly created profile synchronously even under batched state updates", async () => {
  localStorage.setItem("harbor.profiles.v1", primary("Elie"));
  let api!: ReturnType<typeof useProfiles>;
  function Probe() {
    api = useProfiles();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ProfilesProvider><Probe /></ProfilesProvider>));
  let created: ReturnType<typeof api.createProfile> | undefined;
  await act(async () => {
    created = api.createProfile({ name: "Kid", color: "#60a5fa", kid: { age: 7, curfewMinutes: 30, parentPinHash: null } });
  });
  expect(created).toBeDefined();
  expect(created?.name).toBe("Kid");
  expect(created?.shareStremioWith).toBe("p_fixture");
  expect(api.profiles.some((p) => p.id === created?.id)).toBe(true);
  await act(async () => root.unmount());
});

it("clears sessionUnlockedIds for the active profile when parental.lock() is called", async () => {
  const pinHash = await hashProfilePassword("1234");
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      profiles: [
        {
          id: "p_locked",
          name: "Elie",
          avatar: null,
          color: "#7dd3fc",
          isPrimary: true,
          shareStremioWith: null,
          passwordHash: pinHash,
          hideContent: null,
          lockedTabs: { anime: true, liveTv: false, sports: false, adult: false, settings: false },
          kid: null,
          createdAt: 1,
        },
      ],
      activeId: "p_locked",
    }),
  );
  let profilesApi!: ReturnType<typeof useProfiles>;
  let parentalApi!: ReturnType<typeof useParental>;
  function Probe() {
    profilesApi = useProfiles();
    parentalApi = useParental();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <ProfilesProvider>
        <ParentalProvider>
          <Probe />
        </ParentalProvider>
      </ProfilesProvider>,
    ),
  );
  expect(parentalApi.locked).toBe(true);

  await act(async () => {
    profilesApi.selectProfile("p_locked", { unlocked: true });
  });
  expect(profilesApi.sessionUnlockedIds.has("p_locked")).toBe(true);
  expect(parentalApi.locked).toBe(false);

  await act(async () => {
    parentalApi.lock();
  });
  expect(profilesApi.sessionUnlockedIds.has("p_locked")).toBe(false);
  expect(parentalApi.locked).toBe(true);

  await act(async () => root.unmount());
});
