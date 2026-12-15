"use client";

import { formatMs, formatUsd } from "@/lib/format";
import type { ChunkEvidence, TraceRecord } from "@/lib/types";
import { IconShield, IconTrace } from "./Icons";
import { LatencyBar } from "./LatencyBar";

interface TraceInspectorProps {
  trace: TraceRecord | null;
  liveChunks: ChunkEvidence[];
  recentTraces: TraceRecord[];
  activeCitation: string | null;
  onSelectCitation: (citationKey: string) => void;
  onSelectTrace: (trace: TraceRecord) => void;
  isStreaming: boolean;
}

export function TraceInspector({
  trace,
  liveChunks,
  recentTraces,
  activeCitation,
  onSelectCitation,
  onSelectTrace,
  isStreaming,
}: TraceInspectorProps) {
  const chunks = trace?.top_k_chunks.length ? trace.top_k_chunks : liveChunks;

  return (
    <aside
      aria-label="Trace and Evidence Inspector"
      className="flex flex-col border border-hairline bg-surface rounded-[4px]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
        <div className="flex items-center gap-2">
          <IconTrace className="h-4 w-4 text-signal" />
          <h2 className="text-[14px] font-semibold tracking-tight text-ink">
            Trace &amp; evidence inspector
          </h2>
        </div>
        {trace ? (
          <span className="rounded-[2px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
            {trace.request_id}
          </span>
        ) : isStreaming ? (
          <span className="font-mono text-xs text-signal">streaming...</span>
        ) : null}
      </div>

      {!trace && chunks.length === 0 ? (
        <div className="space-y-4 p-4">
          <div className="rounded-[4px] border border-dashed border-hairline bg-canvas p-4">
            <p className="text-[13px] font-medium text-ink">No active request trace</p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              Run a query or extraction to inspect top-K vector, lexical, and RRF scores,
              per-stage timing, token counts, and citation verification results.
            </p>
          </div>

          {recentTraces.length > 0 ? (
            <div className="space-y-2">
              <p className="instrument-label">Recent persisted traces</p>
              <ul className="divide-y divide-hairline border border-hairline rounded-[4px]">
                {recentTraces.slice(0, 5).map((item) => (
                  <li key={item.request_id}>
                    <button
                      type="button"
                      onClick={() => onSelectTrace(item)}
                      className="flex w-full flex-col gap-1 px-3 py-2 text-left transition-colors duration-100 hover:bg-surface-subtle"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-ink">
                          {item.query_text}
                        </span>
                        <span className="shrink-0 font-mono text-xs tabular-nums text-ink-secondary">
                          {formatMs(item.total_ms)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-xs text-ink-secondary">
                        <span>{item.retrieval_mode}</span>
                        <span>·</span>
                        <span>{item.endpoint}</span>
                        {item.injection_detected ? (
                          <span className="text-err">injection blocked</span>
                        ) : item.refused ? (
                          <span className="text-warn">refused</span>
                        ) : (
                          <span className="text-ok">grounded</span>
                        )}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="divide-y divide-hairline">
          {/* Telemetry summary */}
          {trace ? (
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                <span className="rounded-[2px] border border-hairline bg-canvas px-1.5 py-0.5 text-ink">
                  {trace.retrieval_mode}
                </span>
                <span className="rounded-[2px] border border-hairline bg-canvas px-1.5 py-0.5 text-ink-secondary">
                  {trace.model}
                </span>
                {trace.injection_detected ? (
                  <span className="rounded-[2px] border border-err/40 bg-err-subtle px-1.5 py-0.5 font-medium text-err">
                    injection blocked
                  </span>
                ) : trace.refused ? (
                  <span className="rounded-[2px] border border-warn/40 bg-warn-subtle px-1.5 py-0.5 font-medium text-warn">
                    abstained
                  </span>
                ) : trace.citation_check_passed ? (
                  <span className="inline-flex items-center gap-1 rounded-[2px] border border-ok/40 bg-ok-subtle px-1.5 py-0.5 font-medium text-ok">
                    <IconShield className="h-3 w-3" />
                    citations verified
                  </span>
                ) : (
                  <span className="rounded-[2px] border border-err/40 bg-err-subtle px-1.5 py-0.5 font-medium text-err">
                    citation mismatch
                  </span>
                )}
              </div>

              <LatencyBar
                embedMs={trace.embed_ms}
                retrieveMs={trace.retrieve_ms}
                llmMs={trace.llm_ms}
                totalMs={trace.total_ms}
              />

              <dl className="grid grid-cols-3 gap-2 border-t border-hairline pt-3">
                <div>
                  <dt className="instrument-label">Prompt tok</dt>
                  <dd className="mt-0.5 font-mono text-[13px] font-medium tabular-nums text-ink">
                    {trace.prompt_tokens.toLocaleString("en-US")}
                  </dd>
                </div>
                <div>
                  <dt className="instrument-label">Output tok</dt>
                  <dd className="mt-0.5 font-mono text-[13px] font-medium tabular-nums text-ink">
                    {trace.completion_tokens.toLocaleString("en-US")}
                  </dd>
                </div>
                <div>
                  <dt className="instrument-label">Est. cost</dt>
                  <dd className="mt-0.5 font-mono text-[13px] font-medium tabular-nums text-ink">
                    {formatUsd(trace.estimated_cost_usd)}
                  </dd>
                </div>
              </dl>

              {trace.refusal_reason ? (
                <div className="rounded-[2px] border border-warn/40 bg-warn-subtle px-2.5 py-1.5 font-mono text-xs text-warn break-words">
                  reason: {trace.refusal_reason}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Retrieved Top-K evidence list */}
          <div className="space-y-2.5 p-4">
            <div className="flex items-baseline justify-between">
              <span className="instrument-label">Retrieved chunks ({chunks.length})</span>
              <span className="font-mono text-xs text-ink-secondary">
                vec · lex · rrf
              </span>
            </div>

            {chunks.length === 0 ? (
              <p className="text-[13px] text-ink-secondary">
                No chunks retrieved (request terminated prior to retrieval).
              </p>
            ) : (
              <ol className="space-y-2">
                {chunks.map((chunk, idx) => {
                  const isHighlighted =
                    activeCitation?.toLowerCase() === chunk.citation_key.toLowerCase();
                  return (
                    <li
                      key={`${chunk.chunk_id}-${idx}`}
                      onMouseEnter={() => onSelectCitation(chunk.citation_key)}
                      onClick={() => onSelectCitation(chunk.citation_key)}
                      className={[
                        "cursor-pointer rounded-[4px] border p-3 transition-colors duration-100",
                        isHighlighted
                          ? "border-signal bg-signal-subtle"
                          : "border-hairline bg-canvas hover:border-hairline-strong",
                      ].join(" ")}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                            #{idx + 1}
                          </span>
                          <span className="rounded-[2px] border border-signal/35 bg-surface px-1.5 py-0.5 font-mono text-xs font-medium text-signal">
                            [{chunk.citation_key}]
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-ink-secondary">
                          <span title="Cosine similarity">
                            v:{chunk.vector_score.toFixed(3)}
                            {chunk.vector_rank ? `(#${chunk.vector_rank})` : ""}
                          </span>
                          <span title="PostgreSQL ts_rank_cd">
                            l:{chunk.lexical_score.toFixed(3)}
                            {chunk.lexical_rank ? `(#${chunk.lexical_rank})` : ""}
                          </span>
                          <span className="font-semibold text-ink" title="Reciprocal Rank Fusion score">
                            r:{chunk.rrf_score.toFixed(4)}
                          </span>
                        </div>
                      </div>

                      <p className="mt-1.5 truncate text-[12px] font-medium text-ink">
                        {chunk.section || chunk.title}
                      </p>
                      <p className="mt-1 line-clamp-3 text-[12px] leading-relaxed text-ink-secondary break-words">
                        {chunk.snippet}
                      </p>
                      {chunk.exact_match_boost > 0 ? (
                        <p className="mt-1.5 font-mono text-xs text-signal">
                          exact-token boost +{chunk.exact_match_boost.toFixed(3)}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {/* Recent traces quick selector */}
          {recentTraces.length > 0 ? (
            <div className="space-y-2 p-4">
              <label htmlFor="trace-history-select" className="instrument-label block">
                Inspect previous trace
              </label>
              <select
                id="trace-history-select"
                value={trace?.request_id || ""}
                onChange={(e) => {
                  const found = recentTraces.find((t) => t.request_id === e.target.value);
                  if (found) onSelectTrace(found);
                }}
                className="w-full rounded-[4px] border border-hairline bg-canvas px-2.5 py-2 font-mono text-[12px] text-ink"
              >
                <option value="" disabled>
                  Select persisted trace...
                </option>
                {recentTraces.map((item) => (
                  <option key={item.request_id} value={item.request_id}>
                    {item.request_id} · {item.retrieval_mode} · {item.query_text.slice(0, 44)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      )}
    </aside>
  );
}
