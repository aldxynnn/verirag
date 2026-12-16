"use client";

import { formatMs } from "@/lib/format";

interface LatencyBarProps {
  embedMs: number;
  retrieveMs: number;
  llmMs: number;
  totalMs: number;
}

export function LatencyBar({ embedMs, retrieveMs, llmMs, totalMs }: LatencyBarProps) {
  const denom = Math.max(embedMs + retrieveMs + llmMs, 1);
  const embedPct = Math.max(0, Math.min(100, (embedMs / denom) * 100));
  const retrievePct = Math.max(0, Math.min(100, (retrieveMs / denom) * 100));
  const llmPct = Math.max(0, 100 - embedPct - retrievePct);

  return (
    <div className="space-y-2" aria-label={`Latency breakdown totaling ${formatMs(totalMs)}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="instrument-label">Stage timing</span>
        <span className="font-mono text-xs font-semibold tabular-nums text-ink">
          {formatMs(totalMs)} total
        </span>
      </div>

      <div className="flex h-2 w-full overflow-hidden rounded-[2px] bg-surface-subtle">
        {embedMs > 0 ? (
          <div
            style={{ width: `${embedPct}%`, backgroundColor: "var(--bar-embed)" }}
            title={`Embed: ${formatMs(embedMs)}`}
          />
        ) : null}
        {retrieveMs > 0 ? (
          <div
            style={{ width: `${retrievePct}%`, backgroundColor: "var(--bar-retrieve)" }}
            title={`Retrieve: ${formatMs(retrieveMs)}`}
          />
        ) : null}
        {llmMs > 0 ? (
          <div
            style={{ width: `${llmPct}%`, backgroundColor: "var(--bar-llm)" }}
            title={`LLM: ${formatMs(llmMs)}`}
          />
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums text-ink-secondary">
        <div className="flex items-center gap-1.5">
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: "var(--bar-embed)" }}
          />
          <span>emb {formatMs(embedMs)}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: "var(--bar-retrieve)" }}
          />
          <span>ret {formatMs(retrieveMs)}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: "var(--bar-llm)" }}
          />
          <span>llm {formatMs(llmMs)}</span>
        </div>
      </div>
    </div>
  );
}
