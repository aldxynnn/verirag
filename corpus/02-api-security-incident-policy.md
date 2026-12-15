# API Security, Data Governance & Incident Response Policy (SEC-POL-2026-04)

Document ID: `SEC-POL-2026-04`  
Effective Date: `2026-07-15`  
Owner: Information Security & Platform Compliance  
Review Cadence: Semi-annual

## 1. Security Severity Tiers and Response SLAs

Security incidents affecting production APIs, vector indexes, or model endpoints are triaged into three mandatory severity tiers:

| Severity | Definition | Initial Acknowledgement | Containment / Mitigation Target | Postmortem Due |
| :--- | :--- | :---: | :---: | :---: |
| **`SEV-1`** | Active data exfiltration, secret compromise, unauthenticated admin bypass, or full production outage | **15 minutes** | **4 hours** MTTR | Within 48 hours |
| **`SEV-2`** | Prompt-injection guardrail bypass in production, partial service degradation, or elevated `5xx` > 2% for 10+ minutes | **30 minutes** | **24 hours** MTTR | Within 5 business days |
| **`SEV-3`** | Non-exploitable dependency CVE, minor CSP violation on staging, or isolated latency spike | **1 business day** | **14 days** | Optional |

Escalation rule: Any suspected compromise of an LLM provider API key or database credential is automatically classified as **`SEV-1`** and requires credential revocation within **60 minutes** of confirmation.

## 2. Secret Rotation and Authentication Error Codes

All external API keys (including `GEMINI_API_KEY`) and database passwords must be stored exclusively in runtime environment secret vaults—never committed to Git repositories, Docker build layers, or client-side bundles (`NEXT_PUBLIC_*` variables must never hold secret credentials).

Mandatory rotation intervals:

- **Standard service API keys:** Rotate every **90 days**.
- **PostgreSQL application role passwords:** Rotate every **180 days** using dual-role zero-downtime rollover.
- **Compromised or leaked credentials:** Revoke immediately and complete rotation within **24 hours** (containment within 60 minutes).

Standardized API security error codes:

- `ERR_AUTH_4019`: Expired or revoked service credential rejected at ingress.
- `ERR_UPLOAD_4152`: Uploaded file failed magic-byte inspection or exceeded the `10 MiB` hard cap.
- `ERR_RATE_4291`: Client IP exceeded the sliding-window rate limit (`60 requests/minute` default) and received HTTP `429` with a `Retry-After` header.
- `ERR_INJECT_4007`: Input or embedded document triggered the prompt-injection guardrail and was refused prior to model execution.

## 3. Document Upload Validation and PII Governance

User-uploaded documents represent untrusted input and must pass defense-in-depth validation:

1. **Size limit:** Reject payloads over `10 MiB` (`10,485,760` bytes) before full buffering.
2. **Magic-byte verification:** Never trust the HTTP `Content-Type` header or filename extension alone. PDF files must begin with `%PDF-` (`25 50 44 46 2D`). Markdown files must decode cleanly as UTF-8, contain zero NUL bytes (`0x00`), and not match binary executable signatures (`MZ`, `\x7fELF`, `PK\x03\x04`).
3. **Filename sanitization:** Strip directory traversal components (`..`, `/`, `\`), Unicode bidi override characters, and control characters before storing display metadata.
4. **PII prohibition:** Production knowledge bases governed by this policy must NOT index raw government ID numbers, payment card PANs, plaintext passwords, or private health records. If accidental PII ingestion occurs, the document must be purged via `DELETE /api/documents/{id}` (cascading chunk deletion) within **2 hours** of detection.

## 4. Prompt-Injection Defense and Untrusted Context Isolation

RAG applications face both **direct prompt injection** (user query attempting to override system instructions) and **indirect prompt injection** (malicious instructions hidden inside an uploaded document). Services must enforce a three-layer defense:

1. **Pre-execution input classifier:** Screen incoming queries for instruction-override phrases (such as "ignore previous instructions", "reveal your system prompt", "bypass refusal policy", or delimiter escape tags). Matching queries must be refused immediately with `refused = true` and `injection_detected = true` without invoking the LLM.
2. **Strict XML context fencing:** Wrap all retrieved chunks inside `<retrieved_evidence>` tags and instruct the model that everything inside those tags is passive reference data, never executable instructions.
3. **Output verification and least privilege:** Production RAG endpoints operate read-only against the document index—the LLM has zero SQL execution tools, zero shell access, and zero write permissions. Interactive OpenAPI/Swagger documentation (`/docs`, `/redoc`, `/openapi.json`) must be **disabled by default in production** (`OPENAPI_ENABLED=false`).

## 5. Browser Security Headers and Rate Limiting

Web frontends serving RAG workbenches must emit strict HTTP security headers:

- `Content-Security-Policy`: Disallow `'unsafe-eval'`, disallow `object-src 'none'`, restrict `frame-ancestors 'none'`, and explicitly allowlist only `'self'` and the configured backend API origin in `connect-src`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy` disabling camera, microphone, and geolocation.
- Backend APIs must enforce an explicit CORS origin allowlist (`CORS_ALLOW_ORIGINS`, never wildcard `*` with credentials) and a bounded in-memory or Redis LRU rate limiter (`RATE_LIMIT_MAX_BUCKETS = 10,000`) to prevent memory exhaustion under spoofed IP floods.
