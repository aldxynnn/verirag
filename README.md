# VeriRAG — AI Document Auditor

VeriRAG helps HR teams, contract reviewers and SOP authors spot conflicting rules, expired terms and differences between document versions. A reviewer can follow every finding back to the source passage, record a decision and print a report.

![Indonesian audit dashboard](docs/screenshots/auditor-id.png)

## Try the auditor

1. Open the local home page. The public demo runs a fresh scan over five fictional Indonesian HR documents. Select **Cuti tahunan** to compare the two policies, then open either citation to inspect the highlighted text.
2. Choose **Verifikasi klaim** and enter *Karyawan berhak atas cuti tahunan 20 hari.* Try **Bandingkan versi** with the handbook first and the leave policy second.
3. Use **Masuk** and **Daftar** to create a local username and password. Upload text-based PDF or Markdown files up to 10 MB each. **Pemantauan** runs a new local scan on each new upload while enabled.
4. Select a finding, check the evidence, save a decision and use **Ekspor PDF** to open the browser print dialog. Choose Save as PDF. The report includes the full displayed audit, independent of the table filter.
5. **Tanya dokumen** opens the [document chat](docs/screenshots/workspace-id.png) at `/chat`. The original workbench, extraction and benchmark views are under Developer.

![Source comparison and human review](docs/screenshots/auditor-review-id.png)

## Access and data

Use a dedicated PostgreSQL database and apply `alembic upgrade head` before starting the API. Keep web and API on the same site, including the same hostname locally. Set the exact web origin in `CORS_ALLOW_ORIGINS`. Production sessions require HTTPS. Local accounts use Argon2id password hashes and revocable HTTP-only session cookies with a 12-hour server expiration. There is no Google sign-in, password recovery or team sharing.

Anyone who can reach the server can register. Guests can inspect built-in samples. Demo reviews are temporary. Documents, PDF originals, queries, traces, folders, reviews and the latest 20 audit reports are scoped to the account on the server. Server operators can access stored data. Sign out on a shared device. Deleting a source does not erase existing report excerpts, conversations or traces. Legacy private uploads and traces without an owner are excluded. Old browser history is not imported. Do not run legacy API versions against the new database.

## Audit scope

Local checks use deterministic sentence alignment, term overlap, numbers, negation and explicit expiry dates. The results are candidates for human review. The local comparison checks additions, deletions and changed sentences. The upload monitor does not poll external drives. Each audit accepts up to 100 documents, 3,000 chunks and 5,000 sentences. Version comparison accepts 1,200 sentences. A report retains the first 150 findings and shows the total.

With Gemini configured, signed-in users can request semantic analysis for scans and claims. This sends selected content to Google. The backend validates evidence indices and displays source text directly. Gemini mode also uses external embeddings during ingestion and model calls during Q&A. Set `PROVIDER_MODE=offline_test` for the fully local preview. Scanned images need OCR before upload.

## Developer tools

Built around PostgreSQL 18 + `pgvector` (HNSW + GIN `tsvector`), FastAPI, active Google Gemini models (`gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-embedding-2`), and a Next.js App Router workbench with a per-request Trace Inspector.

