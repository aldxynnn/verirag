# VeriRAG

**Find conflicting rules before a policy goes out.** VeriRAG compares documents, shows the passages behind each finding and records what a reviewer decides.

[Open VeriRAG](https://verirag-rho.vercel.app) · [Releases](https://github.com/aldxynnn/verirag/releases) · [Architecture](docs/ARCHITECTURE.md) · [MIT license](LICENSE)

![Audit of five fictional HR policies showing five conflicts and two expired terms](docs/screenshots/auditor-id.png)

## Try the HR case study

One handbook allows **12 days** of annual leave. A second policy says **14**. Open **Cuti tahunan** to see both clauses, then follow either citation to the source. The five fictional documents are available without an account. Guest decisions last until the page reloads.

| Question | Action |
| --- | --- |
| Which rules disagree? | Choose **Audit baru** and select the documents to check. |
| What changed? | In **Bandingkan versi**, select the old version first and the new one second. |
| Is a statement supported? | Try **Verifikasi klaim** with “Karyawan mendapat cuti tahunan 20 hari.” |
| How do I document a decision? | Review the excerpts, add a note and use **Ekspor PDF** to print the report. |

![Reviewing two annual leave clauses side by side with their sources](docs/screenshots/auditor-review-id.png)

## Personal documents

Create an account under **Masuk → Daftar**. Upload text-based PDFs or Markdown files up to 10 MB each. Scanned pages need OCR first. Enable **Pemantauan** to recheck the library after each upload. **Tanya dokumen** opens chat with citations. The interface is in Indonesian.

- Accounts separate uploads, chats, traces, reviews and the latest 20 reports. Registration is open to anyone who can reach the service. There is no email recovery or team sharing.
- Server operators can access stored data. Deleting an upload leaves existing report excerpts, chats and traces intact. Sign out on shared devices.
- With Gemini enabled, Google processes text for embeddings, questions and requested model analysis. Review your data policy before uploading sensitive files.
- Text checks compare wording, numbers, negation and explicit expiry dates. Gemini can assess context and suggest additional conflicts. Verify the source and scope of every finding before acting.

## Run with Docker Compose

Use Docker with Compose v2. Copy the example configuration and keep credentials out of Git.

```sh
cp .env.example .env
docker compose up --build
```

Open [the web app](http://localhost:3000) after [API health](http://localhost:8000/api/health) returns `ok`. The stack runs Next.js, FastAPI and PostgreSQL with pgvector. Compose credentials are for development only.

For Gemini, set `GEMINI_API_KEY` and `PROVIDER_MODE=gemini` in the backend environment before the first import. Without a key the default configuration uses deterministic retrieval. Use separate databases for different embedding providers.

## Deployment and upgrades

1. Back up PostgreSQL. Stop 1.x API instances before migrating. Set `DATABASE_URL` to a database with pgvector and run `alembic upgrade head` from `backend/`. The backend container runs this automatically.
2. Set `APP_ENV=production`, configure Gemini and restrict `CORS_ALLOW_ORIGINS` to the exact HTTPS web origin. At web build time set `NEXT_PUBLIC_API_BASE_URL` to the HTTPS API origin. Next.js forwards API requests on the web domain for first-party session cookies.
3. Confirm the health endpoint reports the expected provider and document count. Test sign-in, upload, review and logout with non-sensitive documents.

Migration `0002_accounts` excludes unassigned legacy uploads and traces. Browser-only history is not imported. A rollback requires a compatible database backup.

## Development

Python 3.12 and Node.js 22 are used in [CI](.github/workflows/ci.yml). For database integration tests, set `TEST_DATABASE_URL` to a disposable PostgreSQL database ending in `_test` or `_tests`. The fixture recreates its tables.

```sh
cd backend
python -m pip install -e ".[dev]"
ruff check app tests ../evals
ruff format --check app tests ../evals
mypy app tests
pytest

cd ../web
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

See the [historical retrieval evaluation](docs/EVALUATION.md) for the original question-answering benchmark. It does not measure audit accuracy.
