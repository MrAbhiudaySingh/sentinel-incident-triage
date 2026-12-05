import { useSyncExternalStore } from "react";
import inkStrip from "./assets/ink.png";

export type Theme = "system" | "light" | "dark";
const KEY = "sentinel.theme";
const listeners = new Set<() => void>();

const read = (): Theme => (localStorage.getItem(KEY) as Theme | null) ?? "system";
const isDark = (theme: Theme) => theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);

export function applyTheme(theme: Theme = read()) {
  document.documentElement.dataset.theme = isDark(theme) ? "dark" : "light";
}

/*
 * Ink transition: technique and 25 frame strip from CodyHouse, https://github.com/codyhouse/ink-transition-effect
 * License: https://codyhouse.co/mit (see docs/ASSETS.md)
 */
const W = 640, H = 360, COVER_MS = 900, HOLD_MS = 200, REVEAL_MS = 1100; // the hold lets the new theme paint unseen
const CANVAS = { dark: "#0e121a", light: "#f2f4f8" }; // keep in step with --canvas
/** Share of the frame each source frame covers: the strip jumps early and idles late, so playback is paced by area. */
const COVER = [0, .011, .036, .106, .166, .428, .531, .602, .66, .704, .737, .8, .935, .955, .969, .978, .984, .989, .993, .996, .997, .998, .9985, .999, 1];
const strip = new Image();
let slices: HTMLCanvasElement[] | undefined;
/** Cut the 16000px strip into frames once, ahead of time: sampling it whole stalls the first switch. */
const slice = () => (slices ??= COVER.map((_, i) => {
  const frame = document.createElement("canvas");
  frame.width = W;
  frame.height = H;
  frame.getContext("2d")?.drawImage(strip, i * W, 0, W, H, 0, 0, W, H);
  return frame;
}));
strip.onload = slice;
strip.src = inkStrip;
let settle: (() => void) | undefined;

/** Neighbouring frames are blended on a small canvas, so the spread moves on every display refresh. */
function paint(ink: CanvasRenderingContext2D, share: number, color: string) {
  ink.globalCompositeOperation = "source-over";
  ink.globalAlpha = 1;
  ink.clearRect(0, 0, W, H);
  if (share < 1) {
    const i = COVER.findIndex((next, n) => n > 0 && next >= share) - 1;
    const mix = Math.min(Math.max((share - COVER[i]) / (COVER[i + 1] - COVER[i]), 0), 1);
    ink.globalAlpha = 1 - mix;
    ink.drawImage(slice()[i], 0, 0);
    ink.globalCompositeOperation = "lighter";
    ink.globalAlpha = mix;
    ink.drawImage(slice()[i + 1], 0, 0);
    ink.globalAlpha = 1;
    ink.globalCompositeOperation = "source-in";
  }
  ink.fillStyle = color;
  ink.fillRect(0, 0, W, H);
}

const ease = (t: number) => { const x = Math.min(Math.max(t, 0), 1); return x * x * (3 - 2 * x); };

/** Ink in the new theme's background floods the page, the theme switches underneath, and the ink draws back. */
function flood(color: string, apply: () => void) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  canvas.className = "ink";
  canvas.setAttribute("aria-hidden", "true");
  const ink = canvas.getContext("2d");
  if (!ink) return apply();
  document.body.append(canvas);
  let start: number | undefined, switched = false, frame = 0;
  const change = () => { if (!switched) { switched = true; apply(); } };
  settle = () => { cancelAnimationFrame(frame); change(); canvas.remove(); settle = undefined; };
  const draw = (now: number) => {
    const elapsed = now - (start ??= now);
    if (elapsed < COVER_MS) paint(ink, ease(elapsed / COVER_MS), color);
    else if (!switched) { paint(ink, 1, color); change(); }
    else paint(ink, ease(1 - (elapsed - COVER_MS - HOLD_MS) / REVEAL_MS), color);
    if (elapsed >= COVER_MS + HOLD_MS + REVEAL_MS) settle?.();
    else frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
}

export function setTheme(theme: Theme) {
  settle?.();
  localStorage.setItem(KEY, theme);
  const apply = () => { applyTheme(theme); listeners.forEach((l) => l()); };
  const dark = isDark(theme);
  const visible = dark !== (document.documentElement.dataset.theme === "dark");
  // a hidden tab gets no frames, so the switch would never happen
  if (!visible || document.hidden || !strip.complete || !strip.naturalWidth || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
  flood(dark ? CANVAS.dark : CANVAS.light, apply);
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), read);
  return [theme, setTheme];
}
