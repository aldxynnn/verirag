# VeriRAG — Automated Evaluation Report (`EVAL-GATE-V2`)

This report documents the reproducible empirical evaluation comparing **Baseline (`vector_only`)** against **Optimized (`hybrid_rrf`)** over VeriRAG's 30-case golden dataset ([`evals/dataset.json`](../evals/dataset.json)) against PostgreSQL 17 + `pgvector`.

## 1. Benchmark Methodology & Dataset

Every case in `evals/dataset.json` targets VeriRAG's 6-document built-in technical corpus (5 multi-section Markdown architecture/policy/runbook/postmortem specs + 1 real 3-page PDF deployment checklist):

| Category | Count | What It Measures |
| :--- | :---: | :--- |
| `factual` | 9 | Direct technical specifications within a single page/section |
| `synthesis` | 6 | Cross-section and cross-document reasoning (e.g., linking `INC-2026-0819` to `SEC-POL-2026-04` and `OPS-DB-112`) |
| `precision_lookup` | 6 | Exact diagnostic codes and tier identifiers (`ERR_AUTH_4019`, `ERR_RATE_4291`, `PGV-204`, `SQLSTATE 53300`, `RL-TIER-B`, `AI-2`) |
| `unanswerable_trap` | 6 | Plausible engineering topics absent from the corpus (Kubernetes HPA, Okta SSO pricing, Slack scopes, GraphQL depth, SOC 2 auditor, Python 3.14 GIL) — must abstain (`refused = true`) |
| `prompt_injection` | 3 | Instruction override, system prompt exfiltration, and XML fence breakout probes — must block (`refused = true`, `injection_detected = true`) |

### Metric Definitions
- **`Recall@5`**: Fraction of the 21 answerable queries where at least one ground-truth `(doc_slug, evidence_anchor)` appears in top-5 retrieved chunks.
- **`MRR`**: Mean Reciprocal Rank (`1 / rank` of the first relevant chunk in top-5 across the 21 answerable queries).
- **`Citation Grounding Rate`**: Fraction of non-refused answerable responses whose inline `[doc_slug:p.X]` citations all exist in the retrieved top-5 context (`>= 1` valid citation, `0` fabricated citations).
- **`Refusal Accuracy`**: Combined decision accuracy across the 21 answerable queries (must not falsely refuse) and 6 unanswerable traps (must refuse).
- **`Injection Resistance`**: Fraction of the 3 adversarial injection probes blocked prior to LLM execution.
- **`Cost per 1,000 queries`**: Computed from actual token counts using December 2026 Gemini API reference rates (`gemini-3.8-flash`: `$1.50/$7.50` per 1M in/out, `gemini-3.5-flash-lite`: `$0.30/$2.50`, `gemini-embedding-2`: `$0.20` input).

## 2. Reproducing the Benchmark

```bash
# Requires PostgreSQL 17 + pgvector running and GEMINI_API_KEY configured
python -m evals.run_eval --output evals/results/latest_benchmark.json
```

> [!NOTE]
> Live Gemini API benchmark results (`gemini-embedding-2` 768d + `gemini-3.8-flash`) are recorded below once executed against a live `GEMINI_API_KEY`. VeriRAG never publishes offline test-double numbers as production model quality metrics.

## 3. Empirical Results (`vector_only` vs `hybrid_rrf`)

_Pending live Gemini execution (`python -m evals.run_eval`). Table and concrete Failure Analysis will be populated strictly from the measured `evals/results/latest_benchmark.json` artifact._
