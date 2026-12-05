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

test("a visible theme change bleeds in through the 25 frame ink sprite", async () => {
  setTheme("dark");
  await Promise.resolve();
  expect(start).toHaveBeenCalledOnce();
  expect(root.dataset.theme).toBe("dark");
  expect(root.classList.contains("inking")).toBe(true);
  const [frames, options] = vi.mocked(root.animate).mock.calls[0] as [PropertyIndexedKeyframes, KeyframeAnimationOptions];
  // 900px tall viewport: the frame is 1.2x that high, 16:9, centred, and ends 24 frames along
  expect(frames.maskPosition).toEqual(["-160px -90px", "-46240px -90px"]);
  expect(frames.maskSize).toEqual(["48000px 1080px", "48000px 1080px"]);
  expect(options.easing).toBe("steps(24)");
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
