// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setTheme } from "./theme";

let reduced = false;
let finish: (() => void)[] = [];
const start = vi.fn((update: () => void) => {
  update();
  return { ready: Promise.resolve(), finished: new Promise<void>((resolve) => finish.push(resolve)) };
});
const root = document.documentElement;
const settled = () => new Promise((resolve) => setTimeout(resolve));
const points = (clip: unknown) => String(clip).replace(/^polygon\(|\)$/g, "").split(",").map((p) => p.split(" ").map(parseFloat));

beforeEach(() => {
  reduced = false; finish = [];
  localStorage.clear();
  root.dataset.theme = "light";
  root.className = "";
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion") && reduced }));
  vi.stubGlobal("innerWidth", 1600);
  vi.stubGlobal("innerHeight", 900);
  Object.assign(document, { startViewTransition: start });
  root.animate = vi.fn();
  start.mockClear();
});
afterEach(() => { Reflect.deleteProperty(document, "startViewTransition"); });

test("the new theme itself shows through an ink outline that morphs until it covers the screen", async () => {
  setTheme("dark");
  await Promise.resolve();
  expect(root.dataset.theme).toBe("dark");
  const [frames, options] = vi.mocked(root.animate).mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
  expect(options.pseudoElement).toBe("::view-transition-new(root)");
  expect(options.duration).toBeLessThanOrEqual(1200);
  // the ink waits, hidden, while the browser draws the new theme: starting at once drops frames
  expect(options.delay).toBeGreaterThanOrEqual(100);
  expect(options.fill).toBe("both");
  // every keyframe has the same number of points, so the browser can interpolate on every refresh
  expect(new Set(frames.map((f) => points(f.clipPath).length))).toEqual(new Set([240]));
  expect(frames.every((f) => f.easing === undefined)).toBe(true);
  const offsets = frames.map((f) => f.offset!);
  expect(offsets[0]).toBe(0);
  expect(offsets.at(-1)).toBe(1);
  expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
  expect(points(frames[0].clipPath).every(([x, y]) => x === 800 && y === 450)).toBe(true);
  const corner = Math.hypot(800, 450);
  expect(points(frames.at(-1)!.clipPath).every(([x, y]) => Math.hypot(x - 800, y - 450) >= corner)).toBe(true);
});

test("other motion is held still during the switch, and released after the last one", async () => {
  setTheme("dark");
  setTheme("light");
  finish[0]();
  await settled();
  expect(root.classList.contains("switching")).toBe(true);
  finish[1]();
  await settled();
  expect(root.classList.contains("switching")).toBe(false);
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
