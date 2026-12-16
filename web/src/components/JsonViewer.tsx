"use client";

import { useState } from "react";
import { IconCheck, IconCode, IconCopy } from "./Icons";

interface JsonViewerProps {
  data: Record<string, unknown>;
  activeCitation: string | null;
  onSelectCitation: (citationKey: string) => void;
}

const CITATION_KEY_REGEX = /^[a-z0-9][a-z0-9_-]{1,79}:p\.\d+$/i;

function formatFieldLabel(key: string): string {
  return key.replace(/_/g, " ");
}

function renderRawJsonLine(line: string, idx: number) {
  const keyMatch = /^(\s*)("[^"]+")(:\s*)(.*)$/.exec(line);
  if (!keyMatch) {
    const trimmed = line.trim();
    if (trimmed.startsWith('"')) {
      const lead = /^(\s*)/.exec(line)?.[1] ?? "";
      return (
        <div key={idx} className="whitespace-pre-wrap break-words">
          <span>{lead}</span>
          <span className="text-signal">{trimmed}</span>
        </div>
      );
    }
    return (
      <div key={idx} className="whitespace-pre-wrap break-words text-ink-secondary">
        {line}
      </div>
    );
  }

  const [, indent = "", rawKey = "", colon = "", rest = ""] = keyMatch;
  const valTrim = rest.trim();
  let valClass = "text-ink-secondary";
  if (valTrim.startsWith('"')) {
    valClass = "text-signal";
  } else if (/^-?\d|true|false/.test(valTrim)) {
    valClass = "text-warn";
  }

  return (
    <div key={idx} className="whitespace-pre-wrap break-words">
      <span>{indent}</span>
      <span className="font-medium text-ink">{rawKey}</span>
      <span className="text-ink-secondary">{colon}</span>
      <span className={valClass}>{rest}</span>
    </div>
  );
}

