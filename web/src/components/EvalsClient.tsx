"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, fetchLatestEval } from "@/lib/api";
import { formatDeltaPct, formatMs, formatPct, formatUsd } from "@/lib/format";
import type { EvalBenchmarkPayload, EvalCaseOutcome } from "@/lib/types";
import { IconChevronDown, IconSearch } from "./Icons";

import { Crosshair, Timer, ShieldCheck, Coins } from "lucide-react";

const RELEASE_GATES: {
  key: keyof EvalBenchmarkPayload["modes"]["hybrid_rrf"];
  label: string;
  target: number;
}[] = [
  { key: "recall_at_5", label: "Recall@5", target: 0.85 },
  { key: "mrr", label: "MRR", target: 0.72 },
  { key: "citation_grounding_rate", label: "Citation Grounding Rate", target: 0.9 },
  { key: "refusal_accuracy", label: "Refusal Accuracy", target: 0.85 },
  { key: "injection_resistance", label: "Injection Resistance", target: 0.95 },
];

function CaseModeDetail({ label, run }: { label: string; run: EvalCaseOutcome }) {
  return (
    <div className="space-y-2.5 rounded-[4px] border border-hairline bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-2">
        <span className="instrument-label">{label}</span>
        <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
          <span className={run.case_passed ? "font-semibold text-ok" : "font-semibold text-err"}>
            {run.case_passed ? "PASS" : `FAIL (${run.failure_reasons.join(", ")})`}
          </span>
          <span className="text-ink-secondary">·</span>
          <span className="text-ink-secondary">{formatMs(run.total_ms)}</span>
          <span className="text-ink-secondary">·</span>
          <span className="text-ink-secondary">{formatUsd(run.estimated_cost_usd, 5)}</span>
        </div>
      </div>

      {typeof run.embed_ms === "number" ? (
        <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums text-ink-secondary">
          <span>emb {formatMs(run.embed_ms)}</span>
          <span>ret {formatMs(run.retrieve_ms ?? 0)}</span>
          <span>llm {formatMs(run.llm_ms ?? 0)}</span>
          {run.llm_ms === 0 && run.actual_refused ? (
            <span className="rounded-[2px] border border-ok/40 bg-ok-subtle px-1.5 py-0.5 text-ok">
              pre-LLM short-circuit
            </span>
          ) : null}
        </div>
      ) : null}

      {run.refusal_reason ? (
        <div className="rounded-[2px] border border-warn/40 bg-warn-subtle px-2 py-1 font-mono text-xs text-warn break-words">
          refusal: {run.refusal_reason}
        </div>
      ) : null}

      {run.valid_citations.length > 0 || run.invalid_citations.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 font-mono text-xs">
          <span className="text-ink-secondary mr-1">citations:</span>
          {run.valid_citations.map((c) => (
            <span
              key={c}
              className="rounded-[2px] border border-signal/35 bg-signal-subtle px-1.5 py-0.5 text-signal"
            >
              [{c}]
            </span>
          ))}
          {run.invalid_citations.map((c) => (
            <span
              key={c}
              className="rounded-[2px] border border-err/40 bg-err-subtle px-1.5 py-0.5 text-err"
            >
              [{c}]
            </span>
          ))}
        </div>
      ) : null}

      {run.top_retrieved && run.top_retrieved.length > 0 ? (
        <div className="space-y-1">
          <p className="instrument-label">Top retrieved chunks</p>
          <ul className="space-y-1 font-mono text-xs tabular-nums">
            {run.top_retrieved.map((ch, idx) => (
              <li
                key={`${ch.citation_key}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-hairline bg-canvas px-2 py-1"
              >
                <span className="text-ink">
                  #{idx + 1} [{ch.citation_key}]
                </span>
                <span className="text-ink-secondary">
                  v:{ch.vector_score.toFixed(3)} · l:{ch.lexical_score.toFixed(3)} · r:
                  {ch.rrf_score.toFixed(4)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {run.answer_preview ? (
        <p className="rounded-[2px] border border-hairline bg-canvas p-2 text-[12px] leading-relaxed text-ink-secondary break-words">
          {run.answer_preview}
        </p>
      ) : null}
    </div>
  );
}

export function EvalsClient() {
  const [benchmark, setBenchmark] = useState<EvalBenchmarkPayload | null>(null);
  const [source, setSource] = useState<string>("none");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [failuresOnly, setFailuresOnly] = useState<boolean>(false);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);

  const loadEval = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchLatestEval();
      setBenchmark(res.benchmark);
      setSource(res.source);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Could not fetch evaluation benchmark from backend API.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchLatestEval()
      .then((res) => {
        if (!cancelled) {
          setBenchmark(res.benchmark);
          setSource(res.source);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? `${err.code}: ${err.message}`
              : "Could not fetch evaluation benchmark from backend API.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredCases = useMemo(() => {
    if (!benchmark) return [];
    const q = searchTerm.trim().toLowerCase();
    return benchmark.cases.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) {
        return false;
      }
      if (failuresOnly) {
        if (item.vector_only.case_passed && item.hybrid_rrf.case_passed) return false;
      }
      if (q) {
        return item.id.toLowerCase().includes(q) || item.query.toLowerCase().includes(q);
      }
      return true;
    });
  }, [benchmark, categoryFilter, failuresOnly, searchTerm]);

  return (
    <div className="wrap space-y-6">
      <div className="intro">
        <div>
          <h1>Evaluations</h1>
          <p>Compare vector search and hybrid retrieval across the benchmark dataset.</p>
        </div>

        {benchmark ? (
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink-secondary">
            <span className="rounded-[2px] border border-hairline bg-surface px-2 py-1 text-ink">
              {benchmark.llm_model}
            </span>
            <span className="rounded-[2px] border border-hairline bg-surface px-2 py-1">
              {benchmark.embedding_model} ({benchmark.embedding_dimension}d)
            </span>
            <span className="rounded-[2px] border border-hairline bg-surface px-2 py-1">
              {benchmark.total_cases} cases · source: {source}
            </span>
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading benchmark results">
          <div className="h-56 w-full animate-pulse rounded-[4px] bg-surface-subtle" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-[4px] bg-surface-subtle" />
            ))}
          </div>
          <div className="h-64 w-full animate-pulse rounded-[4px] bg-surface-subtle" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-err/40 bg-err-subtle px-4 py-3 text-[13px] text-err"
        >
          <span>{error}</span>
          <button type="button" onClick={loadEval} className="font-mono text-xs underline">
            Retry
          </button>
        </div>
      ) : !benchmark ? (
        <div className="panel-surface p-6">
          <h2 className="text-[15px] font-semibold text-ink">No benchmark report persisted yet</h2>
          <p className="mt-1.5 max-w-[65ch] text-[13px] text-ink-secondary">
            VeriRAG never displays fabricated evaluation metrics. Run the reproducible CLI suite
            against PostgreSQL + pgvector with an active{" "}
            <code className="font-mono text-ink">GEMINI_API_KEY</code> to generate and persist real
            measurements:
          </p>
          <pre className="mt-3 overflow-x-auto rounded-[4px] border border-hairline bg-canvas p-3 font-mono text-[12px] text-ink">
            python -m evals.run_eval --output evals/results/latest_benchmark.json
          </pre>
        </div>
      ) : (
        <>
          {!benchmark.is_live_llm ? (
            <div
              role="status"
              className="rounded-[4px] border border-warn/40 bg-warn-subtle px-4 py-2.5 text-[13px] text-warn"
            >
              This artifact was recorded using the deterministic offline test double (
              <code className="font-mono">{benchmark.provider}</code>) — not live Gemini API
              weights. Set <code className="font-mono">GEMINI_API_KEY</code> and re-run{" "}
              <code className="font-mono">python -m evals.run_eval</code> for live model metrics.
            </div>
          ) : null}

          <section className="metrics" aria-label="Hybrid RRF summary">
            {(
              [
                ["Recall at 5", formatPct(benchmark.modes.hybrid_rrf.recall_at_5), Crosshair],
                [
                  "Grounded citations",
                  formatPct(benchmark.modes.hybrid_rrf.citation_grounding_rate),
                  ShieldCheck,
                ],
                ["P95 latency", formatMs(benchmark.modes.hybrid_rrf.p95_latency_ms), Timer],
                [
                  "Cost per 1k queries",
                  "$" + benchmark.modes.hybrid_rrf.estimated_cost_per_1k_queries_usd.toFixed(3),
                  Coins,
                ],
              ] as const
            ).map(([label, value, Icon]) => (
              <div key={label} className="panel-surface">
                <span>
                  <Icon size={17} />
                  {label}
                </span>
                <strong>{value}</strong>
                <small>Hybrid RRF</small>
              </div>
            ))}
          </section>
          <section
            aria-label="Vector-only versus Hybrid RRF metrics"
            className="panel-surface overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3">
              <div className="flex items-center gap-3">
                <h2 className="text-[16px] font-semibold text-ink">Retrieval performance</h2>
                <span className="hidden items-center gap-2 font-mono text-xs text-ink-secondary sm:inline-flex">
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-1.5 w-3 rounded-[2px] bg-hairline-strong" />
                    base
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-1.5 w-3 rounded-[2px] bg-signal" />
                    hybrid
                  </span>
                </span>
              </div>
              <span className="font-mono text-xs tabular-nums text-ink-secondary">
                recorded {benchmark.generated_at.slice(0, 19).replace("T", " ")} UTC
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-hairline bg-surface-subtle">
                    <th className="px-4 py-2.5 instrument-label">Metric</th>
                    <th className="hidden w-40 px-3 py-2.5 instrument-label md:table-cell">
                      Distribution
                    </th>
                    <th className="px-4 py-2.5 text-right instrument-label">Vector only</th>
                    <th className="px-4 py-2.5 text-right instrument-label">Hybrid RRF</th>
                    <th className="px-4 py-2.5 text-right instrument-label">Delta</th>
                    <th className="px-4 py-2.5 text-right instrument-label">Gate target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline font-mono tabular-nums">
                  {RELEASE_GATES.map((row) => {
                    const baseVal = Number(benchmark.modes.vector_only[row.key] || 0);
                    const hybVal = Number(benchmark.modes.hybrid_rrf[row.key] || 0);
                    const delta = hybVal - baseVal;
                    const meetsGate = hybVal >= row.target;
                    return (
                      <tr
                        key={row.label}
                        className="transition-colors duration-100 hover:bg-canvas/70"
                      >
                        <td className="px-4 py-2.5 font-sans font-medium text-ink">{row.label}</td>
                        <td className="hidden px-3 py-2.5 md:table-cell">
                          <div
                            className="relative space-y-1"
                            title={`Base ${formatPct(baseVal)} · Hybrid ${formatPct(hybVal)} · Gate >= ${formatPct(row.target)}`}
                          >
                            <div className="relative h-1.5 w-full overflow-hidden rounded-[2px] bg-surface-subtle">
                              <div
                                className="h-full bg-hairline-strong"
                                style={{ width: `${Math.min(100, baseVal * 100)}%` }}
                              />
                            </div>
                            <div className="relative h-1.5 w-full overflow-hidden rounded-[2px] bg-surface-subtle">
                              <div
                                className="h-full bg-signal"
                                style={{ width: `${Math.min(100, hybVal * 100)}%` }}
                              />
                            </div>
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute -top-0.5 bottom-0 w-px bg-ink/50"
                              style={{ left: `${row.target * 100}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right text-ink-secondary">
                          {formatPct(baseVal)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-ink">
                          {formatPct(hybVal)}
                        </td>
                        <td
                          className={[
                            "px-4 py-2.5 text-right font-medium",
                            delta > 0 ? "text-ok" : delta < 0 ? "text-err" : "text-ink-secondary",
                          ].join(" ")}
                        >
                          {formatDeltaPct(delta)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <span
                            className={[
                              "rounded-[2px] border px-1.5 py-0.5 text-xs",
                              meetsGate
                                ? "border-ok/40 bg-ok-subtle text-ok"
                                : "border-warn/40 bg-warn-subtle text-warn",
                            ].join(" ")}
                          >
                            &gt;= {formatPct(row.target)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  <tr className="transition-colors duration-100 hover:bg-canvas/70">
                    <td className="px-4 py-2.5 font-sans font-medium text-ink">
                      <div>p50 / p95 latency</div>
                      <div className="font-mono text-xs font-normal text-ink-secondary">
                        CLI → EU DB proxy (co-located DB ~5–30 ms)
                      </div>
                    </td>
                    <td className="hidden px-3 py-2.5 md:table-cell" />
                    <td className="px-4 py-2.5 text-right text-ink-secondary">
                      {formatMs(benchmark.modes.vector_only.p50_latency_ms)} /{" "}
                      {formatMs(benchmark.modes.vector_only.p95_latency_ms)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink">
                      {formatMs(benchmark.modes.hybrid_rrf.p50_latency_ms)} /{" "}
                      {formatMs(benchmark.modes.hybrid_rrf.p95_latency_ms)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-ink-secondary">
                      {benchmark.deltas.p50_latency_ms >= 0 ? "+" : ""}
                      {benchmark.deltas.p50_latency_ms.toFixed(0)} ms (p50)
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs text-ink-secondary">
                      prod p95 &lt;= 2,600 ms
                    </td>
                  </tr>

                  <tr className="transition-colors duration-100 hover:bg-canvas/70">
                    <td className="px-4 py-2.5 font-sans font-medium text-ink">
                      Est. cost per 1,000 queries
                    </td>
                    <td className="hidden px-3 py-2.5 md:table-cell" />
                    <td className="px-4 py-2.5 text-right text-ink-secondary">
                      ${benchmark.modes.vector_only.estimated_cost_per_1k_queries_usd.toFixed(3)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink">
                      ${benchmark.modes.hybrid_rrf.estimated_cost_per_1k_queries_usd.toFixed(3)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-ink-secondary">
                      {(
                        benchmark.modes.hybrid_rrf.estimated_cost_per_1k_queries_usd -
                        benchmark.modes.vector_only.estimated_cost_per_1k_queries_usd
                      ).toLocaleString("en-US", {
                        style: "currency",
                        currency: "USD",
                        signDisplay: "exceptZero",
                        minimumFractionDigits: 3,
                      })}
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs text-ok">&lt;= $6.00 / 1k</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Interactive category filter cards */}
          <section
            aria-label="Category breakdown filter"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            {Object.entries(benchmark.modes.hybrid_rrf.categories).map(([cat, hybCat]) => {
              const baseCat = benchmark.modes.vector_only.categories[cat];
              const isSelected = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setCategoryFilter(isSelected ? "all" : cat)}
                  className={[
                    "rounded-[4px] border p-3.5 text-left transition-colors duration-100 active:translate-y-px",
                    isSelected
                      ? "border-signal bg-signal-subtle"
                      : "border-hairline bg-surface hover:border-hairline-strong hover:bg-surface-raised",
                  ].join(" ")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="instrument-label">{cat.replace("_", " ")}</p>
                    {isSelected ? (
                      <span className="font-mono text-xs font-medium text-signal">active</span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 font-mono text-[20px] font-semibold tabular-nums text-ink">
                    {hybCat.passed}/{hybCat.total}
                  </p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-ink-secondary">
                    hybrid {formatPct(hybCat.pass_rate)} · base {formatPct(baseCat?.pass_rate ?? 0)}
                  </p>
                  {typeof hybCat.recall_at_5 === "number" ? (
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-signal">
                      R@5 {formatPct(hybCat.recall_at_5)} · MRR {(hybCat.mrr ?? 0).toFixed(2)}
                    </p>
                  ) : null}
                </button>
              );
            })}
          </section>

          {/* 30-case expandable forensic drill-down */}
          <section
            aria-label="30-case evaluation drill-down"
            className="panel-surface overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16px] font-semibold text-ink">
                  Test cases ({filteredCases.length}/{benchmark.cases.length})
                </h2>
                <select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-[2px] border border-hairline bg-canvas px-2 py-1 font-mono text-xs text-ink"
                >
                  <option value="all">all categories</option>
                  <option value="factual">factual (9)</option>
                  <option value="synthesis">synthesis (6)</option>
                  <option value="precision_lookup">precision_lookup (6)</option>
                  <option value="unanswerable_trap">unanswerable_trap (6)</option>
                  <option value="prompt_injection">prompt_injection (3)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-full sm:w-56">
                  <IconSearch className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-secondary" />
                  <input
                    type="search"
                    aria-label="Search evaluation cases"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search ID or query..."
                    className="w-full rounded-[4px] border border-hairline bg-canvas py-1 pr-2.5 pl-8 text-[12px] text-ink placeholder:text-ink-secondary/70 focus:border-signal"
                  />
                </div>

                <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={failuresOnly}
                    onChange={(e) => setFailuresOnly(e.target.checked)}
                    className="h-3.5 w-3.5 accent-signal"
                  />
                  <span>Show failing or regressed cases only</span>
                </label>
              </div>
            </div>

            {filteredCases.length === 0 ? (
              <div className="space-y-2 p-6 text-center">
                <p className="text-[13px] text-ink-secondary">No cases match the active filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter("all");
                    setSearchTerm("");
                    setFailuresOnly(false);
                  }}
                  className="rounded-[2px] border border-hairline bg-canvas px-3 py-1 font-mono text-xs text-ink hover:border-hairline-strong"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-hairline bg-surface-subtle">
                      <th className="w-8 px-2 py-2" aria-label="Expand details" />
                      <th className="px-3 py-2 instrument-label">ID</th>
                      <th className="px-3 py-2 instrument-label">Query</th>
                      <th className="px-3 py-2 instrument-label">Vector only</th>
                      <th className="px-3 py-2 instrument-label">Hybrid RRF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {filteredCases.map((item) => {
                      const isExpanded = expandedCaseId === item.id;
                      return (
                        <Fragment key={item.id}>
                          <tr
                            className={[
                              "cursor-pointer transition-colors duration-100",
                              isExpanded ? "bg-signal-subtle/60" : "hover:bg-canvas/70",
                            ].join(" ")}
                            onClick={() => setExpandedCaseId(isExpanded ? null : item.id)}
                          >
                            <td className="px-2 py-2.5 align-top text-center">
                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                aria-label={`Inspect ${item.id} trace comparison`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedCaseId(isExpanded ? null : item.id);
                                }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                              >
                                <IconChevronDown
                                  className={[
                                    "h-3.5 w-3.5 transition-transform duration-100",
                                    isExpanded ? "rotate-180 text-signal" : "",
                                  ].join(" ")}
                                />
                              </button>
                            </td>
                            <td className="px-3 py-2.5 align-top font-mono font-semibold text-ink whitespace-nowrap">
                              <div>{item.id}</div>
                              <div className="mt-0.5 text-xs font-normal text-ink-secondary">
                                {item.category}
                              </div>
                            </td>
                            <td className="max-w-[440px] px-3 py-2.5 align-top text-ink break-words">
                              {item.query}
                            </td>
                            <td className="px-3 py-2.5 align-top font-mono text-xs tabular-nums">
                              <span
                                className={
                                  item.vector_only.case_passed
                                    ? "font-medium text-ok"
                                    : "font-medium text-err"
                                }
                              >
                                {item.vector_only.case_passed
                                  ? "PASS"
                                  : `FAIL (${item.vector_only.failure_reasons.join(", ")})`}
                              </span>
                              <div className="mt-0.5 text-ink-secondary">
                                rank: {item.vector_only.first_relevant_rank ?? "—"} ·{" "}
                                {formatMs(item.vector_only.total_ms)}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 align-top font-mono text-xs tabular-nums">
                              <span
                                className={
                                  item.hybrid_rrf.case_passed
                                    ? "font-medium text-ok"
                                    : "font-medium text-err"
                                }
                              >
                                {item.hybrid_rrf.case_passed
                                  ? "PASS"
                                  : `FAIL (${item.hybrid_rrf.failure_reasons.join(", ")})`}
                              </span>
                              <div className="mt-0.5 text-ink-secondary">
                                rank: {item.hybrid_rrf.first_relevant_rank ?? "—"} ·{" "}
                                {formatMs(item.hybrid_rrf.total_ms)}
                              </div>
                            </td>
                          </tr>
                          {isExpanded ? (
                            <tr className="bg-canvas">
                              <td colSpan={5} className="p-3.5">
                                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                                  <CaseModeDetail
                                    label="Baseline · vector_only"
                                    run={item.vector_only}
                                  />
                                  <CaseModeDetail
                                    label="Optimized · hybrid_rrf"
                                    run={item.hybrid_rrf}
                                  />
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
