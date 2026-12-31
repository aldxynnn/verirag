# VeriRAG architecture

The Next.js interface sends requests to FastAPI. PostgreSQL stores accounts, sessions, documents, passages, vectors, query traces and review state. The web server forwards HTTPS API requests under `/api` so the browser can use first-party cookies.

## Audit flow

1. [Ingestion](../backend/app/services/ingestion.py) parses text and preserves page and section identifiers. A content hash detects duplicates within the account.
2. [Audit routes](../backend/app/api/routes_audit.py) verify ownership, read the selected passages and split them into sentences. A scan accepts 100 documents, 3,000 chunks and 5,000 sentences. Version comparison accepts up to 1,200 sentences.
3. [Text checks](../backend/app/services/auditor.py) align related statements and look for incompatible values, negation and expired terms. Comparison aligns sentences in the requested order and groups additions, removals and edits.
4. Optional Gemini analysis takes up to 75,000 characters of titles and passages. The server maps returned indices to the original evidence. A conflict requires sources from distinct documents. Matching text findings are retained if the model misses them. Unavailable or invalid model responses trigger a labeled text check.
5. Signed-in reviewers can store decisions and notes. Each report retains the first 150 findings and the total count. Upload monitoring scans personal files after ingestion. It does not poll third-party drives.

## Accounts and retrieval

[Accounts](../backend/app/api/accounts.py) use Argon2id password hashes and revocable sessions with a 12-hour expiry. Session cookies use HttpOnly, SameSite Strict and Secure in production. Private responses disable caching.

The [retriever](../backend/app/services/retrieval.py) limits candidates to permitted documents before ranking. It combines pgvector similarity and PostgreSQL full-text search using reciprocal rank fusion. The [query pipeline](../backend/app/services/query_pipeline.py) validates references and records per-account traces. See [the evaluation report](EVALUATION.md) for the historical retrieval benchmark.

## Further reading

- [Migrations](../backend/alembic/versions)
- [Account isolation and upload tests](../backend/tests/test_integration_pgvector.py)
- [Audit tests](../backend/tests/test_audit.py)
- [Browser tests](../web/e2e/smoke.spec.ts)
