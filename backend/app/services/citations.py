"""Deterministic inline citation extractor and grounding verifier."""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.services.retrieval import RankedCandidate

CITATION_RE = re.compile(r"\[([a-z0-9][a-z0-9_-]{1,79})\s*:\s*p\.?\s*(\d+)\]", re.IGNORECASE)


@dataclass(slots=True)
class CitationVerificationResult:
    citations_found: list[str]
    valid_citations: list[str]
    invalid_citations: list[str]
    citation_check_passed: bool


def extract_citations(text: str) -> list[str]:
    """Extract normalized unique `[doc_slug:p.X]` citation keys preserving order of appearance."""
    seen: set[str] = set()
    ordered: list[str] = []
    for match in CITATION_RE.finditer(text):
        slug = match.group(1).lower()
        page = int(match.group(2))
        key = f"{slug}:p.{page}"
        if key not in seen:
            seen.add(key)
            ordered.append(key)
    return ordered


def verify_citations(
    answer_text: str,
    retrieved_chunks: list[RankedCandidate],
    *,
    refused: bool = False,
) -> CitationVerificationResult:
    """Verify that every inline citation exists in the retrieved top-K context."""
    found = extract_citations(answer_text)
    allowed = {chunk.citation_key.lower() for chunk in retrieved_chunks}

    valid = [c for c in found if c.lower() in allowed]
    invalid = [c for c in found if c.lower() not in allowed]

    passed = len(invalid) == 0 if refused else len(valid) > 0 and len(invalid) == 0

    return CitationVerificationResult(
        citations_found=found,
        valid_citations=valid,
        invalid_citations=invalid,
        citation_check_passed=passed,
    )
