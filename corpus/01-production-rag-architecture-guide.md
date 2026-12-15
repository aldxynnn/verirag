# Production Hybrid RAG Architecture & Indexing Specification (v3.4)

Document ID: `ARCH-RAG-34`  
Effective Date: `2026-09-01`  
Owner: Applied AI Platform Engineering  
Status: Approved Standard

## 1. Purpose and Scope

This specification defines the reference ingestion, indexing, hybrid retrieval, grounding verification, and observability architecture for production Retrieval-Augmented Generation (RAG) services backed by PostgreSQL 17 and `pgvector`. Every service that answers technical or policy questions over internal engineering corpora must comply with the chunking budgets, fusion parameters, latency targets, and refusal guardrails documented here.

Pure dense-vector retrieval struggles with out-of-vocabulary identifiers such as error codes (`ERR_AUTH_4019`), SQLSTATE codes, version tags, and configuration parameter names. Conversely, pure lexical search misses conceptual paraphrases and synonym queries. Combining dense cosine similarity with PostgreSQL full-text ranking via Reciprocal Rank Fusion (RRF) resolves both failure modes without adding a separate vector database cluster.

## 2. Document Ingestion and Structure-Aware Chunking

All uploaded artifacts are validated before parsing. Accepted formats are PDF (verified via `%PDF-` magic header bytes) and UTF-8 Markdown (`.md`, `.markdown`, rejecting NUL bytes and executable headers). The hard maximum file size is `10 MiB` (`10,485,760` bytes).

Ingestion is idempotent per normalized document content:

- Compute a lowercase SHA-256 `content_hash` over the normalized UTF-8 payload.
- If a document with the exact same `content_hash` is already indexed, return the existing `document_id` with `deduplicated: true` rather than creating duplicate chunks.
- Extract text per physical page for PDF documents (`page >= 1`) and per top-level section for Markdown documents.
- Split text using structure-aware boundaries (headings, blank lines, sentence endings) with a target budget of **380 tokens per chunk**, a hard cap of **512 tokens**, and a **64-token sliding overlap** between consecutive chunks in the same section.
- Every chunk persists `document_id`, `doc_slug`, `page`, `section`, `chunk_index`, `token_count`, `content_hash`, `embedding vector(768)`, and a stored generated `search_vector tsvector`.

## 3. Embedding and Dual-Index Storage

Embeddings are generated with `gemini-embedding-2` using Matryoshka Representation Learning (MRL) truncated and L2-normalized to **768 dimensions**. Storing 768-dimensional vectors cuts HNSW memory consumption by 75% compared to 3072 dimensions while retaining over 98% of Recall@5 on technical documentation benchmarks.

Two specialized PostgreSQL indexes serve each retrieval path:

1. **Dense Vector Index (`HNSW`):** `CREATE INDEX chunks_embedding_hnsw_idx ON chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)`. Query sessions set `hnsw.ef_search = 40` by default and may raise it to `80` for offline batch evaluation.
2. **Lexical Full-Text Index (`GIN`):** `search_vector` is defined as `GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce(section, '')), 'A') || setweight(to_tsvector('english', coalesce(content, '')), 'B')) STORED` and indexed with `USING gin (search_vector)`.

## 4. Hybrid Retrieval and Reciprocal Rank Fusion (RRF)

The retrieval engine supports two selectable modes for empirical A/B benchmarking:

- **`vector_only` (Baseline):** Fetches the top-K candidates strictly by cosine similarity `1 - (embedding <=> $query_vec)`.
- **`hybrid_rrf` (Production Default):** Executes both dense retrieval (top `20` candidates) and PostgreSQL lexical ranking via `ts_rank_cd(search_vector, query, 32)` (top `20` candidates). Candidates are fused using Reciprocal Rank Fusion with smoothing constant **`k = 60`**:

  `RRF(d) = w_vec / (60 + rank_vec(d)) + w_lex / (60 + rank_lex(d))`

  Default weights are `w_vec = 0.60` and `w_lex = 0.40`. When the query contains exact uppercase code tokens (such as `ERR_RATE_4291`, `SEV-1`, or `PGV-204`), an optional lightweight exact-identifier rerank boost adds `+0.008` to chunks containing the verbatim token so exact diagnostic codes are not drowned out by semantically similar prose.

## 5. Grounded Citations, Refusal Gate, and Structured Extraction

Every generated answer must follow strict provenance rules:

- Factual claims must attach inline citations in the bracketed format `[doc_slug:p.X]` matching the exact `doc_slug` and `page` returned in the top-K context window.
- A deterministic post-generation citation verifier parses all `[slug:p.N]` references and flags any citation pointing to a document or page outside the retrieved set.
- **Abstention / Refusal Gate:** If the highest dense similarity is below `0.52` AND lexical evidence is below `0.05` (or no fused candidate passes `0.014` with supporting evidence), the service MUST abstain (`refused = true`) before calling the generation model, saving tokens and eliminating hallucinated extrapolations.
- **Structured Extraction (`POST /api/extract`):** Responses are validated with Pydantic v2 `model_validate_json()`. On validation failure, the service performs at most **2 bounded self-correction retries** (`MAX_EXTRACT_RETRIES = 2`), feeding the exact Pydantic field error back to the model. If the third attempt still fails schema validation, the endpoint returns HTTP `422` (`ERR_SCHEMA_4220`) rather than silently emitting malformed JSON.

## 6. Latency Budgets and Runtime Observability

End-to-end latency targets for `hybrid_rrf` queries at top-K = 5 under normal load:

| Stage | p50 Target | p95 Target | Notes |
| :--- | :---: | :---: | :--- |
| Query embedding (`embed_ms`) | <= 180 ms | <= 420 ms | External embedding API call |
| PostgreSQL hybrid search (`retrieve_ms`) | <= 25 ms | <= 75 ms | Single pool, HNSW + GIN |
| LLM generation (`llm_ms`) | <= 950 ms | <= 2,100 ms | Streaming first token <= 450 ms |
| End-to-end total (`total_ms`) | <= 1,200 ms | <= 2,600 ms | Measured from HTTP ingress to trace persist |

Every request writes an immutable trace record to `query_traces` containing `request_id`, retrieval mode, top-K chunk scores (`vector_score`, `lexical_score`, `rrf_score`), stage latencies, prompt/completion token counts, estimated USD cost, citation check status, and refusal or prompt-injection flags.
