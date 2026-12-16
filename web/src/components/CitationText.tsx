"use client";

import type { ReactNode } from "react";
import { parseCitationSegments } from "@/lib/citations";

interface CitationTextProps {
  text: string;
  validCitationKeys: Set<string>;
  activeCitation: string | null;
  onSelectCitation: (citationKey: string) => void;
  isStreaming?: boolean;
}

const INLINE_FORMAT_REGEX = /(`[^`\n]+`|\*\*[^*\n]+?\*\*)/g;

function renderFormattedInline(raw: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIdx = 0;

  for (const match of raw.matchAll(INLINE_FORMAT_REGEX)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(<span key={`${keyPrefix}-t-${tokenIdx++}`}>{raw.slice(lastIndex, start)}</span>);
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${tokenIdx++}`}
          className="rounded-[2px] border border-hairline bg-surface-subtle px-1 py-0.5 font-mono text-[12px] text-ink"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${tokenIdx++}`} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>
      );
    } else {
      nodes.push(<span key={`${keyPrefix}-r-${tokenIdx++}`}>{token}</span>);
    }
    lastIndex = start + token.length;
  }

  if (lastIndex < raw.length) {
    nodes.push(<span key={`${keyPrefix}-e-${tokenIdx++}`}>{raw.slice(lastIndex)}</span>);
  }

  return nodes;
}

interface Block {
  kind: "paragraph" | "ul" | "ol";
  lines: string[];
}

function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let current: Block | null = null;

  const flush = () => {
    if (current && current.lines.length > 0) {
      blocks.push(current);
    }
    current = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flush();
      continue;
    }

    const ulMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      if (current?.kind !== "ul") {
        flush();
        current = { kind: "ul", lines: [] };
      }
      current.lines.push(ulMatch[1] || "");
      continue;
    }

    const olMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      if (current?.kind !== "ol") {
        flush();
        current = { kind: "ol", lines: [] };
      }
      current.lines.push(olMatch[1] || "");
      continue;
    }

    if (current?.kind !== "paragraph") {
      flush();
      current = { kind: "paragraph", lines: [] };
    }
    current.lines.push(rawLine);
  }
  flush();

  return blocks;
}

export function CitationText({
  text,
  validCitationKeys,
  activeCitation,
  onSelectCitation,
  isStreaming = false,
}: CitationTextProps) {
  const renderLine = (line: string, lineKey: string, showCursor: boolean) => {
    const segments = parseCitationSegments(line);
    return (
      <>
        {segments.map((seg, idx) => {
          if (seg.kind === "text") {
            return (
              <span key={`${lineKey}-seg-${idx}`}>
                {renderFormattedInline(seg.value, `${lineKey}-seg-${idx}`)}
              </span>
            );
          }
          const key = (seg.citationKey || "").toLowerCase();
          const isValid = validCitationKeys.size === 0 || validCitationKeys.has(key);
          const isActive = activeCitation?.toLowerCase() === key;

          return (
            <button
              key={`${lineKey}-${key}-${idx}`}
              type="button"
              onClick={() => onSelectCitation(key)}
              onMouseEnter={() => onSelectCitation(key)}
              title={
                isValid
                  ? `Inspect retrieved chunk ${key}`
                  : `Unverified citation ${key} — not in retrieved top-K context`
              }
              className={[
                "mx-0.5 inline-flex items-center rounded-[2px] border px-1.5 py-0.5 align-baseline font-mono text-xs font-medium transition-colors duration-100",
                isValid
                  ? isActive
                    ? "border-signal bg-signal text-signal-fg"
                    : "border-signal/35 bg-signal-subtle text-signal hover:border-signal"
                  : "border-err/40 bg-err-subtle text-err",
              ].join(" ")}
            >
              {seg.value}
            </button>
          );
        })}
        {showCursor ? <span className="stream-cursor" aria-hidden="true" /> : null}
      </>
    );
  };

  const blocks = parseBlocks(text);

  return (
    <div className="max-w-[68ch] space-y-2.5 text-[14px] leading-relaxed text-ink">
      {blocks.map((block, bIdx) => {
        const isLastBlock = bIdx === blocks.length - 1;
        if (block.kind === "ul") {
          return (
            <ul key={`b-${bIdx}`} className="space-y-1.5 pl-1">
              {block.lines.map((item, iIdx) => (
                <li key={`li-${bIdx}-${iIdx}`} className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-2 inline-block h-1.5 w-1.5 shrink-0 rounded-[2px] bg-signal"
                  />
                  <span className="min-w-0 flex-1 break-words">
                    {renderLine(
                      item,
                      `ul-${bIdx}-${iIdx}`,
                      isStreaming && isLastBlock && iIdx === block.lines.length - 1
                    )}
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.kind === "ol") {
          return (
            <ol key={`b-${bIdx}`} className="space-y-1.5 pl-0.5">
              {block.lines.map((item, iIdx) => (
                <li key={`ol-${bIdx}-${iIdx}`} className="flex items-start gap-2.5">
                  <span className="mt-0.5 w-4 shrink-0 font-mono text-xs font-medium tabular-nums text-ink-secondary">
                    {iIdx + 1}.
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    {renderLine(
                      item,
                      `ol-${bIdx}-${iIdx}`,
                      isStreaming && isLastBlock && iIdx === block.lines.length - 1
                    )}
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={`b-${bIdx}`} className="whitespace-pre-wrap break-words">
            {renderLine(block.lines.join("\n"), `p-${bIdx}`, isStreaming && isLastBlock)}
          </p>
        );
      })}
    </div>
  );
}
