// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TitlePlate } from "./title-plate";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.restoreAllMocks();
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

it("settles a cached logo without looping infinitely", async () => {
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(400);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(<TitlePlate title="Black Clover" logo="https://example.invalid/logo.png" />);
  });
  const heading = host.querySelector("h1");
  const img = host.querySelector("img");
  expect(heading?.className).toContain("opacity-0");
  expect(img?.className).toContain("opacity-100");
});
