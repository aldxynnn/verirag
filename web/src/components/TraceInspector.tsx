"use client";

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "@/lib/format";
import type { ChunkEvidence, TraceRecord } from "@/lib/types";
import { IconChevronDown, IconShield } from "./Icons";
import { Activity, ScanLine, Database, Sparkles, ShieldCheck } from "lucide-react";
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
  const [expandedChunkId, setExpandedChunkId] = useState<string | null>(null);
  const chunkRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  useEffect(() => {
    if (!activeCitation) return;
    const node = chunkRefs.current.get(activeCitation.toLowerCase());
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeCitation]);

  return (
    <aside
      aria-label="Trace and Evidence Inspector"
      className="panel-surface flex flex-col lg:sticky lg:top-[84px] lg:max-h-[calc(100dvh-102px)] lg:overflow-y-auto"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-hairline bg-surface px-4 py-3">
        <div className="flex items-center gap-2">
          <Activity className="size-5 text-signal" />
          <h2 className="text-[14px] font-semibold tracking-tight text-ink">Trace inspector</h2>
        </div>
        {trace ? (
          <span className="rounded-[2px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
            {trace.request_id}
          </span>
        ) : isStreaming ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-signal">
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-signal" />
            live
          </span>
        ) : (
          <span className="idle">
            <i />
            Idle
          </span>
        )}
      </div>
      {!trace && chunks.length === 0 ? (
        <div className="empty">
          <div className="illustration">
            <svg viewBox="0 0 360 180" aria-hidden="true">
              <defs>
                <linearGradient id="violet" x2=".9" y2="1">
                  <stop stopColor="#cbbfff" />
                  <stop offset=".46" stopColor="#987cff" />
                  <stop offset="1" stopColor="#6242ec" />
                </linearGradient>
                <linearGradient id="edge">
                  <stop stopColor="#8463ee" />
                  <stop offset=".48" stopColor="#a48aff" />
                  <stop offset=".52" stopColor="#6243dc" />
                  <stop offset="1" stopColor="#5234ca" />
                </linearGradient>
                <linearGradient id="glass" x2=".4" y2="1">
                  <stop stopColor="#ab9aff" />
                  <stop offset="1" stopColor="#f3efff" />
                </linearGradient>
                <path
                  id="plate"
                  d="M116 54 Q108 50 116 46 L171 18 Q180 14 189 18 L244 46 Q252 50 244 54 L189 83 Q180 87 171 83Z"
                />
                <path
                  id="rim"
                  d="M112 50V57Q112 59 116 61L171 90Q180 94 189 90L244 61Q248 59 248 57V50Z"
                />
              </defs>
              {[0, 1].map((side) => (
                <g
                  key={side}
                  transform={side ? "translate(360 0) scale(-1 1)" : undefined}
                  stroke="#ab98f7"
                  fill="none"
                >
                  <path
                    d="M129 64 87 43H49M111 84H67L41 98H12M133 107 78 136H52"
                    strokeDasharray="3 4"
                  />
                  <circle cx="49" cy="43" r="3" fill="#e6deff" />
                  <circle cx="67" cy="84" r="3" fill="#b19bff" />
                  <circle cx="52" cy="136" r="3" fill="#ded6ff" />
                </g>
              ))}
              {[64, 32, 0].map((y) => (
                <g key={y} transform={`translate(0 ${y})`} opacity={y === 64 ? 0.54 : y ? 0.78 : 1}>
                  <use href="#rim" fill="url(#edge)" />
                  <use
                    href="#plate"
                    fill={y ? "url(#glass)" : "url(#violet)"}
                    stroke={y ? "#997bff" : "#e7ddff"}
                  />
                  <use
                    href="#plate"
                    transform="translate(18 5) scale(.9)"
                    fill="none"
                    stroke="white"
                    opacity=".32"
                  />
                </g>
              ))}
              <g transform="translate(180 50) scale(1 .55) rotate(-30)" fill="white">
                <path d="M-22-18h12L0 4l10-22h12L5 18H-5Z" />
              </g>
            </svg>
          </div>
          <h3>{isStreaming ? "Searching documents…" : "No active request trace"}</h3>
          <p>Run a query to explore retrieved sources, citation checks, and timing.</p>
          <div className="stages">
            {(
              [
                ["Embedding", ScanLine],
                ["Retrieval", Database],
                ["Generation", Sparkles],
                ["Citation check", ShieldCheck],
              ] as const
            ).map(([name, Icon]) => (
              <div key={name}>
                <Icon size={16} />
                {name}
                <span>—</span>
              </div>
            ))}
          </div>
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
              <span className="font-mono text-xs text-ink-secondary">vec · lex · rrf</span>
            </div>

            {chunks.length === 0 ? (
              <p className="text-[13px] text-ink-secondary">
                No chunks retrieved (request terminated prior to retrieval).
              </p>
            ) : (
              <ol className="space-y-2">
                {chunks.map((chunk, idx) => {
                  const lowerKey = chunk.citation_key.toLowerCase();
                  const isHighlighted = activeCitation?.toLowerCase() === lowerKey;
                  const isExpanded = expandedChunkId === chunk.chunk_id;
                  const vecPct = Math.max(0, Math.min(100, chunk.vector_score * 100));
                  const lexPct = Math.max(0, Math.min(100, chunk.lexical_score * 100));
                  const canExpand = chunk.snippet.length > 160;

                  return (
                    <li
                      key={`${chunk.chunk_id}-${idx}`}
                      ref={(el) => {
                        if (el) {
                          chunkRefs.current.set(lowerKey, el);
                        } else {
                          chunkRefs.current.delete(lowerKey);
                        }
                      }}
                      onMouseEnter={() => onSelectCitation(chunk.citation_key)}
                      onClick={() => onSelectCitation(chunk.citation_key)}
                      className={[
                        "cursor-pointer rounded-[4px] border p-3 transition-colors duration-100",
                        isHighlighted
                          ? "border-signal border-l-[3px] bg-signal-subtle"
                          : "border-hairline bg-canvas hover:border-hairline-strong hover:bg-surface-raised",
                      ].join(" ")}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                            #{idx + 1}
                          </span>
                          <span
                            className={[
                              "rounded-[2px] border px-1.5 py-0.5 font-mono text-xs font-medium",
                              isHighlighted
                                ? "border-signal bg-signal text-signal-fg"
                                : "border-signal/35 bg-surface text-signal",
                            ].join(" ")}
                          >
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
                          <span
                            className="font-semibold text-ink"
                            title="Reciprocal Rank Fusion score"
                          >
                            r:{chunk.rrf_score.toFixed(4)}
                          </span>
                        </div>
                      </div>

                      {/* Micro-score telemetry bars */}
                      <div className="mt-2 grid grid-cols-2 gap-2" aria-hidden="true">
                        <div className="h-1 overflow-hidden rounded-[2px] bg-surface-subtle">
                          <div
                            className="h-full transition-[width] duration-150"
                            style={{
                              width: `${vecPct}%`,
                              backgroundColor: "var(--bar-embed)",
                            }}
                          />
                        </div>
                        <div className="h-1 overflow-hidden rounded-[2px] bg-surface-subtle">
                          <div
                            className="h-full transition-[width] duration-150"
                            style={{
                              width: `${lexPct}%`,
                              backgroundColor: "var(--bar-retrieve)",
                            }}
                          />
                        </div>
                      </div>

                      <p className="mt-2 truncate text-[12px] font-medium text-ink">
                        {chunk.section || chunk.title}
                      </p>
                      <p
                        className={[
                          "mt-1 text-[12px] leading-relaxed text-ink-secondary break-words",
                          isExpanded ? "" : "line-clamp-3",
                        ].join(" ")}
                      >
                        {chunk.snippet}
                      </p>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        {chunk.exact_match_boost > 0 ? (
                          <span className="font-mono text-xs font-medium text-signal">
                            exact-token boost +{chunk.exact_match_boost.toFixed(4)}
                          </span>
                        ) : (
                          <span />
                        )}
                        {canExpand ? (
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setExpandedChunkId(isExpanded ? null : chunk.chunk_id);
                            }}
                            className="inline-flex items-center gap-0.5 font-mono text-xs text-ink-secondary hover:text-ink"
                          >
                            <span>{isExpanded ? "Collapse" : "Expand"}</span>
                            <IconChevronDown
                              className={[
                                "h-3 w-3 transition-transform duration-100",
                                isExpanded ? "rotate-180" : "",
                              ].join(" ")}
                            />
                          </button>
                        ) : null}
                      </div>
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
                disabled={isStreaming}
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
