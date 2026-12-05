// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setTheme } from "./theme";

let reduced = false;
const start = vi.fn((update: () => void) => { update(); return { ready: Promise.resolve(), finished: Promise.resolve() }; });

beforeEach(() => {
  reduced = false;
  localStorage.clear();
  document.documentElement.dataset.theme = "light";
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion") && reduced }));
  Object.assign(document, { startViewTransition: start });
  document.documentElement.animate = vi.fn();
  start.mockClear();
});
afterEach(() => { Reflect.deleteProperty(document, "startViewTransition"); document.body.innerHTML = ""; });

test("a visible theme change ripples out from where it was asked for", async () => {
  setTheme("dark", { x: 10, y: 20 });
  await Promise.resolve();
  expect(start).toHaveBeenCalledOnce();
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(document.querySelectorAll(".ripple")).toHaveLength(3);
  const [frames] = vi.mocked(document.documentElement.animate).mock.calls[0];
  expect(JSON.stringify(frames)).toContain("at 10px 20px");
});

test("reduced motion, no visible change or no browser support switch at once", () => {
  reduced = true;
  setTheme("dark");
  expect(document.documentElement.dataset.theme).toBe("dark");
  reduced = false;
  setTheme("dark");
  Reflect.deleteProperty(document, "startViewTransition");
  setTheme("light");
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(start).not.toHaveBeenCalled();
  expect(document.querySelector(".ripple")).toBeNull();
});