export function JsonViewer({ data, activeCitation, onSelectCitation }: JsonViewerProps) {
  const [viewMode, setViewMode] = useState<"structured" | "raw">("structured");
  const [copied, setCopied] = useState(false);

  const formattedJson = JSON.stringify(data, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard API failure in restricted environments
    }
  };

  const renderValue = (key: string, value: unknown) => {
    if (value === null || value === undefined) {
      return <span className="font-mono text-xs text-ink-secondary">null</span>;
    }

    if (typeof value === "boolean") {
      return (
        <span
          className={[
            "inline-flex rounded-[2px] border px-1.5 py-0.5 font-mono text-xs font-medium",
            value
              ? "border-ok/40 bg-ok-subtle text-ok"
              : "border-hairline bg-surface-subtle text-ink-secondary",
          ].join(" ")}
        >
          {String(value)}
        </span>
      );
    }

    if (typeof value === "number") {
      return (
        <span className="font-mono text-[13px] font-medium tabular-nums text-warn">{value}</span>
      );
    }

    if (typeof value === "string") {
      if (CITATION_KEY_REGEX.test(value.trim())) {
        const clean = value.trim().toLowerCase();
        const isActive = activeCitation?.toLowerCase() === clean;
        return (
          <button
            type="button"
            onClick={() => onSelectCitation(clean)}
            onMouseEnter={() => onSelectCitation(clean)}
            className={[
              "rounded-[2px] border px-1.5 py-0.5 font-mono text-xs font-medium transition-colors duration-100",
              isActive
                ? "border-signal bg-signal text-signal-fg"
                : "border-signal/35 bg-signal-subtle text-signal hover:border-signal",
            ].join(" ")}
          >
            [{clean}]
          </button>
        );
      }
      return <p className="text-[13px] leading-relaxed text-ink break-words">{value}</p>;
    }

    if (Array.isArray(value)) {
      if (value.length === 0) {
        return <span className="font-mono text-xs text-ink-secondary">[]</span>;
      }

      const allCitations =
        key.toLowerCase().includes("citation") ||
        value.every((v) => typeof v === "string" && CITATION_KEY_REGEX.test(v.trim()));

      if (allCitations) {
        return (
          <div className="flex flex-wrap gap-1.5">
            {value.map((item, idx) => {
              const cite = String(item).trim().toLowerCase();
              const isActive = activeCitation?.toLowerCase() === cite;
              return (
                <button
                  key={`${cite}-${idx}`}
                  type="button"
                  onClick={() => onSelectCitation(cite)}
                  onMouseEnter={() => onSelectCitation(cite)}
                  className={[
                    "rounded-[2px] border px-2 py-0.5 font-mono text-xs font-medium transition-colors duration-100",
                    isActive
                      ? "border-signal bg-signal text-signal-fg"
                      : "border-signal/35 bg-signal-subtle text-signal hover:border-signal",
                  ].join(" ")}
                >
                  [{cite}]
                </button>
              );
            })}
          </div>
        );
      }

      return (
        <ul className="space-y-1.5">
          {value.map((item, idx) => (
            <li
              key={idx}
              className="flex items-start gap-2 rounded-[2px] border border-hairline bg-canvas px-2.5 py-1.5 text-[13px] text-ink"
            >
              <span className="mt-0.5 font-mono text-xs tabular-nums text-ink-secondary">
                {String(idx + 1).padStart(2, "0")}
              </span>
              <span className="min-w-0 flex-1 break-words">
                {typeof item === "string" || typeof item === "number" || typeof item === "boolean"
                  ? String(item)
                  : JSON.stringify(item)}
              </span>
            </li>
          ))}
        </ul>
      );
    }

    return (
      <pre className="whitespace-pre-wrap break-words rounded-[2px] border border-hairline bg-canvas p-2 font-mono text-xs text-ink">
        {JSON.stringify(value, null, 2)}
      </pre>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="JSON output view mode"
          className="inline-flex rounded-[4px] border border-hairline bg-surface-subtle p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "structured"}
            onClick={() => setViewMode("structured")}
            className={[
              "rounded-[2px] px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-100",
              viewMode === "structured"
                ? "bg-surface text-signal"
                : "text-ink-secondary hover:text-ink",
            ].join(" ")}
          >
            Structured fields
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "raw"}
            onClick={() => setViewMode("raw")}
            className={[
              "inline-flex items-center gap-1 rounded-[2px] px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-100",
              viewMode === "raw"
                ? "bg-surface text-signal"
                : "text-ink-secondary hover:text-ink",
            ].join(" ")}
          >
            <IconCode className="h-3.5 w-3.5" />
            <span>Raw JSON</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-[4px] border border-hairline bg-surface px-2.5 py-1 font-mono text-xs text-ink-secondary transition-colors duration-100 hover:border-hairline-strong hover:text-ink active:translate-y-px"
        >
          {copied ? (
            <>
              <IconCheck className="h-3.5 w-3.5 text-ok" />
              <span className="text-ok">Copied JSON</span>
            </>
          ) : (
            <>
              <IconCopy className="h-3.5 w-3.5" />
              <span>Copy JSON</span>
            </>
          )}
        </button>
      </div>

      {viewMode === "structured" ? (
        <dl className="divide-y divide-hairline overflow-hidden rounded-[4px] border border-hairline bg-surface">
          {Object.entries(data).map(([key, value]) => (
            <div
              key={key}
              className="grid grid-cols-1 gap-1.5 px-3.5 py-2.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-4"
            >
              <dt className="instrument-label pt-0.5 break-words">{formatFieldLabel(key)}</dt>
              <dd className="min-w-0">{renderValue(key, value)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <pre className="rounded-[4px] border border-hairline bg-canvas p-3.5 font-mono text-[12px] leading-relaxed">
          {formattedJson.split("\n").map((line, idx) => renderRawJsonLine(line, idx))}
        </pre>
      )}
    </div>
  );
}
