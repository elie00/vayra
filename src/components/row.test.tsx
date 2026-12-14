// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { intrinsicSizeForShape, Row } from "./row";

vi.mock("@/lib/i18n", () => ({
  useT: () => (key: string) => key,
}));

vi.mock("@/lib/settings", () => ({
  useSettings: () => ({
    settings: {
      posterScale: 1,
      rowTitleScale: 1,
      hidePosterTitles: false,
    },
  }),
}));

vi.mock("@/lib/view", () => ({
  useView: () => ({
    rememberRowScroll: () => undefined,
    recallRowScroll: () => undefined,
  }),
}));

vi.mock("@/lib/platform", () => ({
  isMobileTauri: () => false,
}));

describe("intrinsicSizeForShape", () => {
  it("returns matching intrinsic heights per row shape", () => {
    expect(intrinsicSizeForShape("service")).toBe("auto 5rem");
    expect(intrinsicSizeForShape("compact")).toBe("auto 7rem");
    expect(intrinsicSizeForShape("tile")).toBe("auto 8.5rem");
    expect(intrinsicSizeForShape("banner")).toBe("auto 9.5rem");
    expect(intrinsicSizeForShape("portrait")).toBe("auto 200px");
    expect(intrinsicSizeForShape("landscape")).toBe("auto 200px");
    expect(intrinsicSizeForShape("rank")).toBe("auto 200px");
  });
});

describe("Row LazyChild containIntrinsicSize", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class ResizeObserverStub {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class IntersectionObserverStub {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("uses auto 5rem instead of auto 200px for lazy service tiles", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <Row title="Your Streaming" min={172} shape="service" alwaysActive>
          {Array.from({ length: 8 }).map((_, i) => (
            <button key={i} type="button">
              Service {i + 1}
            </button>
          ))}
        </Row>,
      );
    });

    const track = host.querySelector(".harbor-row-track");
    expect(track).not.toBeNull();
    const wrappers = Array.from(track!.children) as HTMLElement[];
    expect(wrappers).toHaveLength(8);
    expect(wrappers[6].style.containIntrinsicSize).toBe("auto 5rem");
    expect(wrappers[7].style.containIntrinsicSize).toBe("auto 5rem");

    act(() => {
      root.unmount();
    });
  });
});
