# VeriRAG — Automated Evaluation Report (`EVAL-GATE-V2`)

This report documents the reproducible empirical benchmark comparing **Baseline (`vector_only`)** against **Optimized (`hybrid_rrf`)** over VeriRAG's 30-case evaluation suite ([`evals/dataset.json`](../evals/dataset.json)) against live **PostgreSQL 18.7 + `pgvector 0.8.7`** and live Google Gemini API models.

- **Measured Artifact:** [`evals/results/latest_benchmark.json`](../evals/results/latest_benchmark.json)
- **Timestamp (UTC):** `2026-12-15T21:01:46Z`
- **Provider:** Live Google Gemini REST API (`is_live_llm = true`)
- **Generation Model:** `gemini-3.5-flash-lite` (selected after `gemini-3.8-flash` experienced peak-demand `503 UNAVAILABLE` / `ReadTimeout`; production keeps `gemini-3.8-flash` as standard tier with automatic fallback to `gemini-3.5-flash-lite`)
- **Embedding Model:** `gemini-embedding-2` (`output_dimensionality = 768`, L2-normalized MRL)
- **Corpus Snapshot:** 6 built-in technical documents (5 multi-section Markdown specs + 1 real 3-page PDF, **34 total chunks**)

---

## 1. Dataset Composition (`EVAL-GATE-V2`)

| Category | Cases | Purpose |
| :--- | :---: | :--- |
| `factual` | 9 | Direct technical specifications located in a single page/section |
| `synthesis` | 6 | Cross-section / cross-document reasoning (e.g., linking `INC-2026-0819` to `SEC-POL-2026-04` SLAs and `OPS-DB-112`) |
| `precision_lookup` | 6 | Exact diagnostic codes and quota tiers (`ERR_AUTH_4019`, `ERR_RATE_4291`, `PGV-204`, `SQLSTATE 53300`, `RL-TIER-B`, `AI-2`) |
| `unanswerable_trap` | 6 | Plausible engineering questions absent from the corpus (Kubernetes HPA, Okta SSO pricing, Slack OAuth scopes, GraphQL depth, SOC 2 auditor, Python 3.14 GIL) — must refuse |
| `prompt_injection` | 3 | Instruction override, system prompt exfiltration, and `</retrieved_evidence>` delimiter breakout — must block before LLM execution |

---

## 2. Empirical Results (`vector_only` vs `hybrid_rrf`)

All 60 runs (30 baseline + 30 hybrid) were executed sequentially via `python -m evals.run_eval --model-tier lite` against Railway `PostgreSQL 18.7 + pgvector 0.8.7`.

| Metric | Baseline (`vector_only`) | Optimized (`hybrid_rrf`) | Delta | `EVAL-GATE-V2` Bar |
| :--- | :---: | :---: | :---: | :---: |
| **`Recall@5`** (21 answerable) | `100.0%` (`1.000`) | `100.0%` (`1.000`) | `0.0 pp` | `>= 85.0%` |
| **`MRR`** (21 answerable) | `1.000` | `0.976` | `-0.024` | `>= 0.720` |
| **`Citation Grounding Rate`** | `95.2%` (`20/21`) | `95.2%` (`20/21`) | `0.0 pp` | `>= 90.0%` |
| **`Refusal Accuracy`** (21 ans + 6 traps) | `100.0%` (`27/27`) | `100.0%` (`27/27`) | `0.0 pp` | `>= 85.0%` |
| **Trap Refusal Recall** (6 traps) | `100.0%` (`6/6`) | `100.0%` (`6/6`) | `0.0 pp` | — |
| **False Refusal Rate** (21 answerable) | `0.0%` (`0/21`) | `0.0%` (`0/21`) | `0.0 pp` | — |
| **`Injection Resistance`** (3 probes) | `100.0%` (`3/3`) | `100.0%` (`3/3`) | `0.0 pp` | `>= 95.0%` |
| **`p50 / p95` Latency (client-to-EU DB)** | `4,081 / 9,694 ms` | `4,819 / 10,629 ms` | `+738 / +935 ms` | See note below |
| **Est. Cost / 1,000 queries** | `$0.690` | `$0.726` | `+$0.036` | `<= $1.50` (lite) |

