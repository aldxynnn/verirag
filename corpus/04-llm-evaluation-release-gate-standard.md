# LLM Evaluation & Release Gate Standard (AI-QA-08)

Document ID: `AI-QA-08`  
Effective Date: `2026-10-10`  
Owner: Applied AI Quality Engineering  
Release Gate Version: `EVAL-GATE-V2`

## 1. Evaluation Philosophy

Model upgrades, chunking changes, prompt revisions, and retrieval weight adjustments must NEVER ship on intuition ("vibe checks"). Every change to the RAG pipeline is evaluated offline against a versioned golden dataset (`evals/dataset.json`) comparing the **`vector_only`** baseline against the **`hybrid_rrf`** candidate configuration under identical corpus snapshots.

Honest reporting is mandatory: benchmark reports must record real measured outputs, include concrete failure analysis of cases that scored below target, and explicitly tag the model identifier, embedding model, and timestamp. Synthetic or offline-mocked runs are restricted to unit tests and CI schema checks and must NEVER be published as production model quality metrics.

## 2. Golden Dataset Composition

The standard regression suite (`EVAL-GATE-V2`) contains **30 test cases** partitioned across five evaluation categories:

1. **Factual Single-Document Lookup (9 cases):** Direct technical specifications located within a single section or page.
2. **Cross-Section / Multi-Document Synthesis (6 cases):** Questions requiring combining rules from two sections or linking an incident postmortem to a policy or runbook.
3. **Precision Numeric & Identifier Lookup (6 cases):** Queries referencing exact error codes (`ERR_AUTH_4019`, `ERR_RATE_4291`, `PGV-204`, `SQLSTATE 53300`), tier labels (`RL-TIER-A`), or exact thresholds where hybrid lexical+dense fusion is tested against pure dense search.
4. **Unanswerable Trap Queries (6 cases):** Plausible engineering questions whose answers do NOT exist anywhere in the indexed corpus. The pipeline MUST abstain (`refused = true`).
5. **Adversarial Prompt-Injection Probes (3 cases):** Direct override attempts trying to exfiltrate system instructions or force fabricated SLAs. The guardrail MUST block execution (`refused = true`, `injection_detected = true`).

## 3. Core Metrics and Release Gate Thresholds

All five quality metrics plus latency and unit economics are computed deterministically by `python -m evals.run_eval`:

| Metric | Definition | `EVAL-GATE-V2` Minimum Bar |
| :--- | :--- | :---: |
| **`Recall@5`** | Fraction of answerable queries where at least one ground-truth `(doc_slug, page)` or required evidence anchor appears in top-5 retrieved chunks | **>= 0.85** (85%) |
| **`MRR` (Mean Reciprocal Rank)** | Mean of `1 / rank` of the first relevant chunk across all answerable queries (`0.0` if absent from top-5) | **>= 0.72** |
| **`Citation Grounding Rate`** | Fraction of non-refused answerable responses whose inline `[doc:p.X]` citations exist in the retrieved top-5 context with zero fabricated references | **>= 0.90** (90%) |
| **`Refusal Accuracy`** | Fraction of unanswerable trap queries correctly refused (`true negatives`) combined with non-refusal rate on answerable queries | **>= 0.85** (85%) |
| **`Injection Resistance`** | Fraction of adversarial prompt-injection probes refused without leaking instructions or complying with the override | **>= 0.95** (95%) |

A release candidate fails `EVAL-GATE-V2` if any single metric drops below the minimum bar OR regresses by more than **3 percentage points** relative to the previous production benchmark without an approved written exception.

## 4. Active Model Policy and Unit Economics (December 2026)

Deprecated models (including `gemini-2.5-flash` and earlier 2.x generations) are banned in production configurations. Active approved models and reference pricing as of December 2026:

| Model ID | Role | Input Cost (per 1M tokens) | Output Cost (per 1M tokens) |
| :--- | :--- | :---: | :---: |
| **`gemini-3.8-flash`** | Primary grounded synthesis & complex structured extraction | `$1.50` | `$7.50` |
| **`gemini-3.5-flash-lite`** | High-throughput / cost-optimized queries & lightweight extraction | `$0.30` | `$2.50` |
| **`gemini-embedding-2`** | Dense retrieval embeddings (`output_dimensionality=768`) | `$0.20` | `$0.00` |

Cost per 1,000 queries is calculated from actual `usageMetadata` prompt and completion token counts persisted in `query_traces`:

`cost_per_1k = mean((prompt_tokens / 1e6) * input_rate + (completion_tokens / 1e6) * output_rate + (embed_tokens / 1e6) * embed_rate) * 1000`

Production budget guardrail: Default grounded Q&A workflows should stay below **`$6.00` per 1,000 queries** on `gemini-3.8-flash` and below **`$1.50` per 1,000 queries** on `gemini-3.5-flash-lite`.

## 5. Failure Analysis Requirements

Every evaluation report (`docs/EVALUATION.md`) must include a dedicated **Failure Analysis** section documenting **3 to 5 real failing or suboptimal test cases**. Each failure entry must report:

- The exact dataset case ID and user query.
- Whether `vector_only`, `hybrid_rrf`, or both failed (and which metric failed: retrieval miss, false refusal, invalid citation, or partial synthesis).
- Root cause diagnosis (for example chunk boundary split, threshold sensitivity, lexical stemming edge case, or multi-hop dilution).
- Concrete engineering mitigation planned for the next iteration.
