// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TitlePlate } from "./title-plate";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("renders the title immediately without a 700ms blackout hold", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(<TitlePlate title="Blade Runner" loading={true} />);
  });
  const heading = host.querySelector("h1");
  expect(heading?.textContent).toBe("Blade Runner");
  expect(heading?.className).toContain("opacity-100");
});
