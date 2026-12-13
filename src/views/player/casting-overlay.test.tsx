// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CastDeviceInfo } from "@/lib/cast";
import { CastingOverlay } from "./casting-overlay";

vi.mock("@/lib/i18n", () => ({ useT: () => (key: string) => key }));

const tvDevice: CastDeviceInfo = {
  id: "dlna:lg-oled",
  name: "[LG] webOS TV OLED55BX6LB",
  host: "192.168.1.152",
  port: 1676,
  model: "OLED55BX6LB",
  kind: "dlna",
  control_url: null,
  audio_only: false,
  unavailable_reason: null,
};

const speakerDevice: CastDeviceInfo = {
  ...tvDevice,
  id: "cast:speaker",
  name: "Living Room Speaker",
  kind: "chromecast",
  audio_only: true,
};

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

describe("CastingOverlay", () => {
  it("renders connecting state with modern display emblem, device name, title, and progress bar", async () => {
    await act(async () =>
      root.render(
        <CastingOverlay
          device={tvDevice}
          title="S4 · E10 · Death & Strawberry"
          playing={false}
          connecting
        />,
      ),
    );
    expect(host.textContent).toContain("Connecting to");
    expect(host.textContent).toContain("[LG] webOS TV OLED55BX6LB");
    expect(host.textContent).toContain("S4 · E10 · Death & Strawberry");
    expect(host.querySelector('[data-cast-emblem="display"]')).not.toBeNull();
    expect(host.querySelector("[data-cast-progress]")).not.toBeNull();
  });

  it("switches between Casting and Paused states without the connecting progress bar", async () => {
    await act(async () =>
      root.render(<CastingOverlay device={tvDevice} title="Blade Runner 2049" playing />),
    );
    expect(host.textContent).toContain("Casting to");
    expect(host.querySelector("[data-cast-progress]")).toBeNull();

    await act(async () =>
      root.render(<CastingOverlay device={tvDevice} title="Blade Runner 2049" playing={false} />),
    );
    expect(host.textContent).toContain("Paused on");
  });

  it("uses the modern speaker emblem for audio-only targets", async () => {
    await act(async () =>
      root.render(<CastingOverlay device={speakerDevice} playing connecting />),
    );
    expect(host.querySelector('[data-cast-emblem="audio"]')).not.toBeNull();
  });
});
