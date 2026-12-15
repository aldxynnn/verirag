"""Deterministic inline citation extractor and grounding verifier."""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.services.retrieval import RankedCandidate

BRACKET_GROUP_RE = re.compile(r"\[([^\[\]\n]+)\]")
SINGLE_CITATION_RE = re.compile(r"^([a-z0-9][a-z0-9_-]{1,79})\s*:\s*p\.?\s*(\d+)$", re.IGNORECASE)
SAME_DOC_PAGE_RE = re.compile(r"^p\.?\s*(\d+)$", re.IGNORECASE)
CITATION_SPLIT_RE = re.compile(r"\s*[,;]\s*")


@dataclass(slots=True)
class CitationVerificationResult:
    citations_found: list[str]
    valid_citations: list[str]
    invalid_citations: list[str]
    citation_check_passed: bool


def _parse_bracket_citations(inner: str) -> list[str]:
    """Parse single or grouped citation tokens inside `[...]` if every token is a citation."""
    stripped = inner.strip()
    if not stripped:
        return []
    parts = CITATION_SPLIT_RE.split(stripped)
    keys: list[str] = []
    last_slug: str | None = None
    for part in parts:
        full_match = SINGLE_CITATION_RE.match(part)
        if full_match is not None:
            slug = full_match.group(1).lower()
            page = int(full_match.group(2))
            last_slug = slug
            keys.append(f"{slug}:p.{page}")
            continue
        if last_slug is not None:
            page_match = SAME_DOC_PAGE_RE.match(part)
            if page_match is not None:
                page = int(page_match.group(1))
                keys.append(f"{last_slug}:p.{page}")
                continue
        return []
    return keys


def extract_citations(text: str) -> list[str]:
    """Extract normalized unique `[doc_slug:p.X]` citation keys (single or grouped) in order."""
    seen: set[str] = set()
    ordered: list[str] = []
    for match in BRACKET_GROUP_RE.finditer(text):
        for key in _parse_bracket_citations(match.group(1)):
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
