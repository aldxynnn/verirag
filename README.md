# VeriRAG — Grounded Hybrid RAG & LLM Evaluation Workbench

**VeriRAG answers technical questions and extracts strict JSON over PDF and Markdown documentation with verifiable `[doc:p.X]` citations, honest abstention when evidence is missing, and reproducible `vector_only` vs `hybrid_rrf` benchmarks.**

Built around PostgreSQL 17 + `pgvector` (HNSW + GIN `tsvector`), FastAPI, active Google Gemini models (`gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-embedding-2`), and a Next.js App Router workbench with a live per-request Trace Inspector.

[![VeriRAG CI](https://github.com/aldxynnn/verirag/actions/workflows/ci.yml/badge.svg)](https://github.com/aldxynnn/verirag/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-MIT-475569)](LICENSE)

**Stack:** Backend (Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 + `asyncpg`, Alembic, PostgreSQL 17 + `pgvector`) · Web (Next.js 16, React 19, TypeScript strict, Tailwind CSS 4) · Evals (30-case CLI benchmark harness)

---

## Try it in 1 minute

| What | Link / Command | Notes |
| :--- | :--- | :--- |
| **Web workbench** | _Live deployment pending_ | Pre-seeded with 6 real engineering docs (5 Markdown + 3-page PDF) |
| **Backend health** | `/api/health` | Reports PostgreSQL latency, `pgvector` version, doc/chunk counts, active model |
| **Local stack** | `docker compose up --build` | Starts `pgvector/pgvector:pg17` (:5435), FastAPI (:8000), Next.js (:3000) |

**Suggested walkthrough:** open the Workbench → run an exact error-code query (`ERR_RATE_4291`) in `hybrid_rrf` vs `vector_only` and inspect chunk ranks in the Trace Inspector → try an unanswerable trap or prompt-injection probe → switch to Structured Extraction (`incident_report`) → open `/evals` to inspect the 30-case benchmark.

---

## What I built

### 1. Document ingestion & dual-index storage (`POST /api/documents`, `GET`, `DELETE`)
- Strict upload validation (`<= 10 MiB`): magic-byte checks (`%PDF-` for PDFs; UTF-8 without NUL or binary headers for Markdown), filename traversal/bidi sanitization, and SHA-256 `content_hash` deduplication.
- Structure-aware chunking per PDF page or Markdown heading section (380-token target, 512 cap, 64-token overlap) stored in PostgreSQL 17 with **HNSW `vector_cosine_ops`** (`vector(768)`, `m=16`, `ef_construction=64`) and **GIN `tsvector`** (`section` weight `'A'`, `content` weight `'B'`).
- Auto-seeds 6 substantive built-in engineering documents (`corpus/`) idempotently on startup, automatically re-embedding if the active embedding model changes.

### 2. Hybrid RRF retrieval, guardrails & structured extraction (`POST /api/query`, `POST /api/extract`)
- Compares **`vector_only`** baseline against **`hybrid_rrf`** (`k=60`, `w_vec=0.60`, `w_lex=0.40` + optional exact-identifier boost for opaque codes like `ERR_AUTH_4019`, `PGV-204`, `SQLSTATE 53300`).
- **Anti-hallucination & security:** deterministic prompt-injection screening prior to model execution, XML `<retrieved_evidence>` context fencing, pre/post-LLM refusal gate, and deterministic `[doc_slug:p.X]` citation verification.
- **Structured extraction:** strict Pydantic v2 JSON validation (`extra="forbid"`) with bounded self-correction retries (`MAX_EXTRACT_RETRIES=2`), returning `422` (`ERR_SCHEMA_4220`) instead of malformed JSON.
- **Provider abstraction:** active Gemini REST client (`gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-embedding-2` MRL 768d) via `x-goog-api-key` header auth, plus an explicitly tagged deterministic offline provider strictly for unit/CI tests.

### 3. Per-request trace inspector (`GET /api/traces`)
- Persists every query/extraction trace in PostgreSQL: `request_id`, retrieval mode, top-K chunk scores (`vector_score`, `lexical_score`, `rrf_score`, ranks), latency breakdown (`embed_ms`, `retrieve_ms`, `llm_ms`, `total_ms`), token usage, USD estimate, citation check status, and refusal/injection flags.

### 4. Automated evaluation suite (`evals/` + `/evals` + `docs/EVALUATION.md`)
- Reproducible CLI (`python -m evals.run_eval`) running 30 cases (`9` factual, `6` synthesis, `6` exact-code lookup, `6` unanswerable traps, `3` prompt-injection probes) comparing `vector_only` vs `hybrid_rrf`.
- Full evaluation report and concrete Failure Analysis live in [docs/EVALUATION.md](docs/EVALUATION.md). System diagrams and file references live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Problems I ran into

- **Orphan 3-token heading chunks in Markdown.** Early chunking flushed `# Document Title` and `## Section` headers as standalone 3-token chunks whenever the next paragraph exceeded the chunk token budget, polluting top-K slots with header-only snippets. Fixed in `app/services/ingestion.py` by suppressing heading-only flushes until body units accumulate (`>= 20` tokens) and covered by unit regression tests.
- **PostgreSQL `websearch_to_tsquery` AND-cliff on natural-language questions.** Passing full user questions to `websearch_to_tsquery` dropped valid chunks whenever a single phrasing word (like "causes" or "represent") did not appear verbatim in the runbook. Replaced with a sanitized OR-joined lexeme builder (`build_lexical_tsquery`) paired with `ts_rank_cd(..., 32)` and an exact-identifier boost so multi-term matches and diagnostic codes rank cleanly without syntax errors.
- **Mobile 375px header overflow & Next.js 16 dependency CVEs.** Playwright's 375px overflow check caught the top navigation bar overflowing horizontally by a few pixels, and `npm audit --omit=dev` flagged transitive PostCSS/Sharp CVEs in Next.js 15.5. Tightened responsive flex wrapping in `TopBar`, upgraded to Next.js 16.5.1 + `pypdf 6.21.4`, and verified 0 production vulnerabilities across both `pip-audit` and `npm audit --omit=dev`.

---

## Known limitations

- **Single-instance in-memory rate limiter.** `RateLimitMiddleware` uses a bounded LRU in-memory store (`max_buckets=10,000`); multi-replica deployments require moving rate-limit counters to Redis.
- **Text-layer PDFs only.** `pypdf` extracts embedded PDF text layers and rejects scanned image-only PDFs rather than invoking an OCR pipeline.
- **Heuristic pre-LLM confidence thresholds.** Threshold tuning between `vector_only` and `hybrid_rrf` balances trap refusal recall against false refusals on indirect phrasing; domain corpora with very different writing styles require recalibration via `evals/run_eval.py`.
- **Regex-based prompt-injection guard.** Deterministic pre-execution screening blocks direct override/exfiltration/fence-breakout patterns at zero token cost, but subtle indirect semantic injections still rely on XML context fencing and read-only least privilege.

---

## Tests & CI

GitHub Actions runs every push on both backend (against a live `pgvector/pgvector:pg17` service container) and web: [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

| Layer | What is verified | Tests |
| :--- | :--- | :---: |
| Backend | `ruff`, `mypy --strict`, `pip-audit`, chunking/magic-byte validation, RRF math, citation verifier, prompt-injection & refusal guards, Pydantic v2 retry loop, LRU rate limiter, plus real `pgvector:pg17` integration tests | 21 |
| Web | ESLint, TypeScript strict, Vitest component/parser tests, Next.js 16 production build, `npm audit --omit=dev`, Playwright smoke + strict CSP (zero `'unsafe-eval'`) + 375px overflow check | 8 |

---

## Run locally

**Requirements:** Docker, Python 3.12+, Node.js 22+.

```powershell
# Windows: starts pgvector:pg17 (:5435), runs Alembic migrations + FastAPI (:8000), and Next.js (:3000)
.\scripts\dev.ps1
```

```bash
# Linux / macOS
chmod +x scripts/dev.sh && ./scripts/dev.sh
```

Copy [`.env.example`](.env.example) to `.env` and set `GEMINI_API_KEY` for live Gemini 3.x & `gemini-embedding-2` inference. Leave `GEMINI_API_KEY` unset only for offline unit/CI tests (the UI explicitly marks offline test mode).

---

Built by [Aldiyanto](https://github.com/aldxynnn) · MIT License