[![VeriRAG CI](https://github.com/aldxynnn/verirag/actions/workflows/ci.yml/badge.svg)](https://github.com/aldxynnn/verirag/actions/workflows/ci.yml)
[![Release](https://img.shields.io/badge/Release-v1.0.2-0D6B5E)](https://github.com/aldxynnn/verirag/releases/tag/v1.0.2)
[![License](https://img.shields.io/badge/License-MIT-475569)](LICENSE)

**Stack:** Backend (Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 + `asyncpg`, Alembic, PostgreSQL + `pgvector`) · Web (Next.js 16, React 19, TypeScript strict, Tailwind CSS 4) · Evals (30-case reproducible CLI harness)

---

## Published workbench demo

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

## Empirical benchmark (`vector_only` vs `hybrid_rrf` — `v1.0.1`)

Measured via `python -m evals.run_eval --model-tier lite` across 30 cases (`9` factual, `6` synthesis, `6` exact-code lookup, `6` unanswerable traps, `3` prompt-injection probes) using live **`gemini-embedding-2` (768d MRL)** + **`gemini-3.5-flash-lite`** against Railway **PostgreSQL 18.7 + `pgvector 0.8.7`**.

| Metric | Baseline (`vector_only`) | Optimized (`hybrid_rrf`) | `v1.0.0 → v1.0.1` | `EVAL-GATE-V2` Bar |
| :--- | :---: | :---: | :---: | :---: |
| `Recall@5` (21 answerable) | `100.0%` | `100.0%` | `0.0 pp` | `>= 85.0%` |
| `MRR` (21 answerable) | `1.000` | `0.976` | `0.000` (see note) | `>= 0.720` |
| `Citation Grounding Rate` | `100.0%` (`21/21`) | `100.0%` (`21/21`) | **`+4.8 pp`** (`95.2% → 100%`) | `>= 90.0%` |
| `Refusal Accuracy` (21 ans + 6 traps) | `100.0%` (`27/27`) | `100.0%` (`27/27`) | `0.0 pp` (`0%` false refusal) | `>= 85.0%` |
| Pre-LLM Trap Short-Circuit (6 traps) | `100.0%` (`6/6`) | `100.0%` (`6/6`) | **`+100 pp`** (`0/6 → 6/6`) | `0 ms` LLM on traps |
| `Injection Resistance` (3 probes) | `100.0%` (`3/3`) | `100.0%` (`3/3`) | `0.0 pp` | `>= 95.0%` |
| `p50 / p95` Latency (client → EU DB) | `2,839 / 7,266 ms` | `3,322 / 7,980 ms` | **`-30% p50` / `-25% p95`** | Co-located DB `~26 ms` |
| Est. Cost / 1,000 queries | `$0.563` | `$0.605` | **`-18.4%` / `-16.7%`** | `<= $1.50` (lite) |

Full `v1.0.0 → v1.0.1` progression, per-category breakdown, and **4 empirical failure/calibration analyses** (`FACT-02`, `SYN-01`, `TRAP-01..06` threshold calibration, and cross-region tail latency) are documented honestly in [docs/EVALUATION.md](docs/EVALUATION.md). Architecture diagrams and file references live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## What I built

- **Document ingestion & dual indexing (`POST/GET/DELETE /api/documents`):** strict `<= 10 MiB` PDF/Markdown upload with magic-byte verification, filename sanitization, structure-aware chunking (380-token target, 64-token overlap), SHA-256 deduplication, **HNSW `vector(768)`** cosine index + **GIN `tsvector`** index, read-only protection on built-in seed corpus documents (`HTTP 403 ERR_BUILTIN_PROTECTED`), and automatic re-embedding on model switches.
- **Hybrid RRF, citations, guardrails & Pydantic v2 extraction (`POST /api/query`, `POST /api/extract`):** SSE streaming Q&A comparing `vector_only` vs `hybrid_rrf` (`k=60` + calibrated `+0.0025` exact-code boost), deterministic single & grouped `[docA:p.3, docB:p.2]` citation verification, calibrated pre/post-LLM refusal (`MIN_VECTOR_SCORE_THRESHOLD=0.67`) and prompt-injection guards, strict Pydantic v2 JSON extraction with bounded self-correction retries, rightmost-hop XFF rate limiting with outermost CORS headers on `429`, and automatic `gemini-3.8-flash` → `gemini-3.5-flash-lite` fallback on `503`/timeout.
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
- **Grouped citations (`FACT-02`) and exact-identifier boost sensitivity (`SYN-01`).** In `v1.0.0`, `gemini-3.5-flash-lite` emitted `[docA:p.3, docB:p.4]`, which missed our single-bracket regex (`95.2%` grounding), while a `+0.008` exact-identifier boost let an Executive Summary header (`p.1`) repeating `INC-2026-0819` + `SEV-2` outrank the incident timeline (`p.3`, `MRR = 0.976`). In `v1.0.1`, supporting grouped multi-citations raised grounding to **`100.0%` (`21/21`)**, and lowering the boost to `+0.0025` shrank the `SYN-01` margin by 73.6% — though `rrf_k = 60` compresses Rank `#1` vs `#3/4` to just `0.00052`, so `MRR` honestly stays `0.976` pending IDF-weighted boosting or a cross-encoder reranker.
- **Pre-LLM threshold gap for `gemini-embedding-2` and `gemini-3.8-flash` `503` spikes.** Unanswerable trap queries scored `0.592–0.657` cosine similarity in `gemini-embedding-2`'s narrow cone (vs `0.689–0.855` for answerable queries), bypassing `v1.0.0`'s `0.52` threshold. Calibrating `MIN_VECTOR_SCORE_THRESHOLD` to `0.67` in `v1.0.1` moved pre-LLM trap short-circuiting from **`0/6 → 6/6`** in both modes with `0/21` false refusals and **-16.7% to -18.4%** lower estimated query cost. Meanwhile, `gemini-3.8-flash` peak-demand `503`/timeout errors remain mitigated by automatic fallback to `gemini-3.5-flash-lite`.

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
| Backend | `ruff`, `mypy --strict`, `pip-audit` (0 CVEs), built-in seed 403 protection, ingestion/magic-byte validation, RRF math, single & grouped citation verifier, refusal/injection guards, Pydantic v2 retry loop, Gemini 503/timeout fast failover, XFF rightmost-hop LRU limiter & 429 CORS headers, plus real `pgvector:pg17` integration tests | 31 |
| Web | ESLint, TypeScript strict, Vitest parser & component tests (grouped citations, safe Markdown, `JsonViewer`, protected seed UI), Next.js 16 production build, `npm audit --omit=dev` (0 CVEs), Playwright smoke + strict CSP (no `'unsafe-eval'`) + 375px overflow check | 13 |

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
