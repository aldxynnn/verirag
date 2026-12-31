"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useTheme } from "@/lib/theme";
import { fetchHealth } from "@/lib/api";
import type { HealthResponse } from "@/lib/types";
import {
  ChartNoAxesColumn as IconChart,
  Files as IconDocument,
  Moon as IconMoon,
  PanelsTopLeft as IconSearch,
  Sun as IconSun,
  Database,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/developer", label: "Workbench", icon: IconSearch },
  { href: "/documents", label: "Documents", icon: IconDocument },
  { href: "/evals", label: "Evaluations", icon: IconChart },
] as const;

export function TopBar() {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (pathname === "/" || pathname === "/chat") return;
    let cancelled = false;
    const refresh = () =>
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
    void refresh();
    window.addEventListener("corpus-change", refresh);
    return () => {
      window.removeEventListener("corpus-change", refresh);
      cancelled = true;
    };
  }, [pathname]);

  if (pathname === "/" || pathname === "/chat") return null;
  return (
    <header className="mast">
      <div className="wrap">
        <Link href="/" className="brand" aria-label="Kembali ke ruang kerja">
          <svg width="34" height="32" viewBox="0 0 34 32" aria-hidden="true">
            <path fill="#a894ff" d="M0 3h10l9 17-4 9z" />
            <path fill="#6744ef" d="M14 29 27 3h7L21 29z" />
            <path fill="#7857f9" d="M14 3h9l-4.5 9z" />
          </svg>
          VeriRAG
        </Link>
        <nav aria-label="Primary views">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
              <Icon size={17} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="system">
          {health && (
            <Link href="/documents">
              <Database size={15} />
              {health.documents_count} docs
            </Link>
          )}
          <span
            title={health ? `pgvector ${health.pgvector_version} · ${health.provider}` : undefined}
          >
            <i className={health?.status === "ok" ? "online" : ""} />
            {healthError
              ? "Unavailable"
              : !health
                ? "Connecting"
                : health.status !== "ok"
                  ? "Degraded"
                  : health.provider === "gemini"
                    ? "API online"
                    : "Text search"}
          </span>
          <button
            onClick={toggleTheme}
            aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
          >
            {theme === "light" ? <IconMoon size={18} /> : <IconSun size={18} />}
          </button>
        </div>
      </div>
    </header>
  );
}
