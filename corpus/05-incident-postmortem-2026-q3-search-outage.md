# Postmortem INC-2026-0819: Semantic Search Recall Drop & Latency Spike

Incident ID: `INC-2026-0819`  
Date: `2026-08-19`  
Severity: `SEV-2`  
Duration: `2 hours 45 minutes` (`14:02 UTC` – `16:47 UTC`)  
Authors: Search Platform & Applied AI Engineering

## 1. Executive Summary

On August 19, 2026, following a scheduled bulk re-ingestion of 4,200 internal runbook documents, production RAG query p95 latency spiked from **`192 ms`** to **`2,840 ms`**, and retrieval Recall@5 on error-code diagnostic queries dropped from **`0.89`** to **`0.54`**. No customer data was exposed, and no writes were lost. The incident was mitigated by running `ANALYZE document_chunks`, rolling back an accidental `vector_only` feature flag override, and restoring `hybrid_rrf` with exact-token boost.

## 2. Incident Timeline (UTC)

- **13:45 UTC:** Automated nightly job bulk-reindexed 4,200 runbook documents (`~48,000` chunks) after upgrading the chunker overlap from 32 to 64 tokens.
- **14:02 UTC:** Automated alert fired: PostgreSQL retrieval p95 latency exceeded `500 ms` (peaking at `2,840 ms`), triggering `SEV-2` escalation.
- **14:18 UTC:** On-call engineer acknowledged the alert (within the `30-minute` `SEV-2` acknowledgement SLA defined in `SEC-POL-2026-04`).
- **14:35 UTC:** `EXPLAIN (ANALYZE, BUFFERS)` revealed PostgreSQL had switched from `Index Scan using chunks_embedding_hnsw_idx` to a full `Parallel Seq Scan` on `document_chunks` because table statistics were stale after bulk delete/insert and autovacuum had not yet completed.
- **15:05 UTC:** Engineer executed manual `ANALYZE document_chunks;` and `SELECT gin_clean_pending_list('chunks_search_vector_gin_idx');`. Retrieval p95 immediately dropped from `2,840 ms` back to `192 ms`.
- **15:22 UTC:** Support engineers reported that queries containing exact error codes (`ERR_RATE_4291`, `ERR_AUTH_4019`, `PGV-204`) were still returning irrelevant generic security paragraphs or false refusals.
- **15:50 UTC:** Trace inspection (`GET /api/traces`) showed `retrieval_mode` had been silently flipped to `vector_only` by a staging config merge during the same deploy window, disabling PostgreSQL `ts_rank_cd` lexical fusion.
- **16:20 UTC:** Config restored to `hybrid_rrf` (`k = 60`, `w_vec = 0.60`, `w_lex = 0.40`). Verification against the 30-case smoke eval confirmed Recall@5 recovered to `0.90`.
- **16:47 UTC:** Incident declared resolved after 25 minutes of stable telemetry.

## 3. Root Causes

1. **Missing post-ingest `ANALYZE`:** The bulk reindex pipeline deleted and re-inserted >40% of `document_chunks` rows without calling `ANALYZE`. Default `autovacuum_analyze_scale_factor` had not been lowered yet, so the query planner underestimated index selectivity and fell back to `Seq Scan`.
2. **Accidental `vector_only` configuration drift:** A deployment environment override switched retrieval mode from `hybrid_rrf` to `vector_only`. Dense embeddings alone map opaque tokens like `ERR_RATE_4291` near generic "rate limit" prose rather than the specific section defining `ERR_RATE_4291`, slashing Recall@5 on exact-code lookups.
3. **Unchecked startup vector dimension warning:** Earlier during staging testing, a misconfigured 3072-dim embedding response triggered `PGV-204` errors; although caught before production traffic, it delayed the rollback verification by 15 minutes.

## 4. What Went Well

- Per-request `query_traces` rows captured exact `retrieval_mode`, `retrieve_ms`, and per-chunk `vector_score` / `lexical_score`, letting the on-call engineer pinpoint the `vector_only` drift in under 15 minutes once notified.
- The refusal guardrail prevented the LLM from fabricating definitions for `ERR_RATE_4291` when retrieval failed—users saw honest abstentions instead of hallucinated remediation steps.

## 5. Remediation Action Items

| ID | Action Item | Owner | Target Due | Status |
| :--- | :--- | :--- | :---: | :---: |
| **`AI-1`** | Run `ANALYZE document_chunks` automatically after any batch ingest exceeding 500 chunks | DB Reliability | `2026-08-24` | Completed |
| **`AI-2`** | Lower table `autovacuum_analyze_scale_factor` to `0.02` and `autovacuum_vacuum_scale_factor` to `0.05` on `document_chunks` | DB Reliability | `2026-08-24` | Completed |
| **`AI-3`** | Add CI evaluation gate (`EVAL-GATE-V2`) asserting `hybrid_rrf` Recall@5 >= 0.85 before production promotion | Applied AI QA | `2026-09-05` | Completed |
| **`AI-4`** | Enforce startup validation of `EMBEDDING_DIMENSION=768` to prevent `PGV-204` dimension drift | Platform Eng | `2026-09-01` | Completed |
| **`AI-5`** | Surface active `retrieval_mode` and provider status permanently in the workbench top utility bar | Frontend Eng | `2026-09-10` | Completed |
