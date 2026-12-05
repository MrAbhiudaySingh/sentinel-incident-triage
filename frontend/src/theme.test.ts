// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setTheme } from "./theme";

let reduced = false;
let done: () => void;
const start = vi.fn((update: () => void) => {
  update();
  return { ready: Promise.resolve(), finished: new Promise<void>((resolve) => { done = resolve; }) };
});
const root = document.documentElement;

beforeEach(() => {
  reduced = false;
  localStorage.clear();
  root.dataset.theme = "light";
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion") && reduced }));
  vi.stubGlobal("innerWidth", 1600);
  vi.stubGlobal("innerHeight", 900);
  Object.assign(document, { startViewTransition: start });
  root.animate = vi.fn();
  start.mockClear();
});
afterEach(() => { Reflect.deleteProperty(document, "startViewTransition"); });

test("a visible theme change bleeds in slowly through the 6 by 8 ink sprite", async () => {
  setTheme("dark");
  await Promise.resolve();
  expect(start).toHaveBeenCalledOnce();
  expect(root.dataset.theme).toBe("dark");
  expect(root.classList.contains("inking")).toBe(true);
  const [frames, options] = vi.mocked(root.animate).mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
  expect(frames).toHaveLength(48);
  // 900px tall viewport: a frame is 1.2x that high, 16:9 and centred; frame 7 is column 1 of row 1
  expect(frames[0]).toEqual({ maskPosition: "-160px -90px", maskSize: "11520px 8640px", easing: "steps(1, end)" });
  expect(frames[7].maskPosition).toBe("-2080px -1170px");
  expect(frames[47].maskPosition).toBe("-9760px -7650px");
  expect(options.duration).toBeGreaterThanOrEqual(2000);
  expect(options.pseudoElement).toBe("::view-transition-new(root)");
  done();
  await new Promise((resolve) => setTimeout(resolve));
  expect(root.classList.contains("inking")).toBe(false);
});

test("reduced motion, no visible change or no browser support switch at once", () => {
  reduced = true;
  setTheme("dark");
  expect(root.dataset.theme).toBe("dark");
  reduced = false;
  setTheme("dark");
  Reflect.deleteProperty(document, "startViewTransition");
  setTheme("light");
  expect(root.dataset.theme).toBe("light");
  expect(start).not.toHaveBeenCalled();
});
