// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollapseToggle } from "./collapse-toggle";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
}));

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("@/lib/platform", () => ({ desktopUx: () => "mac" }));
vi.mock("@/lib/settings", () => ({
  useSettings: () => ({ update: mocks.update }),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("CollapseToggle", () => {
  it("renders an icon-only button with no Collapse label and filled/hollow sidebar states", async () => {
    await act(async () => root.render(<CollapseToggle collapsed={false} compact />));
    const btnExpanded = host.querySelector("button")!;
    expect(btnExpanded.textContent?.trim()).toBe("");
    const iconExpanded = btnExpanded.querySelector('[data-sidebar-icon-state="expanded"]');
    expect(iconExpanded).not.toBeNull();
    expect(iconExpanded?.querySelector('path[fill="currentColor"]')).not.toBeNull();

    await act(async () => root.render(<CollapseToggle collapsed compact />));
    const btnCollapsed = host.querySelector("button")!;
    expect(btnCollapsed.textContent?.trim()).toBe("");
    const iconCollapsed = btnCollapsed.querySelector('[data-sidebar-icon-state="collapsed"]');
    expect(iconCollapsed).not.toBeNull();
    expect(iconCollapsed?.querySelector("line")).not.toBeNull();
    expect(iconCollapsed?.querySelector('path[fill="currentColor"]')).toBeNull();
  });
});
