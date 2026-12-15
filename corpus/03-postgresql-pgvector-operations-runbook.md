# PostgreSQL 17 & pgvector Operations Runbook (OPS-DB-112)

Document ID: `OPS-DB-112`  
Effective Date: `2026-08-20`  
Owner: Database Reliability Engineering  
Target Engine: PostgreSQL 17.x with `pgvector >= 0.8.0`

## 1. Schema Standards and Extension Prerequisites

Every VeriRAG PostgreSQL database must enable `CREATE EXTENSION IF NOT EXISTS vector;` in the initial Alembic migration (`0001_initial_schema`). Application startup health checks (`GET /api/health`) verify both `SELECT 1` connectivity and presence of the `vector` extension in `pg_extension`.

Schema conventions:

- Primary keys use `UUID` (documents, traces, eval runs) or `BIGINT GENERATED ALWAYS AS IDENTITY` (high-volume child tables).
- All timestamps use `TIMESTAMPTZ` stored in UTC.
- Every foreign key column (for example `document_chunks.document_id`) MUST have an explicit B-tree index (`document_chunks_document_id_idx`) so `ON DELETE CASCADE` never triggers a full sequential scan or prolonged table lock.
- Bulk chunk ingestion must use batched multi-row `INSERT` statements (up to 500 chunks per batch inside a single short transaction), never one round-trip transaction per chunk.

## 2. HNSW Index Tuning and Zero-Downtime Rebuilds

The `pgvector` HNSW index provides logarithmic approximate nearest-neighbor lookup for `vector_cosine_ops` (`<=>`). Recommended baseline build settings:

- `m = 16` (maximum bi-directional links per node; increasing to `32` improves recall by ~1–2% at the cost of ~2x index build time and RAM).
- `ef_construction = 64` (candidate list depth during graph construction).
- `maintenance_work_mem = '1GB'` during initial index build or bulk backfill so the HNSW graph stays resident in RAM; if the graph spills to disk, build times degrade by 5x–10x.
- Runtime query recall knob: `SET LOCAL hnsw.ef_search = 40` (minimum `40` for top-5 retrieval; raise to `80` when filtering by metadata).

Zero-downtime index rebuild procedure:

1. Create the replacement index concurrently: `CREATE INDEX CONCURRENTLY chunks_embedding_hnsw_v2_idx ON document_chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);`
2. Run `ANALYZE document_chunks;` immediately after completion.
3. Verify the query planner selects `Index Scan using chunks_embedding_hnsw_v2_idx` via `EXPLAIN (ANALYZE, BUFFERS)`.
4. Drop the old index concurrently (`DROP INDEX CONCURRENTLY chunks_embedding_hnsw_idx;`).

## 3. Full-Text Search (GIN) and Autovacuum Maintenance

Lexical retrieval relies on the stored generated `tsvector` column `search_vector` indexed with GIN (`chunks_search_vector_gin_idx`). Under heavy document churn (frequent deletes and re-ingests), GIN pending lists can cause sudden tail-latency spikes.

Operational parameters:

- Keep `fastupdate = on` with `gin_pending_list_limit = 4MB` (default), or run `SELECT gin_clean_pending_list('chunks_search_vector_gin_idx');` after bulk migrations exceeding 5,000 rows.
- Override table-level autovacuum on `document_chunks` and `query_traces`:
  - `autovacuum_vacuum_scale_factor = 0.05` (vacuum after 5% dead tuples instead of default 20%).
  - `autovacuum_analyze_scale_factor = 0.02` so planner statistics refresh promptly after corpus uploads.
- Failure to run `ANALYZE` after bulk loading can force PostgreSQL to pick a `Seq Scan` instead of HNSW/GIN, causing retrieval latency to breach the `75 ms` p95 SLO.

## 4. Connection Pooling, Slow Queries, and Diagnostic Codes

Async FastAPI backends connect via `SQLAlchemy 2` + `asyncpg` with bounded pool settings:

- `pool_size = 10`, `max_overflow = 10`, `pool_timeout = 30s`, `pool_recycle = 1800s`, `pool_pre_ping = true`.
- Never hold a database connection open while awaiting an external LLM HTTP stream (`embed_ms` and `llm_ms` must execute **outside** active DB transactions!). Acquire the session only to execute the retrieval SQL (~15 ms) and again briefly to persist the finished `query_traces` row.

Critical diagnostic codes and alert thresholds:

- **`SQLSTATE 53300` (`too_many_connections`):** Indicates connection leak or LLM HTTP calls held inside DB session context. Immediate mitigation: verify `pg_stat_activity` idle-in-transaction count and confirm `asyncpg` pool cap <= 70% of `max_connections`.
- **`PGV-204` (Vector Dimension Mismatch):** Internal runbook code when an embedding model change emits vectors whose dimension does not match `vector(768)` (for example sending 3072-dim vectors to a 768-dim column). Mitigation: enforce `EMBEDDING_DIMENSION=768` at startup validation before accepting traffic.
- **Slow query threshold:** Any retrieval SQL exceeding **250 ms** in `pg_stat_statements` triggers a `SEV-3` investigation ticket; sustained p95 > 500 ms escalates to `SEV-2`.

## 5. Backup, Recovery, and Retention

- **Point-in-Time Recovery (PITR):** Continuous WAL archiving targeting **RPO <= 5 minutes** and **RTO <= 30 minutes**.
- **Automated nightly logical snapshots:** Verified weekly via automated restore drill into an ephemeral staging container.
- **Trace retention:** `query_traces` rows older than **90 days** are archived to cold object storage and pruned in 10,000-row batches to avoid table bloat.
