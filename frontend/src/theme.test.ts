// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setTheme } from "./theme";

// jsdom has neither a canvas nor decoded images: stand in for both and drive the frames by hand
let reduced = false, ready = true, queue: FrameRequestCallback[] = [];
let drawn: number[] = [];
const context = { globalAlpha: 1, globalCompositeOperation: "", fillStyle: "", clearRect() {}, fillRect() {}, drawImage() { drawn.push(context.globalAlpha); } };
Object.defineProperties(HTMLImageElement.prototype, {
  complete: { configurable: true, get: () => ready },
  naturalWidth: { configurable: true, get: () => (ready ? 16000 : 0) },
});
HTMLCanvasElement.prototype.getContext = (() => context) as never;

const root = document.documentElement;
const ink = () => document.querySelectorAll("canvas.ink");
const step = (time: number) => queue.splice(0).forEach((frame) => frame(time));

beforeEach(() => {
  reduced = false; ready = true; queue = []; drawn = [];
  localStorage.clear();
  root.dataset.theme = "light";
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduced-motion") && reduced }));
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => queue.push(frame));
  vi.stubGlobal("cancelAnimationFrame", () => { queue = []; });
});
afterEach(() => { step(0); step(1e9); step(2e9); document.body.innerHTML = ""; });

test("ink covers the page, the theme changes underneath, then the ink recedes", () => {
  setTheme("dark");
  expect(ink()).toHaveLength(1);
  step(1000); step(1300);
  expect(root.dataset.theme).toBe("light");
  step(1610);
  expect(root.dataset.theme).toBe("dark");
  step(1700); step(2350);
  expect(ink()).toHaveLength(1);
  step(2410);
  expect(ink()).toHaveLength(0);
});

test("the ink never stands still: apart from the theme change itself, each moment looks different", () => {
  setTheme("dark");
  const seen: string[] = [];
  for (let time = 1000; ink().length; time += 40) { drawn = []; step(time); if (ink().length) seen.push(drawn.join()); }
  expect(seen.filter((look, i) => look === seen[i - 1]).length).toBeLessThanOrEqual(1);
  expect(seen.length * 40).toBeLessThanOrEqual(1500);
});

test("every display frame differs: neighbouring ink frames are blended, not stepped", () => {
  setTheme("dark");
  step(1000); step(1300); // the first frame also cuts the strip
  drawn = []; step(1307);
  const first = drawn;
  drawn = []; step(1314);
  expect(first).toHaveLength(2);
  expect(first[0] + first[1]).toBeCloseTo(1);
  expect(drawn).not.toEqual(first);
});

test("switching again mid-way settles the first switch and starts one new one", () => {
  setTheme("dark");
  step(1000);
  setTheme("light");
  expect(root.dataset.theme).toBe("dark");
  expect(ink()).toHaveLength(1);
});

test("reduced motion, no visible change or an unloaded sprite switch at once", () => {
  reduced = true;
  setTheme("dark");
  expect(root.dataset.theme).toBe("dark");
  reduced = false;
  setTheme("dark");
  ready = false;
  setTheme("light");
  expect(root.dataset.theme).toBe("light");
  expect(ink()).toHaveLength(0);
});
