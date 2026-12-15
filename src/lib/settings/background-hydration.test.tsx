// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SettingsProvider, useSettings } from "@/lib/settings";

const fixture = vi.hoisted(() => ({
  read: vi.fn(), image: vi.fn(), save: vi.fn(async () => true),
}));
vi.mock("@/lib/settings/file-store", () => ({ readSettingsFile: fixture.read, persistSettings: async () => {} }));
vi.mock("@/lib/theme-storage", () => ({ loadBgImage: fixture.image, saveBgImage: fixture.save }));

it.each([true, false])("preserves the independent background storage (image first %s)", async (first) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  const root = createRoot(document.createElement("div"));
  let current!: ReturnType<typeof useSettings>;
  function Probe() { current = useSettings(); return null; }
  let release!: () => void;
  fixture.image.mockResolvedValue("fixture-image");
  fixture.read.mockResolvedValue(null);
  (first ? fixture.read : fixture.image).mockReturnValueOnce(new Promise((resolve) => {
    release = () => resolve(first ? null : "fixture-image");
  }));
  try {
    await act(async () => root.render(<SettingsProvider><Probe /></SettingsProvider>));
    await act(async () => release());
    expect(current.settings.theme.backgroundImage).toBe("fixture-image");
    expect(fixture.save).not.toHaveBeenCalled();
    await act(async () => current.update({ theme: { ...current.settings.theme, backgroundImage: null } }));
    expect(fixture.save).toHaveBeenCalledExactlyOnceWith(null);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  }
});
