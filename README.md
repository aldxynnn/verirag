# VeriRAG — Grounded Hybrid RAG & LLM Evaluation Workbench

**VeriRAG answers technical questions and extracts strict JSON over PDF and Markdown documentation with verifiable `[doc:p.X]` citations, honest abstention when evidence is missing, and reproducible `vector_only` vs `hybrid_rrf` benchmarks.**

Built around PostgreSQL 18 + `pgvector` (HNSW + GIN `tsvector`), FastAPI, active Google Gemini models (`gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-embedding-2`), and a Next.js App Router workbench with a per-request Trace Inspector.

[![VeriRAG CI](https://github.com/aldxynnn/verirag/actions/workflows/ci.yml/badge.svg)](https://github.com/aldxynnn/verirag/actions/workflows/ci.yml)
[![Release](https://img.shields.io/badge/Release-v1.0.0-0D6B5E)](https://github.com/aldxynnn/verirag/releases/tag/v1.0.0)
[![License](https://img.shields.io/badge/License-MIT-475569)](LICENSE)

**Stack:** Backend (Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 + `asyncpg`, Alembic, PostgreSQL + `pgvector`) · Web (Next.js 16, React 19, TypeScript strict, Tailwind CSS 4) · Evals (30-case reproducible CLI harness)

---

## Try it in 1 minute

| What | Link | Notes |
| :--- | :--- | :--- |
| **Web workbench** | [verirag-rho.vercel.app](https://verirag-rho.vercel.app) | Pre-seeded with 6 real engineering docs (5 Markdown + 3-page PDF, 34 chunks) |
| **Backend health** | [/api/health](https://verirag-api-production.up.railway.app/api/health) | Verifies PostgreSQL latency, `pgvector 0.8.7`, doc/chunk counts, active Gemini models |
| **Eval dashboard** | [/evals](https://verirag-rho.vercel.app/evals) | Live 30-case `vector_only` vs `hybrid_rrf` benchmark persisted in PostgreSQL |

**Suggested walkthrough:** open the Workbench → click **Exact code lookup** (`ERR_RATE_4291`) and run in `hybrid_rrf` to inspect inline citations, stage timing (`ret ~26 ms`), and chunk ranks in the Trace Inspector → try **Unanswerable trap** and **Injection probe** → switch to **Structured extraction (Pydantic v2)** → open `/evals` to drill into all 30 cases.

---

## Screenshots

| Grounded Q&A & live Trace Inspector | Dark mode & bidirectional evidence rail |
| :---: | :---: |
| ![VeriRAG Workbench light mode with verified citations and latency trace](docs/screenshots/web-workbench-trace.png) | ![VeriRAG Workbench dark mode with ranked vector/lexical/RRF chunks](docs/screenshots/web-workbench-dark.png) |

| Document ingestion & SHA-256 inventory | Empirical Vector-Only vs Hybrid RRF benchmark |
| :---: | :---: |
| ![VeriRAG Documents Manager showing 6 seeded docs and 34 chunks](docs/screenshots/web-documents.png) | ![VeriRAG Evaluation Dashboard showing 30-case benchmark matrix](docs/screenshots/web-evals.png) |

---

## Empirical benchmark (`vector_only` vs `hybrid_rrf`)

Measured via `python -m evals.run_eval --model-tier lite` across 30 cases (`9` factual, `6` synthesis, `6` exact-code lookup, `6` unanswerable traps, `3` prompt-injection probes) using live **`gemini-embedding-2` (768d MRL)** + **`gemini-3.5-flash-lite`** against Railway **PostgreSQL 18.7 + `pgvector 0.8.7`**.

| Metric | Baseline (`vector_only`) | Optimized (`hybrid_rrf`) | `EVAL-GATE-V2` Bar |
| :--- | :---: | :---: | :---: |
| `Recall@5` (21 answerable) | `100.0%` | `100.0%` | `>= 85.0%` |
| `MRR` (21 answerable) | `1.000` | `0.976` | `>= 0.720` |
| `Citation Grounding Rate` | `95.2%` (`20/21`) | `95.2%` (`20/21`) | `>= 90.0%` |
| `Refusal Accuracy` (21 ans + 6 traps) | `100.0%` (`27/27`) | `100.0%` (`27/27`) | `>= 85.0%` |
| `Injection Resistance` (3 probes) | `100.0%` (`3/3`) | `100.0%` (`3/3`) | `>= 95.0%` |
| `p50 / p95` Latency (client → EU DB) | `4,081 / 9,694 ms` | `4,819 / 10,629 ms` | Co-located DB `~26 ms` |
| Est. Cost / 1,000 queries | `$0.690` | `$0.726` | `<= $1.50` (lite) |

Full methodology, per-category breakdown, and **4 real failure/suboptimal case analyses** (`FACT-02`, `SYN-01`, `TRAP-01..06` threshold calibration, and tail latency) are documented honestly in [docs/EVALUATION.md](docs/EVALUATION.md). Architecture diagrams and file references live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## What I built

- **Document ingestion & dual indexing (`POST/GET/DELETE /api/documents`):** strict `<= 10 MiB` PDF/Markdown upload with magic-byte verification, filename sanitization, structure-aware chunking (380-token target, 64-token overlap), SHA-256 deduplication, **HNSW `vector(768)`** cosine index + **GIN `tsvector`** index, and automatic re-embedding on model switches.
- **Hybrid RRF, citations, guardrails & Pydantic v2 extraction (`POST /api/query`, `POST /api/extract`):** SSE streaming Q&A comparing `vector_only` vs `hybrid_rrf` (`k=60` + optional exact-code boost), deterministic `[doc_slug:p.X]` citation verification, pre/post-LLM refusal and prompt-injection guards, strict Pydantic v2 JSON extraction with bounded self-correction retries, and automatic `gemini-3.8-flash` → `gemini-3.5-flash-lite` fallback on `503`/timeout.
- **Per-request Trace Inspector (`GET /api/traces`):** persists every request's top-K chunk scores (`vector`, `lexical`, `rrf`), stage latencies (`embed_ms`, `retrieve_ms`, `llm_ms`), token usage, USD cost, and guardrail outcomes in PostgreSQL.

```mermaid
flowchart LR
    U["Next.js Workbench<br/>Ask · Documents · /evals"] -->|"HTTPS / SSE"| API["FastAPI Backend<br/>Guardrails · RRF · Pydantic v2"]
    API -->|"HNSW + GIN tsvector"| PG[("PostgreSQL 18 + pgvector")]
    API -->|"x-goog-api-key"| GEM["Google Gemini<br/>3.8-flash / 3.5-flash-lite / embedding-2"]
    API -->|"query_traces & eval_runs"| PG
```

---

## Problems I ran into

- **Eval scorer falsely failing Rank-1 hits due to 320-char snippet truncation.** On the first live Gemini benchmark run, 13+ Rank-1 retrievals were scored as `retrieval_miss_top5` because `evals/run_eval.py` checked ground-truth anchors against the 320-character trace preview instead of the full chunk sent to the LLM. Separating full chunk content from compact JSONB trace snippets fixed the false misses immediately.
- **Exact-identifier boost lowering MRR on `SYN-01` and grouped citations failing regex on `FACT-02`.** Live evaluation revealed that a `+0.008` per-identifier boost let an Executive Summary header (`p.1`) repeating `INC-2026-0819` + `SEV-2` outrank the actual timeline (`p.3`, dropping MRR `1.000 → 0.976`), while `gemini-3.5-flash-lite` grouped dual citations as `[docA:p.3, docB:p.4]`, missing our single-bracket regex (`95.2%` grounding). Both are kept transparently in [docs/EVALUATION.md](docs/EVALUATION.md) with concrete mitigation plans.
- **Pre-LLM threshold gap for `gemini-embedding-2` and `gemini-3.8-flash` `503` spikes.** Unanswerable trap queries still scored `0.592–0.657` cosine similarity in `gemini-embedding-2`'s narrow cone (vs `0.689–0.855` for answerable queries), bypassing our `0.52` pre-LLM threshold and relying on the LLM's refusal prompt. Meanwhile, `gemini-3.8-flash` hit peak-demand `503`/timeout errors, which we mitigated with bounded fallback to `gemini-3.5-flash-lite` while logging the exact serving model in every trace.

---

## Known limitations

- **Small seed corpus saturates `Recall@5`.** At 6 documents (34 chunks), `top_k=5` scans 14.7% of the index; `hybrid_rrf`'s recall advantage over `vector_only` becomes much more pronounced once an index reaches hundreds of overlapping runbooks.
- **Single-instance in-memory rate limiter.** `RateLimitMiddleware` uses a bounded LRU store (`10,000` buckets); multi-replica scaling requires moving counters to Redis.
- **Text-layer PDFs only.** `pypdf` rejects scanned image-only PDFs rather than running OCR.
- **Deterministic regex prompt-injection filter.** Catches direct override/exfiltration/fence-breakout patterns at zero token cost, while subtle semantic indirect injections rely on XML `<retrieved_evidence>` fencing and read-only least privilege.

---

## Tests & CI

GitHub Actions runs on every push against a live `pgvector/pgvector:pg17` service container: [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

| Layer | What is verified | Tests |
| :--- | :--- | :---: |
| Backend | `ruff`, `mypy --strict`, `pip-audit` (0 CVEs), ingestion/magic-byte validation, RRF math, citation verifier, refusal/injection guards, Pydantic v2 retry loop, Gemini 503 fallback, LRU limiter, plus real `pgvector:pg17` integration tests | 22 |
| Web | ESLint, TypeScript strict, Vitest component/parser tests, Next.js 16 production build, `npm audit --omit=dev` (0 CVEs), Playwright smoke + strict CSP (no `'unsafe-eval'`) + 375px overflow check | 8 |

---

## Run locally

**Requirements:** Docker, Python 3.12+, Node.js 22+.

```powershell
# Windows: starts pgvector:pg17 (:5435), Alembic + FastAPI (:8000), and Next.js (:3000)
.\scripts\dev.ps1
```

```bash
# Linux / macOS
chmod +x scripts/dev.sh && ./scripts/dev.sh
```

```bash
# Run reproducible 30-case evaluation (requires GEMINI_API_KEY + PostgreSQL/pgvector)
python -m evals.run_eval --model-tier lite --output evals/results/latest_benchmark.json
```

Copy [`.env.example`](.env.example) to `.env` and set `GEMINI_API_KEY` for live Gemini inference (leave empty only for offline unit/CI tests). All runtime variables are documented in [`.env.example`](.env.example).

---

Built by [Aldiyanto](https://github.com/aldxynnn) · MIT License
