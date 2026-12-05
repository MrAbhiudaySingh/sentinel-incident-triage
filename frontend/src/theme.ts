import { useSyncExternalStore } from "react";
import { FRAME_WIDTH, SHAPES } from "./inkShapes";

export type Theme = "system" | "light" | "dark";
const KEY = "sentinel.theme";
const listeners = new Set<() => void>();

const read = (): Theme => (localStorage.getItem(KEY) as Theme | null) ?? "system";
const isDark = (theme: Theme) => theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);

export function applyTheme(theme: Theme = read()) {
  document.documentElement.dataset.theme = isDark(theme) ? "dark" : "light";
}

/*
 * Ink transition: outlines traced from CodyHouse's ink frames, https://github.com/codyhouse/ink-transition-effect
 * License: https://codyhouse.co/mit (see docs/ASSETS.md)
 */
const RATIO = 16 / 9, DURATION = 1100;
const SETTLE = 120; // the ink stays unseen while the new theme is first drawn, or its opening frames drop
const mean = (radii: number[]) => radii.reduce((sum, r) => sum + r, 0) / radii.length;
const FULL = mean(SHAPES[SHAPES.length - 1]);
let latest: ViewTransition | undefined;

/** One keyframe per outline, spaced so the ink's edge moves at an even pace. */
function outlines(): Keyframe[] {
  const scale = Math.max(innerWidth, innerHeight * 1.2 * RATIO) / FRAME_WIDTH;
  return SHAPES.map((radii) => ({
    offset: mean(radii) / FULL,
    clipPath: `polygon(${radii.map((r, i) => {
      const angle = (2 * Math.PI * i) / radii.length;
      return `${(innerWidth / 2 + r * scale * Math.cos(angle)).toFixed(1)}px ${(innerHeight / 2 + r * scale * Math.sin(angle)).toFixed(1)}px`;
    }).join(",")})`,
  }));
}

/** The new theme, live, spreads over the old one inside a morphing ink outline. */
function bleed(apply: () => void) {
  const root = document.documentElement;
  root.classList.add("switching");
  const transition = (latest = document.startViewTransition(apply));
  transition.ready.then(() => root.animate(outlines(), { duration: DURATION, delay: SETTLE, fill: "both", pseudoElement: "::view-transition-new(root)" }))
    .catch(() => {}); // a skipped transition has already switched the theme
  const release = () => { if (latest === transition) root.classList.remove("switching"); };
  transition.finished.then(release, release);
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
