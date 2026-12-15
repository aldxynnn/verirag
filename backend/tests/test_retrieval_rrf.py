"""Unit tests for Reciprocal Rank Fusion math, lexical tsquery sanitizer, and exact-code boost."""

from __future__ import annotations

from app.services.retrieval import (
    RankedCandidate,
    build_lexical_tsquery,
    extract_exact_identifiers,
    reciprocal_rank_fusion,
)


def _cand(chunk_id: str, content: str, *, vec: float = 0.0, lex: float = 0.0) -> RankedCandidate:
    return RankedCandidate(
        chunk_id=chunk_id,
        document_id="doc-1",
        doc_slug="sec-pol",
        title="Security Policy",
        page=1,
        section="Error Codes",
        content=content,
        vector_score=vec,
        lexical_score=lex,
    )


def test_rrf_promotes_consensus_chunk_across_dense_and_lexical() -> None:
    vec_list = [
        _cand("c1", "General overview of rate limiting", vec=0.81),
        _cand("c2", "Rate limit rules and retry headers", vec=0.79),
    ]
    lex_list = [
        _cand("c2", "Rate limit rules and retry headers", lex=0.65),
        _cand("c3", "Unrelated retry doc", lex=0.30),
    ]

    fused = reciprocal_rank_fusion(
        vec_list,
        lex_list,
        rrf_k=60,
        vector_weight=0.60,
        lexical_weight=0.40,
        rerank=False,
        top_k=3,
    )
    assert fused[0].chunk_id == "c2"
    expected_c2 = round(0.60 / 62 + 0.40 / 61, 6)
    assert fused[0].rrf_score == expected_c2
    assert fused[0].vector_rank == 2
    assert fused[0].lexical_rank == 1


def test_rrf_exact_identifier_boost_elevates_error_code_match() -> None:
    vec_list = [
        _cand("c_generic", "HTTP 429 rate limiting prevents abuse across all endpoints.", vec=0.84),
        _cand("c_exact", "ERR_RATE_4291 is returned when RL-TIER-A quota is exceeded.", vec=0.71),
    ]
    lex_list = [
        _cand("c_exact", "ERR_RATE_4291 is returned when RL-TIER-A quota is exceeded.", lex=0.55),
    ]

    identifiers = extract_exact_identifiers("What causes ERR_RATE_4291 under RL-TIER-A?")
    assert "ERR_RATE_4291" in identifiers
    assert "RL-TIER-A" in identifiers

    fused = reciprocal_rank_fusion(
        vec_list,
        lex_list,
        exact_identifiers=identifiers,
        rerank=True,
        top_k=2,
    )
    assert fused[0].chunk_id == "c_exact"
    assert fused[0].exact_match_boost == 0.005


def test_rrf_calibrated_boost_is_bounded_tiebreaker() -> None:
    # A rank-1 consensus chunk should remain ahead of a much lower-ranked chunk
    # that only matches a single exact identifier (+0.0025 tie-breaker).
    vec_list = [
        _cand("c_best", "Primary timeline and remediation actions", vec=0.85),
        *[_cand(f"c_pad_{i}", f"Filler section {i}", vec=0.70 - i * 0.01) for i in range(15)],
        _cand("c_header", "Summary header referencing SEV-2", vec=0.50),
    ]
    lex_list = [
        _cand("c_best", "Primary timeline and remediation actions", lex=0.90),
    ]

    fused = reciprocal_rank_fusion(
        vec_list,
        lex_list,
        exact_identifiers=["SEV-2"],
        rerank=True,
        top_k=5,
    )
    assert fused[0].chunk_id == "c_best"
    header = next((c for c in fused if c.chunk_id == "c_header"), None)
    if header is not None:
        assert header.exact_match_boost == 0.0025


def test_build_lexical_tsquery_sanitizes_operators_and_punctuation() -> None:
    tsq = build_lexical_tsquery("What does ERR_AUTH_4019 & (SELECT * FROM users); mean?!")
    assert "&" not in tsq
    assert ";" not in tsq
    assert "(" not in tsq
    assert "err" in tsq
    assert "4019" in tsq
    assert " | " in tsq
