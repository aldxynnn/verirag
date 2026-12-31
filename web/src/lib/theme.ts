"use client";
import { useSyncExternalStore } from "react";

type ThemeMode = "light" | "dark";

const themeListeners = new Set<() => void>();

function getClientTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  const stored = window.localStorage.getItem("verirag-theme");
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function subscribeTheme(callback: () => void): () => void {
  themeListeners.add(callback);
  return () => {
    themeListeners.delete(callback);
  };
}

function setStoredTheme(next: ThemeMode): void {
  window.localStorage.setItem("verirag-theme", next);
  document.documentElement.dataset.theme = next;
  for (const listener of themeListeners) {
    listener();
  }
}

export function useTheme() {
  const theme = useSyncExternalStore<ThemeMode>(subscribeTheme, getClientTheme, () => "light");
  return { theme, toggleTheme: () => setStoredTheme(theme === "light" ? "dark" : "light") };
}
