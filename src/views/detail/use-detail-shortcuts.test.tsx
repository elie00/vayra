// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useView, ViewProvider } from "@/lib/view";
import { useDetailShortcuts } from "./use-detail-shortcuts";

vi.mock("@/lib/together/provider", () => ({
  useTogether: () => ({ snapshot: { state: "idle" }, leaveSession: () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

it("leaves Escape and title shortcuts to the active player or picker while detail stays mounted", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const meta = { id: "tt0141842", type: "series" as const, name: "Test" };
  const episode = { season: 1, episode: 1 };
  const actions = {
    trailerOpen: false, layoutEdit: false, setTrailerOpen: vi.fn(), setLayoutEdit: vi.fn(),
    smartPlay: vi.fn(), handleToggleWatchlist: vi.fn(),
  };
  let view!: ReturnType<typeof useView>;
  function Probe() {
    view = useView();
    useDetailShortcuts(actions);
    return null;
  }
  const key = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, cancelable: true });
    act(() => { window.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<ViewProvider><Probe /></ViewProvider>));
    act(() => view.openMeta(meta));
    act(() => view.openPicker(meta, episode, { autoPlay: true, resume: true }));
    expect(key("Escape")).toBe(false);
    expect(view.topKind).toBe("picker");
    act(() => view.openPlayer({ meta, episode, title: "Test", url: "fixture.mp4" }));
    expect(key("Escape")).toBe(false);
    expect(view.topKind).toBe("player");
    expect(key("p")).toBe(false);
    expect(key("w")).toBe(false);
    expect(actions.smartPlay).not.toHaveBeenCalled();
    expect(actions.handleToggleWatchlist).not.toHaveBeenCalled();
    act(() => view.exitPlayback());
    expect(view.topKind).toBe("meta");
    expect(key("p")).toBe(true);
    expect(actions.smartPlay).toHaveBeenCalledOnce();
    expect(key("Escape")).toBe(true);
    expect(view.topKind).toBe("home");
  } finally {
    act(() => root.unmount());
  }
});
