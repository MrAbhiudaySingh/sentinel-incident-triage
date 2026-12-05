import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
const KEY = "sentinel.theme";
const listeners = new Set<() => void>();

const read = (): Theme => (localStorage.getItem(KEY) as Theme | null) ?? "system";

export function applyTheme(theme: Theme = read()) {
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function setTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  applyTheme(theme);
  listeners.forEach((l) => l());
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), read);
  return [theme, setTheme];
}