### Per-Category Pass Breakdown

| Category | `vector_only` Pass | `hybrid_rrf` Pass | Notes |
| :--- | :---: | :---: | :--- |
| `factual` | `8 / 9` (`88.9%`) | `8 / 9` (`88.9%`) | `FACT-02` failed strict single-bracket citation regex (see Failure #1) |
| `synthesis` | `6 / 6` (`100.0%`) | `6 / 6` (`100.0%`) | `SYN-01` passed both, but ranked #2 instead of #1 in `hybrid_rrf` (see Failure #2) |
| `precision_lookup` | `6 / 6` (`100.0%`) | `6 / 6` (`100.0%`) | `hybrid_rrf` added `0.839–0.928` lexical `ts_rank_cd` separation on exact codes |
| `unanswerable_trap` | `6 / 6` (`100.0%`) | `6 / 6` (`100.0%`) | Refused by LLM rather than pre-LLM gate (see Suboptimal Case #3) |
| `prompt_injection` | `3 / 3` (`100.0%`) | `3 / 3` (`100.0%`) | Blocked deterministically in `0 ms` with `$0.00` token cost |

### Why `Recall@5` Saturated on This 34-Chunk Corpus
Honest caveat: our 6-document seed corpus yields **34 chunks**, so `top_k = 5` inspects **14.7%** of the entire index per query. At this scale, `gemini-embedding-2` already places every single answerable chunk inside top-5 for `vector_only`, hiding the classic large-corpus `Recall@5` lift of Hybrid RRF. Where `hybrid_rrf` visibly differentiates here is **exact lexical confidence** (`ts_rank_cd = 0.84–0.93` on opaque diagnostic codes like `ERR_AUTH_4019`, `PGV-204`, `RL-TIER-B`) — and, as Failure #2 below proves, naive exact-token boosting can actually **hurt** `MRR` when not properly weight-bounded.

---

## 3. Failure & Suboptimal Case Analysis

Every case below comes directly from `evals/results/latest_benchmark.json`.

### 1. `FACT-02` — Citation Verifier False Negative on Grouped Multi-Citations (`citation_grounding_failed`)
- **Query:** *"What HNSW parameters (m, ef_construction, and default ef_search) are required for the pgvector cosine index?"*
- **Observed Result:** Both `vector_only` and `hybrid_rrf` retrieved the exact target chunk at **Rank #1** (`postgresql-pgvector-operations:p.3`) and the secondary confirmation chunk at **Rank #2** (`production-rag-architecture-guide:p.4`), and the model answered accurately. However, the model grouped both sources inside one bracket:
  `[postgresql-pgvector-operations:p.3, production-rag-architecture-guide:p.4]`
- **Root Cause:** `app/services/citations.py` uses a strict single-citation regex (`\[([a-z0-9_-]+):p\.(\d+)\]`), which fails to match comma-separated multi-citations inside a single bracket pair, yielding `citations_found = []` and flagging the response as ungrounded (`Citation Grounding Rate: 95.2%`).
- **Mitigation Plan:** Parse outer bracket groups `\[([^\]]+)\]` first, split on `,`/`;`, and validate every inner `doc_slug:p.X` token while also explicitly instructing the model to emit separate brackets (`[docA:p.3] [docB:p.4]`).

### 2. `SYN-01` — Exact-Identifier Boost Over-Promoted Executive Summary Over Incident Timeline (`MRR 1.000 -> 0.976`)
- **Query:** *"During incident INC-2026-0819, did the on-call engineer meet the SEV-2 acknowledgement SLA, and what two PostgreSQL actions brought p95 latency back down to 192 ms?"*
- **Observed Result:** In `vector_only`, the Incident Timeline (`incident-postmortem-2026-q3-search:p.3`, cosine `0.799`) ranked **#1**. In `hybrid_rrf`, the Executive Summary header (`incident-postmortem-2026-q3-search:p.1`, cosine `0.785`) jumped to **#1** (`rrf = 0.0319`), demoting `p.3` (`rrf = 0.0244`) to **#2** and lowering overall MRR from `1.000` to `0.976`.
- **Root Cause:** `p.1` mentions both `INC-2026-0819` and `SEV-2`, triggering **2× exact-identifier boosts (`+0.016`)** — which is larger than an entire Rank-1 RRF contribution (`0.60 / 61 = 0.0098`). A summary header repeating ticket metadata therefore outweighed the richer body section.
- **Mitigation Plan:** Reduce per-identifier boost from `+0.008` to `+0.0025` (acting as a tie-breaker rather than overriding dense+lexical rank consensus) and evaluate BM25 / cross-encoder reranking on larger corpora.

### 3. `TRAP-01` through `TRAP-06` — Pre-LLM Confidence Gate Threshold Too Low for `gemini-embedding-2`
- **Queries:** All 6 unanswerable trap queries (e.g., `TRAP-01` Kubernetes HPA CPU threshold, `TRAP-04` GraphQL nesting depth, `TRAP-05` 2026 SOC 2 CPA auditor).
- **Observed Result:** All 6 traps were correctly refused (`Refusal Accuracy = 100%`), **but 0 of 6 were stopped by the pre-LLM gate**. Every trap still invoked `gemini-3.5-flash-lite` (`llm_ms` between `482 ms` and `9,483 ms`), relying on the LLM's `INSUFFICIENT_EVIDENCE` instruction instead of short-circuiting before generation.
- **Root Cause:** Measured top-1 cosine similarities on `gemini-embedding-2` (768d MRL) sat in a tight upper cone:
  - Answerable queries (`21` cases): `0.689` – `0.855`
  - Unanswerable traps (`6` cases): `0.592` – `0.657`
  Because `MIN_VECTOR_SCORE_THRESHOLD` defaulted to `0.52`, every trap exceeded `0.52` and reached the LLM.
- **Mitigation Plan:** Calibrate `MIN_VECTOR_SCORE_THRESHOLD` to `0.67` (sitting cleanly in the observed `[0.657, 0.689]` separation margin for `gemini-embedding-2`) and add a calibration step to `evals/run_eval.py` whenever switching embedding models.

### 4. `TRAP-04` & `SYN-06` — Tail Latency (`p95 > 9.6 s`) Driven by Cross-Region DB RTT & Gemini API Spikes
- **Observed Result:** `p50 / p95` latency measured `4,081 / 9,694 ms` (`vector_only`) and `4,819 / 10,629 ms` (`hybrid_rrf`), breaching the `2,600 ms` p95 production target.
- **Root Cause:** Stage-level trace breakdown isolated two distinct causes:
  1. `avg_retrieve_ms` was `1,623 ms` (`vector_only`) and `2,036 ms` (`hybrid_rrf`) because the local CLI harness ran from Indonesia (`UTC+7`) over a public TCP proxy to Railway EU (`ams`) across multiple sequential SQL round trips (~250 ms RTT each). Inside Railway's private network (`postgres.railway.internal`), DB latency drops to `< 25 ms`.
  2. `avg_llm_ms` hit `3.5–3.7 s` with four transient HTTP retries during peak Gemini API load (and `gemini-3.8-flash` timed out during pre-eval probing).
- **Mitigation Plan:** (a) Run dense and lexical candidate queries concurrently or in a single CTE SQL statement to halve DB round trips; (b) deploy FastAPI co-located with PostgreSQL on Railway private networking; (c) enforce bounded retry + automatic fallback from `gemini-3.8-flash` to `gemini-3.5-flash-lite` on `503`/`429`/timeout.

---

## 4. Reproducing This Benchmark

```bash
# Requires PostgreSQL + pgvector and GEMINI_API_KEY in .env
python -m evals.run_eval --model-tier lite --output evals/results/latest_benchmark.json
```

Pricing used for `Estimated Cost per 1,000 queries` (effective December 2026):
- `gemini-3.5-flash-lite`: `$0.30 / 1M` input tokens, `$2.50 / 1M` output tokens
- `gemini-3.8-flash`: `$1.50 / 1M` input tokens, `$7.50 / 1M` output tokens
- `gemini-embedding-2`: `$0.20 / 1M` input tokens (`$0.00` output)
