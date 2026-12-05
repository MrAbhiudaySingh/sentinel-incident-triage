import { useSyncExternalStore } from "react";
import inkSprite from "./assets/ink.webp";

export type Theme = "system" | "light" | "dark";
const KEY = "sentinel.theme";
const listeners = new Set<() => void>();

const read = (): Theme => (localStorage.getItem(KEY) as Theme | null) ?? "system";
const isDark = (theme: Theme) => theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);

export function applyTheme(theme: Theme = read()) {
  document.documentElement.dataset.theme = isDark(theme) ? "dark" : "light";
}

/*
 * Ink bleed: technique and frames from CodyHouse (re-timed by scripts/make_ink_sprite.py), https://github.com/codyhouse/ink-transition-effect
 * License: https://codyhouse.co/mit (see docs/ASSETS.md)
 */
const COLS = 6, ROWS = 8, RATIO = 16 / 9, DURATION = 2200;
new Image().src = inkSprite; // fetched ahead, or the first switch would have no mask to draw
let latest: ViewTransition | undefined;

/** Reveals the new theme through the spreading ink. */
function bleed(apply: () => void) {
  const width = Math.max(innerWidth, innerHeight * 1.2 * RATIO), height = width / RATIO;
  const maskSize = `${Math.round(width * COLS)}px ${Math.round(height * ROWS)}px`;
  const frames = Array.from({ length: COLS * ROWS }, (_, i) => ({
    maskPosition: `${Math.round((innerWidth - width) / 2 - (i % COLS) * width)}px ${Math.round((innerHeight - height) / 2 - Math.floor(i / COLS) * height)}px`,
    maskSize,
    easing: "steps(1, end)",
  }));
  document.documentElement.classList.add("inking");
  const transition = (latest = document.startViewTransition(apply));
  transition.ready.then(() => document.documentElement.animate(
    frames,
    { duration: DURATION, fill: "forwards", pseudoElement: "::view-transition-new(root)" },
  )).catch(() => {}); // a skipped transition has already switched the theme
  const clear = () => { if (latest === transition) document.documentElement.classList.remove("inking"); };
  transition.finished.then(clear, clear);
}

export function setTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  const apply = () => { applyTheme(theme); listeners.forEach((l) => l()); };
  const visible = isDark(theme) !== (document.documentElement.dataset.theme === "dark");
  if (!visible || !document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
  bleed(apply);
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), read);
  return [theme, setTheme];
}
