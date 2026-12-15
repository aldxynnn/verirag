# VeriRAG — System Architecture (`v1.0.1`)

VeriRAG is a grounded Hybrid RAG, structured JSON extraction, and automated LLM evaluation workbench built around **FastAPI (Python 3.12)**, **PostgreSQL 17 + `pgvector`**, **Google Gemini active models (`gemini-3.8-flash` / `gemini-3.5-flash-lite` / `gemini-embedding-2`)**, and a **Next.js App Router** precision workbench.

## 1. High-Level Topology

```mermaid
flowchart TB
    subgraph Web["Next.js Web Workbench (strict CSP, TypeScript)"]
        Ask["Workbench (/) — SSE Grounded Q&A + Pydantic v2 Extraction"]
        TraceUI["Live Trace & Evidence Inspector Rail"]
        DocsUI["Documents Manager (/documents) — PDF/MD <= 10 MB"]
        EvalUI["Eval Dashboard (/evals) — Vector-Only vs Hybrid RRF"]
    end

    subgraph API["FastAPI Backend (Python 3.12, asyncpg, non-root Docker)"]
        Sec["CORS Allowlist · Bounded LRU Rate Limiter (RL-TIER-A/B/C) · OPENAPI_ENABLED=false"]
        Ingest["Ingestion Service (Magic-Byte Validator · Page/Section Chunker · SHA-256 Dedup)"]
        Guard["Guardrails (Prompt-Injection Detector · XML Context Fence · Refusal Gate)"]
        Ret["Retrieval Engine (vector_only vs hybrid_rrf k=60 + Exact-Token Boost)"]
        Cite["Deterministic Citation Verifier ([doc_slug:p.X])"]
        Ext["Structured Extractor (Pydantic v2 strict + Bounded Retry Loop)"]
    end

    subgraph Providers["LLM & Embedding Provider Abstraction"]
        Gem["GeminiProvider (async httpx, header auth, gemini-3.8-flash / 3.5-flash-lite / gemini-embedding-2)"]
        Off["DeterministicOfflineProvider (Unit tests & CI only — explicitly tagged)"]
    end

    subgraph Data["PostgreSQL 17 + pgvector (Alembic 0001)"]
        Docs[("documents (SHA-256 content_hash, embedding_model)")]
        Chunks[("document_chunks (HNSW vector(768) + GIN tsvector)")]
        Traces[("query_traces (top-K scores, latencies, tokens, USD cost, refusal flags)")]
        Evals[("eval_runs (EVAL-GATE-V2 benchmark snapshots)")]
    end

    Ask -->|"POST /api/query (SSE) & /api/extract"| Sec
    TraceUI -->|"GET /api/traces"| Sec
    DocsUI -->|"POST/GET/DELETE /api/documents"| Sec
    EvalUI -->|"GET /api/evals/latest"| Sec

    Sec --> Ingest --> Gem
    Ingest -->|"Batched INSERT + ANALYZE"| Docs
    Ingest --> Chunks

    Sec --> Guard --> Gem
    Guard --> Ret --> Chunks
    Ret --> Gem
    Gem --> Cite --> Traces
    Sec --> Ext --> Gem
    Ext --> Traces
    Evals -.-> EvalUI
    Off -.->|"CI / offline tests only"| Ret
```

## 2. Document Ingestion & Structure-Aware Chunking

