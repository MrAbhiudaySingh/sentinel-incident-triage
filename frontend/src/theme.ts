import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
type Point = { x: number; y: number };
const KEY = "sentinel.theme";
const listeners = new Set<() => void>();

const read = (): Theme => (localStorage.getItem(KEY) as Theme | null) ?? "system";
const isDark = (theme: Theme) => theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);

export function applyTheme(theme: Theme = read()) {
  document.documentElement.dataset.theme = isDark(theme) ? "dark" : "light";
}

/** The new theme spreads from `from` like a drop hitting water: a widening circle with three rings on its edge. */
function ripple({ x, y }: Point, apply: () => void) {
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const transition = document.startViewTransition(() => {
    apply();
    for (let i = 0; i < 3; i++) {
      const ring = document.createElement("i");
      ring.className = "ripple";
      ring.setAttribute("aria-hidden", "true");
      ring.style.cssText = `left:${x}px;top:${y}px;width:${reach * 2}px;height:${reach * 2}px;animation-delay:${i * 120}ms`;
      ring.addEventListener("animationend", () => ring.remove());
      document.body.append(ring);
    }
  });
  transition.ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
    { duration: 750, easing: "cubic-bezier(.3,.7,.3,1)", pseudoElement: "::view-transition-new(root)" },
  )).catch(() => {}); // a skipped transition has already switched the theme
}

export function setTheme(theme: Theme, from?: Point) {
  localStorage.setItem(KEY, theme);
  const apply = () => { applyTheme(theme); listeners.forEach((l) => l()); };
  const visible = isDark(theme) !== (document.documentElement.dataset.theme === "dark");
  if (!visible || !document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
  ripple(from ?? { x: innerWidth / 2, y: innerHeight / 2 }, apply);
}

/** Centre of a control, so keyboard activation ripples from the right place too. */
export function centre(element: Element): Point {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

export function useTheme(): [Theme, (t: Theme, from?: Point) => void] {
  const theme = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), read);
  return [theme, setTheme];
}
