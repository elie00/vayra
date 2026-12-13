// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NewEpisodeBadge } from "./new-episode-badge";

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) =>
    vars ? key.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? "")) : key,
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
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

describe("NewEpisodeBadge", () => {
  it("renders nothing when count <= 0", async () => {
    await act(async () => root.render(<NewEpisodeBadge count={0} />));
    expect(host.querySelector("[data-new-episode-badge]")).toBeNull();
  });

  it("renders Netflix-inspired split pill for a single new episode", async () => {
    await act(async () => root.render(<NewEpisodeBadge count={1} />));
    const badge = host.querySelector("[data-new-episode-badge]")!;
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain("New episode");
    expect(badge.textContent).toContain("Watch now");
    expect(badge.getAttribute("title")).toBe("1 new episode since you last watched");
  });

  it("uses plural copy for multiple new episodes and hides Watch now when compact", async () => {
    await act(async () => root.render(<NewEpisodeBadge count={3} compact />));
    const badge = host.querySelector("[data-new-episode-badge]")!;
    expect(badge.textContent).toContain("New episodes");
    expect(badge.textContent).not.toContain("Watch now");
    expect(badge.getAttribute("title")).toBe("3 new episodes since you last watched");
  });
});
