"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { fetchHealth } from "@/lib/api";
import type { HealthResponse } from "@/lib/types";
import { IconChart, IconDocument, IconMoon, IconSearch, IconSun } from "./Icons";

const NAV_ITEMS = [
  { href: "/", label: "Workbench", icon: IconSearch },
  { href: "/documents", label: "Documents", icon: IconDocument },
  { href: "/evals", label: "Evaluations", icon: IconChart },
] as const;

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

export function TopBar() {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const theme = useSyncExternalStore<ThemeMode>(
    subscribeTheme,
    getClientTheme,
    () => "light"
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    fetchHealth()
      .then((res) => {
        if (!cancelled) {
          setHealth(res);
          setHealthError(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHealthError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleTheme = () => {
    setStoredTheme(theme === "light" ? "dark" : "light");
  };

  return (
    <header className="sticky top-0 z-30 border-b border-hairline bg-surface">
      <div className="mx-auto flex min-h-[54px] max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:flex-nowrap sm:gap-3 sm:px-6">
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-start sm:gap-6">
          <Link
            href="/"
            className="group flex shrink-0 items-center gap-2.5 text-ink no-underline"
          >
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border border-signal bg-signal-subtle font-mono text-xs font-semibold text-signal transition-colors duration-100 group-hover:bg-signal group-hover:text-signal-fg">
              V
            </span>
            <div className="flex items-baseline gap-2">
              <span className="text-[15px] font-semibold tracking-tight text-ink">VeriRAG</span>
              <span className="hidden font-mono text-xs tracking-wider text-ink-secondary lg:inline">
                RAG · Eval
              </span>
            </div>
          </Link>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-hairline bg-surface text-ink-secondary transition-colors duration-100 hover:border-hairline-strong hover:text-ink active:translate-y-px sm:hidden"
          >
            {theme === "light" ? (
              <IconMoon className="h-4 w-4" />
            ) : (
              <IconSun className="h-4 w-4" />
            )}
          </button>

          <nav aria-label="Primary views" className="hidden items-center gap-1 sm:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={[
                    "relative inline-flex min-h-[36px] items-center gap-1.5 rounded-[4px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-100",
                    active
                      ? "bg-signal-subtle text-signal"
                      : "text-ink-secondary hover:bg-surface-subtle hover:text-ink",
                  ].join(" ")}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 -bottom-[9px] h-[2px] bg-signal"
                    />
                  ) : null}
                </Link>
              );
            })}
          </nav>
        </div>

        <nav
          aria-label="Mobile views"
          className="flex w-full items-center gap-1 border-t border-hairline pt-1.5 sm:hidden"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={[
                  "inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[4px] px-2 py-1.5 text-[13px] font-medium transition-colors duration-100",
                  active
                    ? "bg-signal-subtle text-signal"
                    : "text-ink-secondary hover:bg-surface-subtle hover:text-ink",
                ].join(" ")}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="hidden items-center gap-2.5 sm:flex">
          {health ? (
            <div
              className="hidden items-center gap-2 rounded-[2px] border border-hairline bg-canvas px-2.5 py-1 font-mono text-xs tabular-nums text-ink-secondary md:flex"
              title={`PostgreSQL ${health.postgres_latency_ms}ms · pgvector ${health.pgvector_version ?? "n/a"} · ${health.documents_count} docs / ${health.chunks_count} chunks · fallback ${health.lite_model}`}
            >
              <span
                className={[
                  "inline-block h-2 w-2 rounded-full",
                  health.status === "ok" ? "bg-ok" : "bg-err",
                ].join(" ")}
              />
              <span>pgvector {health.pgvector_version ?? "off"}</span>
              <span className="text-hairline-strong">|</span>
              <span>{health.documents_count} docs</span>
              <span className="text-hairline-strong">|</span>
              <span
                className={
                  health.provider === "gemini"
                    ? "font-medium text-signal"
                    : "font-medium text-warn"
                }
              >
                {health.provider === "gemini" ? health.llm_model : "offline-test"}
              </span>
            </div>
          ) : healthError ? (
            <div className="hidden items-center gap-1.5 rounded-[2px] border border-err/40 bg-err-subtle px-2.5 py-1 font-mono text-xs text-err md:flex">
              <span className="inline-block h-2 w-2 rounded-full bg-err" />
              <span>API offline</span>
            </div>
          ) : (
            <div className="hidden h-7 w-52 animate-pulse rounded-[2px] bg-surface-subtle md:block" />
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-hairline bg-surface text-ink-secondary transition-colors duration-100 hover:border-hairline-strong hover:text-ink active:translate-y-px"
          >
            {theme === "light" ? (
              <IconMoon className="h-4 w-4" />
            ) : (
              <IconSun className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