1. **Defense-in-Depth Upload Validation (`app/services/ingestion.py`):**
   - Rejects files over `10 MiB` (`max_upload_bytes + 1` bounded read before full buffering).
   - Verifies magic bytes rather than trusting MIME headers or filenames: `.pdf` must begin with `%PDF-`; `.md`/`.markdown` must decode cleanly as UTF-8 with zero NUL bytes and no binary signatures (`MZ`, `\x7fELF`, `PK\x03\x04`, PNG/JPEG/GIF).
   - Sanitizes filenames by removing path traversal (`..`, `/`, `\`), control characters, and Unicode bidi overrides.
2. **Page/Section Parsing & Sliding Overlap:**
   - PDFs are parsed per physical page (`pypdf`, `page = 1..N`); Markdown files are partitioned on `#`/`##` headings without emitting heading-only orphan chunks.
   - Chunks target **380 tokens** (hard cap **512 tokens**) with **64-token sliding overlap** within each section, preserving paragraph and sentence boundaries.
3. **Idempotency & Embedding Space Consistency:**
   - Every document computes a canonical SHA-256 `content_hash` (normalizing Markdown `\r\n` to `\n`). Re-uploading an identical file returns `deduplicated: true` without creating duplicate chunks.
   - Each document stores `embedding_model` alongside its chunks. If the deployment switches embedding models (for example from offline test mode to `gemini-embedding-2`), builtin corpus chunks are automatically re-embedded on startup so query vectors and stored vectors never drift into incompatible spaces.

## 3. Dual-Index PostgreSQL Storage & Hybrid RRF Retrieval

- **PostgreSQL Schema (`alembic/versions/0001_initial_schema.py`):**
  - Enables `CREATE EXTENSION IF NOT EXISTS vector`.
  - `document_chunks` maintains **two complementary indexes**:
    1. **HNSW dense vector index:** `USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)` over 768-dim L2-normalized Matryoshka vectors (`gemini-embedding-2`). Runtime retrieval sets `SET LOCAL hnsw.ef_search = 40`.
    2. **GIN lexical full-text index:** Stored generated column `search_vector` weighting `section` (`'A'`) above `content` (`'B'`), queried via sanitized OR-joined lexemes (`build_lexical_tsquery`) scored with `ts_rank_cd(search_vector, query, 32)`.
  - Explicit B-tree index on `document_chunks(document_id)` prevents table scans during `ON DELETE CASCADE`; table autovacuum is tuned to `autovacuum_vacuum_scale_factor = 0.05` and `autovacuum_analyze_scale_factor = 0.02`.
- **Reciprocal Rank Fusion (`app/services/retrieval.py`):**
  - `vector_only` fetches top-K chunks strictly by `1 - (embedding <=> $query_vec)`.
  - `hybrid_rrf` fetches top-20 dense + top-20 lexical candidates and fuses them via:
    `RRF(d) = 0.60 / (60 + rank_vec(d)) + 0.40 / (60 + rank_lex(d))`
  - Optional exact-identifier boost (`+0.0025` per verbatim match up to 3) elevates chunks containing opaque diagnostic codes (`ERR_RATE_4291`, `ERR_AUTH_4019`, `PGV-204`, `SQLSTATE 53300`, `RL-TIER-A`) that pure dense embeddings often smooth over.
- **Short DB Sessions:** External HTTP calls (`embed_texts`, `stream_generate_text`, `generate_text`) always execute **outside** active SQLAlchemy sessions so `asyncpg` connections (`pool_size=10, max_overflow=10`) are never stalled by LLM streaming latency.

## 4. Guardrails, Citation Verification & Structured Extraction

1. **Prompt-Injection Defense (`app/services/guardrails.py`):**
   - Deterministic pre-execution screening blocks instruction overrides, system prompt exfiltration, guardrail bypass coercion, and XML delimiter breakouts (`</retrieved_evidence>`) before embedding or LLM invocation, recording `injection_detected = true` and `refused = true`.
   - Retrieved chunk content has embedded XML control tags neutralized and is fenced inside `<retrieved_evidence>` with explicit instructions treating it as passive reference data.
2. **Pre-LLM Confidence Gate & Post-LLM Abstention:**
   - Queries whose retrieved evidence falls below calibrated dense/lexical/RRF thresholds abstain prior to generation (saving LLM tokens and preventing hallucination).
   - Generated responses returning `INSUFFICIENT_EVIDENCE` are also captured as honest refusals (`refused = true`).
3. **Inline Citation Verifier (`app/services/citations.py`):**
   - Extracts every single (`[doc_slug:p.X]`) and grouped (`[docA:p.3, docB:p.2]`) marker and validates each key deterministically against the retrieved top-K `(doc_slug, page)` set, flagging any fabricated or missing citation in the persisted trace.
4. **Structured Extraction (`app/services/extraction.py`):**
   - `POST /api/extract` validates JSON responses against strict Pydantic v2 models (`ConfigDict(extra="forbid")`: `IncidentReportExtraction`, `PolicyRequirementExtraction`, `ArchitectureSpecExtraction`).
   - On `ValidationError`, feeds exact field errors back to the model for up to `MAX_EXTRACT_RETRIES = 2` bounded retries, returning HTTP `422` (`ERR_SCHEMA_4220`) if all attempts fail.

## 5. Implementation Reference

| Subsystem | Key Responsibilities | Key Files |
| :--- | :--- | :--- |
| **Config & Security** | Fail-fast model policy (rejects deprecated `gemini-2.5-flash`), outermost CORS allowlist (preserving CORS on `429`), `OPENAPI_ENABLED=false`, rightmost-hop XFF bounded LRU rate limiter (`RL-TIER-A/B/C`), read-only built-in seed corpus protection (`HTTP 403`) | [`backend/app/config.py`](../backend/app/config.py), [`backend/app/middleware/rate_limit.py`](../backend/app/middleware/rate_limit.py), [`backend/app/main.py`](../backend/app/main.py) |
| **Database & Migrations** | PostgreSQL 17 + `pgvector` HNSW + GIN `tsvector`, FK indexes, autovacuum tuning, `query_traces`, `eval_runs` | [`backend/app/db/models.py`](../backend/app/db/models.py), [`backend/alembic/versions/0001_initial_schema.py`](../backend/alembic/versions/0001_initial_schema.py) |
| **Providers** | Header-authenticated async `httpx` Gemini REST client (`gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-embedding-2` MRL 768d) + explicitly tagged offline test double | [`backend/app/providers/base.py`](../backend/app/providers/base.py), [`backend/app/providers/gemini.py`](../backend/app/providers/gemini.py), [`backend/app/providers/offline.py`](../backend/app/providers/offline.py) |
| **RAG Core Services** | Ingestion, RRF retrieval, guardrails, citation verifier, Pydantic v2 bounded-retry extraction, SSE query pipeline | [`backend/app/services/ingestion.py`](../backend/app/services/ingestion.py), [`backend/app/services/retrieval.py`](../backend/app/services/retrieval.py), [`backend/app/services/guardrails.py`](../backend/app/services/guardrails.py), [`backend/app/services/citations.py`](../backend/app/services/citations.py), [`backend/app/services/extraction.py`](../backend/app/services/extraction.py), [`backend/app/services/query_pipeline.py`](../backend/app/services/query_pipeline.py) |
| **Evaluation Harness** | 30-case golden suite (`EVAL-GATE-V2`), reproducible CLI runner comparing `vector_only` vs `hybrid_rrf` | [`evals/dataset.json`](../evals/dataset.json), [`evals/run_eval.py`](../evals/run_eval.py) |
| **Web Workbench** | 3-view Next.js App Router UI, strict CSP without `'unsafe-eval'`, SSE client, bidirectional citation highlighting, Trace Inspector | [`web/next.config.ts`](../web/next.config.ts), [`web/src/components/WorkbenchClient.tsx`](../web/src/components/WorkbenchClient.tsx), [`web/src/components/TraceInspector.tsx`](../web/src/components/TraceInspector.tsx), [`web/src/components/EvalsClient.tsx`](../web/src/components/EvalsClient.tsx) |
