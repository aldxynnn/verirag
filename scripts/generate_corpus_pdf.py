"""Generate the 3-page built-in PDF corpus document (06-deployment-slo-checklist.pdf).

Uses a minimal, self-contained pure-Python PDF 1.4 writer so the corpus includes
a genuine multi-page PDF without requiring external system binaries.
"""

from __future__ import annotations

from pathlib import Path

PAGES: list[list[str]] = [
    [
        "Production Deployment & SLO Readiness Checklist (REL-CHK-2026-06)",
        "Document ID: REL-CHK-2026-06 | Effective: 2026-10-01 | Owner: Release Engineering",
        "",
        "1. Pre-Deploy Container & Runtime Verification",
        "- Backend Docker images MUST run as a non-root UNIX user (uid 10001, appuser).",
        "- OpenAPI interactive docs (/docs, /redoc) MUST default to disabled (OPENAPI_ENABLED=false).",
        "- Database migrations via Alembic MUST complete cleanly before serving HTTP traffic.",
        "- Startup configuration checks MUST validate EMBEDDING_DIMENSION=768 and fail fast",
        "  if PROVIDER_MODE=gemini is set without a valid GEMINI_API_KEY.",
        "",
        "2. Health Probes and Readiness Contract (GET /api/health)",
        "- Liveness & readiness probe endpoint is GET /api/health (HTTP 200 when healthy, 503 degraded).",
        "- Response payload MUST verify: (a) PostgreSQL SELECT 1 latency in milliseconds,",
        "  (b) pgvector extension presence and version in pg_extension,",
        "  (c) indexed document count and chunk count, and (d) active LLM/embedding provider mode.",
        "- Deployment orchestrators (Railway / Kubernetes / Docker) poll /api/health every 15 seconds",
        "  with a 5-second request timeout and mark the instance unhealthy after 3 consecutive failures.",
    ],
    [
        "Production Deployment & SLO Readiness Checklist (REL-CHK-2026-06) - Page 2",
        "",
        "3. Rate Limit Quotas and Abuse Protection Tiers",
        "- Every public demo or production API deployment enforces per-IP sliding-window rate limits",
        "  backed by a bounded LRU store (maximum 10,000 tracked IP buckets).",
        "- Tier RL-TIER-A (Standard Query & Extraction Endpoints: /api/query, /api/extract):",
        "  60 requests per minute per client IP, burst allowance of 10 requests per 10 seconds.",
        "  Exceeding RL-TIER-A returns HTTP 429 with error code ERR_RATE_4291 and Retry-After header.",
        "- Tier RL-TIER-B (Document Mutation Endpoints: POST /api/documents, DELETE /api/documents):",
        "  12 requests per minute per client IP to protect embedding API quotas and disk I/O.",
        "- Tier RL-TIER-C (Read-only Metadata & Health: /api/health, /api/traces, /api/evals):",
        "  180 requests per minute per client IP.",
        "",
        "4. Streaming SSE Delivery Standards",
        "- POST /api/query supports Server-Sent Events (text/event-stream) with headers:",
        "  Cache-Control: no-cache and X-Accel-Buffering: no (prevents proxy buffering on Railway/Nginx).",
        "- Stream emits ordered event types: retrieval -> token (0..N) -> citations -> trace -> done.",
    ],
    [
        "Production Deployment & SLO Readiness Checklist (REL-CHK-2026-06) - Page 3",
        "",
        "5. Automated Rollback Triggers and Canary Windows",
        "- Every production release observes a mandatory 30-minute canary verification window.",
        "- Automatic rollback MUST be triggered immediately if ANY of the following occur:",
        "  (a) HTTP 5xx error rate exceeds 1.5% over any rolling 5-minute window,",
        "  (b) End-to-end p95 query latency exceeds 3,200 ms for 10 consecutive minutes,",
        "  (c) Citation Grounding Rate drops below 0.90 on post-deploy canary probes, or",
        "  (d) Any SEV-1 security alert or unexpected prompt-injection bypass occurs.",
        "",
        "6. Post-Deploy Smoke Verification",
        "- Run Playwright zero-console-error and zero-CSP-violation check against the live frontend URL.",
        "- Verify GET /api/health returns status=ok, pgvector_enabled=true, and documents_count >= 6.",
        "- Confirm one live hybrid_rrf query returns valid [doc:p.X] citations and persists a trace row.",
        "- Archive the release tag (e.g., v1.0.0) only after GitHub Actions CI passes on main.",
    ],
]


def _escape_pdf_text(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_pdf(pages: list[list[str]], output_path: Path) -> None:
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    # 1: Catalog (placeholder), 2: Pages (placeholder), 3: Font
    catalog_id = add_obj(b"")
    pages_id = add_obj(b"")
    font_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    page_ids: list[int] = []
    for lines in pages:
        stream_lines = [b"BT", b"/F1 10 Tf", b"50 760 Td", b"15 TL"]
        for idx, line in enumerate(lines):
            escaped = _escape_pdf_text(line).encode("latin-1", errors="replace")
            if idx == 0:
                stream_lines.append(b"(" + escaped + b") Tj")
            else:
                stream_lines.append(b"T* (" + escaped + b") Tj")
        stream_lines.append(b"ET")
        stream = b"\n".join(stream_lines)
        content_id = add_obj(
            f"<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream"
        )
        page_obj = (
            f"<< /Type /Page /Parent {pages_id} 0 R "
            f"/MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        ).encode("ascii")
        page_ids.append(add_obj(page_obj))

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii")
    objects[pages_id - 1] = (
        f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")
    )

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = []
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode("ascii"))
        out.extend(obj)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(bytes(out))


if __name__ == "__main__":
    target = Path(__file__).resolve().parent.parent / "corpus" / "06-deployment-slo-checklist.pdf"
    build_pdf(PAGES, target)
    print(f"Wrote {target} ({target.stat().st_size} bytes, {len(PAGES)} pages)")
