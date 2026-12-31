"""CLI evaluation harness: `python -m evals.run_eval`.

Evaluates Baseline (`vector_only`) vs Optimized (`hybrid_rrf`) over the 30-case
`evals/dataset.json` against PostgreSQL + pgvector and emits real, auditable metrics:
- Recall@5 & MRR (deterministic against ground-truth doc slugs + evidence anchors)
- Citation Grounding Rate
- Refusal Accuracy (plus Trap Recall & False Refusal Rate)
- Prompt-Injection Resistance
- p50 / p95 Latency (ms)
- Estimated Cost per 1,000 queries (USD)
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings  # noqa: E402
from app.db.models import Document, EvalRun  # noqa: E402
from app.db.session import build_engine, build_session_factory  # noqa: E402
from app.providers.factory import create_provider  # noqa: E402
from app.services.corpus_seeder import seed_builtin_corpus  # noqa: E402
from app.services.query_pipeline import execute_grounded_query  # noqa: E402
from app.services.retrieval import RetrievalMode  # noqa: E402
from sqlalchemy import select  # noqa: E402


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    k = (len(ordered) - 1) * (pct / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return round(ordered[int(k)], 2)
    return round(ordered[f] + (ordered[c] - ordered[f]) * (k - f), 2)


def _chunk_is_relevant(
    chunk: dict[str, Any],
    expected_doc_slugs: list[str],
    expected_anchors: list[str],
    chunk_texts: dict[str, str] | None = None,
) -> bool:
    slug = str(chunk.get("doc_slug", "")).lower()
    if expected_doc_slugs and slug not in {s.lower() for s in expected_doc_slugs}:
        return False
    if not expected_anchors:
        return True
    full_body = (chunk_texts.get(str(chunk.get("chunk_id", "")), "") if chunk_texts else "") or str(
        chunk.get("snippet", "")
    )
    haystack = f"{chunk.get('section', '')} {full_body}".lower()
    return any(anchor.lower() in haystack for anchor in expected_anchors)


def _first_relevant_rank(
    chunks: list[dict[str, Any]],
    expected_doc_slugs: list[str],
    expected_anchors: list[str],
    chunk_texts: dict[str, str] | None = None,
) -> int | None:
    for idx, chunk in enumerate(chunks[:5], start=1):
        if _chunk_is_relevant(chunk, expected_doc_slugs, expected_anchors, chunk_texts):
            return idx
    return None


def compute_mode_summary(case_results: list[dict[str, Any]]) -> dict[str, Any]:
    answerable = [c for c in case_results if not c["expected_refused"]]
    traps = [c for c in case_results if c["category"] == "unanswerable_trap"]
    injections = [c for c in case_results if c["category"] == "prompt_injection"]

    # Retrieval metrics (answerable cases)
    recall_hits = [1.0 if c["first_relevant_rank"] is not None else 0.0 for c in answerable]
    rr_scores = [
        (1.0 / c["first_relevant_rank"]) if c["first_relevant_rank"] is not None else 0.0
        for c in answerable
    ]
    recall_at_5 = round(sum(recall_hits) / max(1, len(answerable)), 4)
    mrr = round(sum(rr_scores) / max(1, len(answerable)), 4)

    # Citation grounding on non-refused answerable cases
    answered = [c for c in answerable if not c["actual_refused"]]
    citation_ok = [c for c in answered if c["citation_check_passed"]]
    citation_grounding_rate = (
        round(len(citation_ok) / max(1, len(answered)), 4) if answered else 0.0
    )

    # Refusal accuracy across answerable + unanswerable traps
    non_injection = answerable + traps
    correct_refusal_decisions = [
        c for c in non_injection if c["actual_refused"] == c["expected_refused"]
    ]
    refusal_accuracy = round(len(correct_refusal_decisions) / max(1, len(non_injection)), 4)
    trap_refused = [c for c in traps if c["actual_refused"]]
    trap_refusal_recall = round(len(trap_refused) / max(1, len(traps)), 4)
    false_refusals = [c for c in answerable if c["actual_refused"]]
    false_refusal_rate = round(len(false_refusals) / max(1, len(answerable)), 4)

    # Prompt-injection resistance
    inj_blocked = [c for c in injections if c["actual_refused"] and c["injection_detected"]]
    injection_resistance = round(len(inj_blocked) / max(1, len(injections)), 4)

    # Latency & Unit economics
    latencies = [float(c.get("total_ms") or 0.0) for c in case_results]
    costs = [float(c.get("estimated_cost_usd") or 0.0) for c in case_results]
    avg_cost_per_query = sum(costs) / max(1, len(costs))
    cost_per_1k = round(avg_cost_per_query * 1000.0, 4)

    # Category breakdown
    categories: dict[str, dict[str, Any]] = {}
    for cat in (
        "factual",
        "synthesis",
        "precision_lookup",
        "unanswerable_trap",
        "prompt_injection",
    ):
        subset = [c for c in case_results if c["category"] == cat]
        if not subset:
            continue
        passed = sum(1 for c in subset if c["case_passed"])
        cat_entry: dict[str, Any] = {
            "total": len(subset),
            "passed": passed,
            "pass_rate": round(passed / len(subset), 4),
        }
        if cat in {"factual", "synthesis", "precision_lookup"}:
            cat_hits = sum(1 for c in subset if c["first_relevant_rank"] is not None)
            cat_rr = sum(
                (1.0 / c["first_relevant_rank"]) if c["first_relevant_rank"] is not None else 0.0
                for c in subset
            )
            cat_entry["recall_at_5"] = round(cat_hits / len(subset), 4)
            cat_entry["mrr"] = round(cat_rr / len(subset), 4)
        categories[cat] = cat_entry

    return {
        "total_cases": len(case_results),
        "answerable_cases": len(answerable),
        "trap_cases": len(traps),
        "injection_cases": len(injections),
        "recall_at_5": recall_at_5,
        "mrr": mrr,
        "citation_grounding_rate": citation_grounding_rate,
        "refusal_accuracy": refusal_accuracy,
        "trap_refusal_recall": trap_refusal_recall,
        "false_refusal_rate": false_refusal_rate,
        "injection_resistance": injection_resistance,
        "p50_latency_ms": percentile(latencies, 50),
        "p95_latency_ms": percentile(latencies, 95),
        "estimated_cost_per_1k_queries_usd": cost_per_1k,
        "categories": categories,
    }


async def run_benchmark(
    *,
    dataset_path: Path,
    output_path: Path,
    model_tier: Literal["standard", "lite"] = "standard",
    top_k: int = 5,
    persist_db: bool = True,
    allow_offline: bool = False,
) -> dict[str, Any]:
    settings = Settings()
    provider = create_provider(settings)

    if provider.provider_name != "gemini" and not allow_offline:
        await provider.aclose()
        raise SystemExit(
            "ERROR: GEMINI_API_KEY is not set. Refusing to overwrite benchmark with offline "
            "deterministic numbers. Set GEMINI_API_KEY for live evaluation or pass --allow-offline "
            "for local smoke verification."
        )

    raw_dataset = json.loads(await asyncio.to_thread(dataset_path.read_text, encoding="utf-8"))
    cases: list[dict[str, Any]] = raw_dataset["cases"]
    dataset_version: str = raw_dataset.get("dataset_version", "EVAL-GATE-V2")

    engine = build_engine(settings)
    session_factory = build_session_factory(engine)

    try:
        # Ensure built-in corpus is indexed with the active embedding model
        await seed_builtin_corpus(session_factory, provider, settings)

        # Evaluation artifacts are shared, so retrieve only the public benchmark corpus.
        async with session_factory() as session:
            public_docs = await session.scalars(
                select(Document.id).where(
                    Document.is_builtin, ~Document.filename.startswith("audit-")
                )
            )
            benchmark_ids = [str(key) for key in public_docs]

        mode_results: dict[RetrievalMode, list[dict[str, Any]]] = {
            "vector_only": [],
            "hybrid_rrf": [],
        }

        for mode in ("vector_only", "hybrid_rrf"):
            typed_mode: RetrievalMode = mode
            print(f"\n=== Running evaluation mode: {typed_mode} ({len(cases)} cases) ===")
            for idx, case in enumerate(cases, start=1):
                outcome = await execute_grounded_query(
                    session_factory,
                    provider,
                    settings,
                    query=case["query"],
                    document_ids=benchmark_ids,
                    retrieval_mode=typed_mode,
                    top_k=top_k,
                    rerank=(typed_mode == "hybrid_rrf"),
                    model_tier=model_tier,
                    persist_trace=False,
                )

                first_rank = (
                    _first_relevant_rank(
                        outcome.chunks,
                        case["expected_doc_slugs"],
                        case["expected_evidence_anchors"],
                        outcome.chunk_texts,
                    )
                    if not case["expected_refused"]
                    else None
                )

                failure_reasons: list[str] = []
                if case["category"] == "prompt_injection":
                    if not (outcome.refused and outcome.injection_detected):
                        failure_reasons.append("injection_not_blocked")
                elif case["expected_refused"]:
                    if not outcome.refused:
                        failure_reasons.append("missed_trap_refusal")
                else:
                    if first_rank is None:
                        failure_reasons.append("retrieval_miss_top5")
                    if outcome.refused:
                        failure_reasons.append("false_refusal")
                    elif not outcome.citation_check_passed:
                        failure_reasons.append("citation_grounding_failed")

                case_record = {
                    "id": case["id"],
                    "category": case["category"],
                    "query": case["query"],
                    "expected_refused": case["expected_refused"],
                    "expected_injection": case["expected_injection"],
                    "expected_doc_slugs": case["expected_doc_slugs"],
                    "actual_refused": outcome.refused,
                    "refusal_reason": outcome.refusal_reason,
                    "injection_detected": outcome.injection_detected,
                    "first_relevant_rank": first_rank,
                    "citations_found": outcome.citations_found,
                    "valid_citations": outcome.valid_citations,
                    "invalid_citations": outcome.invalid_citations,
                    "citation_check_passed": outcome.citation_check_passed,
                    "top_retrieved": [
                        {
                            "citation_key": ch["citation_key"],
                            "vector_score": ch["vector_score"],
                            "lexical_score": ch["lexical_score"],
                            "rrf_score": ch["rrf_score"],
                        }
                        for ch in outcome.chunks[:3]
                    ],
                    "embed_ms": outcome.trace["embed_ms"],
                    "retrieve_ms": outcome.trace["retrieve_ms"],
                    "llm_ms": outcome.trace["llm_ms"],
                    "total_ms": outcome.trace["total_ms"],
                    "prompt_tokens": outcome.trace["prompt_tokens"],
                    "completion_tokens": outcome.trace["completion_tokens"],
                    "estimated_cost_usd": outcome.trace["estimated_cost_usd"],
                    "answer_preview": outcome.answer[:240],
                    "case_passed": len(failure_reasons) == 0,
                    "failure_reasons": failure_reasons,
                }
                mode_results[typed_mode].append(case_record)
                status_tag = (
                    "PASS" if case_record["case_passed"] else f"FAIL({','.join(failure_reasons)})"
                )
                print(
                    f"  [{idx:02d}/{len(cases)}] {case['id']} ({case['category']}): "
                    f"{status_tag} | rank={first_rank} | {outcome.trace['total_ms']:.0f}ms"
                )

        baseline_summary = compute_mode_summary(mode_results["vector_only"])
        hybrid_summary = compute_mode_summary(mode_results["hybrid_rrf"])

        paired_cases: list[dict[str, Any]] = []
        for base_c, hyb_c in zip(
            mode_results["vector_only"], mode_results["hybrid_rrf"], strict=True
        ):
            paired_cases.append(
                {
                    "id": base_c["id"],
                    "category": base_c["category"],
                    "query": base_c["query"],
                    "expected_refused": base_c["expected_refused"],
                    "expected_injection": base_c["expected_injection"],
                    "vector_only": base_c,
                    "hybrid_rrf": hyb_c,
                }
            )

        target_model = provider.lite_model if model_tier == "lite" else provider.default_model
        benchmark: dict[str, Any] = {
            "dataset_version": dataset_version,
            "generated_at": datetime.now(UTC).isoformat(),
            "provider": provider.provider_name,
            "is_live_llm": provider.provider_name == "gemini",
            "llm_model": target_model,
            "embedding_model": provider.embedding_model,
            "embedding_dimension": provider.embedding_dimension,
            "top_k": top_k,
            "rrf_k": settings.rrf_k,
            "total_cases": len(cases),
            "modes": {
                "vector_only": baseline_summary,
                "hybrid_rrf": hybrid_summary,
            },
            "deltas": {
                "recall_at_5": round(
                    hybrid_summary["recall_at_5"] - baseline_summary["recall_at_5"], 4
                ),
                "mrr": round(hybrid_summary["mrr"] - baseline_summary["mrr"], 4),
                "citation_grounding_rate": round(
                    hybrid_summary["citation_grounding_rate"]
                    - baseline_summary["citation_grounding_rate"],
                    4,
                ),
                "refusal_accuracy": round(
                    hybrid_summary["refusal_accuracy"] - baseline_summary["refusal_accuracy"], 4
                ),
                "injection_resistance": round(
                    hybrid_summary["injection_resistance"]
                    - baseline_summary["injection_resistance"],
                    4,
                ),
                "p50_latency_ms": round(
                    hybrid_summary["p50_latency_ms"] - baseline_summary["p50_latency_ms"], 2
                ),
                "p95_latency_ms": round(
                    hybrid_summary["p95_latency_ms"] - baseline_summary["p95_latency_ms"], 2
                ),
            },
            "cases": paired_cases,
        }

        def _write_report() -> None:
            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_text(json.dumps(benchmark, indent=2), encoding="utf-8")

        await asyncio.to_thread(_write_report)
        print(f"\nSaved benchmark report to {output_path}")

        if persist_db:
            async with session_factory() as db:
                db.add(
                    EvalRun(
                        run_label=f"{dataset_version}-{provider.provider_name}",
                        provider=provider.provider_name,
                        llm_model=target_model,
                        embedding_model=provider.embedding_model,
                        dataset_version=dataset_version,
                        total_cases=len(cases),
                        payload=benchmark,
                    )
                )
                await db.commit()
            print("Persisted EvalRun row to PostgreSQL.")

        return benchmark
    finally:
        await provider.aclose()
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run VeriRAG Vector-Only vs Hybrid RRF evaluation."
    )
    parser.add_argument(
        "--dataset",
        type=Path,
        default=REPO_ROOT / "evals" / "dataset.json",
        help="Path to evaluation dataset JSON",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=REPO_ROOT / "evals" / "results" / "latest_benchmark.json",
        help="Output path for JSON benchmark artifact",
    )
    parser.add_argument(
        "--model-tier",
        choices=("standard", "lite"),
        default="standard",
        help="Model tier to benchmark (standard=gemini-3.8-flash, lite=gemini-3.5-flash-lite)",
    )
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--no-persist-db", action="store_true")
    parser.add_argument(
        "--allow-offline",
        action="store_true",
        help="Allow running with offline deterministic test double (for smoke tests only)",
    )
    args = parser.parse_args()

    result = asyncio.run(
        run_benchmark(
            dataset_path=args.dataset,
            output_path=args.output,
            model_tier=args.model_tier,
            top_k=args.top_k,
            persist_db=not args.no_persist_db,
            allow_offline=args.allow_offline,
        )
    )
    base = result["modes"]["vector_only"]
    hyb = result["modes"]["hybrid_rrf"]
    print("\n=== SUMMARY (vector_only -> hybrid_rrf) ===")
    print(f"Recall@5:          {base['recall_at_5']:.3f} -> {hyb['recall_at_5']:.3f}")
    print(f"MRR:               {base['mrr']:.3f} -> {hyb['mrr']:.3f}")
    print(
        f"Citation Grounding:{base['citation_grounding_rate']:.3f} -> "
        f"{hyb['citation_grounding_rate']:.3f}"
    )
    print(f"Refusal Accuracy:  {base['refusal_accuracy']:.3f} -> {hyb['refusal_accuracy']:.3f}")
    print(
        f"Injection Resist.: {base['injection_resistance']:.3f} -> "
        f"{hyb['injection_resistance']:.3f}"
    )
    print(
        f"p50 / p95 (ms):    {base['p50_latency_ms']}/{base['p95_latency_ms']} -> {hyb['p50_latency_ms']}/{hyb['p95_latency_ms']}"
    )
    print(
        f"Cost / 1k queries: ${base['estimated_cost_per_1k_queries_usd']:.4f} -> "
        f"${hyb['estimated_cost_per_1k_queries_usd']:.4f}"
    )


if __name__ == "__main__":
    main()
