"""Hybrid retrieval (pgvector cosine + PostgreSQL ts_rank_cd via Reciprocal Rank Fusion)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings

RetrievalMode = Literal["vector_only", "hybrid_rrf"]

LEXICAL_TOKEN_RE = re.compile(r"[A-Za-z0-9]+")
EXACT_IDENTIFIER_RE = re.compile(
    r"\b(?:[A-Z]{2,}[A-Z0-9_-]*\d+[A-Z0-9_-]*|SQLSTATE\s+\d{5}|RL-TIER-[A-Z]|SEV-[123]|AI-\d+)\b",
    re.IGNORECASE,
)
STOPWORDS: frozenset[str] = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "can",
        "do",
        "does",
        "for",
        "from",
        "has",
        "have",
        "how",
        "i",
        "in",
        "is",
        "it",
        "its",
        "me",
        "of",
        "on",
        "or",
        "our",
        "should",
        "tell",
        "that",
        "the",
        "their",
        "them",
        "this",
        "to",
        "under",
        "was",
        "we",
        "were",
        "what",
        "when",
        "where",
        "which",
        "who",
        "why",
        "will",
        "with",
        "would",
        "you",
        "your",
    }
)


@dataclass(slots=True)
class RankedCandidate:
    chunk_id: str
    document_id: str
    doc_slug: str
    title: str
    page: int
    section: str
    content: str
    vector_score: float = 0.0
    lexical_score: float = 0.0
    rrf_score: float = 0.0
    vector_rank: int | None = None
    lexical_rank: int | None = None
    exact_match_boost: float = 0.0

    @property
    def citation_key(self) -> str:
        return f"{self.doc_slug}:p.{self.page}"


def build_lexical_tsquery(query: str) -> str:
    """Build a sanitized OR-joined PostgreSQL tsquery string from natural language + code tokens.

    Using OR across meaningful content tokens avoids the classic websearch_to_tsquery
    all-terms-AND cliff while letting `ts_rank_cd` reward multi-term co-occurrence and
    section-heading weight 'A'. Strictly strips punctuation so `to_tsquery` never errors.
    """
    raw_tokens = LEXICAL_TOKEN_RE.findall(query.lower())
    seen: set[str] = set()
    selected: list[str] = []
    for tok in raw_tokens:
        if len(tok) < 2 and not tok.isdigit():
            continue
        if tok in STOPWORDS:
            continue
        if tok not in seen:
            seen.add(tok)
            selected.append(tok)
        if len(selected) >= 24:
            break
    return " | ".join(selected)


def extract_exact_identifiers(query: str) -> list[str]:
    """Extract technical codes/identifiers (ERR_AUTH_4019, PGV-204, SEV-1, RL-TIER-A, 53300)."""
    matches: list[str] = []
    seen: set[str] = set()
    for match in EXACT_IDENTIFIER_RE.finditer(query):
        token = match.group(0).strip()
        key = token.lower()
        if key not in seen:
            seen.add(key)
            matches.append(token)
    return matches


def reciprocal_rank_fusion(
    vector_candidates: list[RankedCandidate],
    lexical_candidates: list[RankedCandidate],
    *,
    rrf_k: int = 60,
    vector_weight: float = 0.60,
    lexical_weight: float = 0.40,
    exact_identifiers: list[str] | None = None,
    rerank: bool = True,
    top_k: int = 5,
) -> list[RankedCandidate]:
    """Combine dense vector and lexical ranked lists via Reciprocal Rank Fusion (RRF).

    Pure function separated from SQL execution for deterministic unit testing.
    """
    merged: dict[str, RankedCandidate] = {}

    for rank_idx, cand in enumerate(vector_candidates, start=1):
        entry = merged.get(cand.chunk_id)
        if entry is None:
            entry = RankedCandidate(
                chunk_id=cand.chunk_id,
                document_id=cand.document_id,
                doc_slug=cand.doc_slug,
                title=cand.title,
                page=cand.page,
                section=cand.section,
                content=cand.content,
            )
            merged[cand.chunk_id] = entry
        entry.vector_score = cand.vector_score
        entry.vector_rank = rank_idx
        entry.rrf_score += vector_weight / (rrf_k + rank_idx)

    for rank_idx, cand in enumerate(lexical_candidates, start=1):
        entry = merged.get(cand.chunk_id)
        if entry is None:
            entry = RankedCandidate(
                chunk_id=cand.chunk_id,
                document_id=cand.document_id,
                doc_slug=cand.doc_slug,
                title=cand.title,
                page=cand.page,
                section=cand.section,
                content=cand.content,
            )
            merged[cand.chunk_id] = entry
        entry.lexical_score = cand.lexical_score
        entry.lexical_rank = rank_idx
        entry.rrf_score += lexical_weight / (rrf_k + rank_idx)

    identifiers = exact_identifiers or []
    if rerank and identifiers:
        for entry in merged.values():
            haystack = f"{entry.section}\n{entry.content}".lower()
            matched_count = sum(1 for ident in identifiers if ident.lower() in haystack)
            if matched_count > 0:
                boost = 0.0025 * min(matched_count, 3)
                entry.exact_match_boost = round(boost, 6)
                entry.rrf_score += boost

    ranked = sorted(
        merged.values(),
        key=lambda item: (item.rrf_score, item.vector_score, item.lexical_score, item.chunk_id),
        reverse=True,
    )
    for item in ranked:
        item.vector_score = round(item.vector_score, 6)
        item.lexical_score = round(item.lexical_score, 6)
        item.rrf_score = round(item.rrf_score, 6)
    return ranked[:top_k]


def _vector_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{v:.8f}" for v in vec) + "]"


async def _fetch_vector_candidates(
    session: AsyncSession,
    query_vector: list[float],
    *,
    limit: int,
    document_ids: list[str] | None = None,
    ef_search: int = 40,
) -> list[RankedCandidate]:
    await session.execute(text(f"SET LOCAL hnsw.ef_search = {int(ef_search)}"))
    sql = text(
        """
        SELECT
            id::text AS chunk_id,
            document_id::text AS document_id,
            doc_slug,
            title,
            page,
            section,
            content,
            GREATEST(0.0, 1.0 - (embedding <=> CAST(:query_vec AS vector))) AS vector_score
        FROM document_chunks
        WHERE (CAST(:scope AS uuid[]) IS NULL OR document_id = ANY(CAST(:scope AS uuid[])))
        ORDER BY embedding <=> CAST(:query_vec AS vector) ASC
        LIMIT :limit
        """
    )
    result = await session.execute(
        sql, {"query_vec": _vector_literal(query_vector), "limit": limit, "scope": document_ids}
    )
    candidates: list[RankedCandidate] = []
    for idx, row in enumerate(result.mappings(), start=1):
        candidates.append(
            RankedCandidate(
                chunk_id=str(row["chunk_id"]),
                document_id=str(row["document_id"]),
                doc_slug=str(row["doc_slug"]),
                title=str(row["title"]),
                page=int(row["page"]),
                section=str(row["section"]),
                content=str(row["content"]),
                vector_score=round(float(row["vector_score"]), 6),
                vector_rank=idx,
            )
        )
    return candidates


async def _fetch_lexical_candidates(
    session: AsyncSession,
    query: str,
    *,
    limit: int,
    document_ids: list[str] | None = None,
) -> list[RankedCandidate]:
    tsq = build_lexical_tsquery(query)
    if not tsq:
        return []
    sql = text(
        """
        SELECT
            id::text AS chunk_id,
            document_id::text AS document_id,
            doc_slug,
            title,
            page,
            section,
            content,
            ts_rank_cd(search_vector, to_tsquery('english', :tsq), 32) AS lexical_score
        FROM document_chunks
        WHERE search_vector @@ to_tsquery('english', :tsq)
          AND (CAST(:scope AS uuid[]) IS NULL OR document_id = ANY(CAST(:scope AS uuid[])))
        ORDER BY lexical_score DESC, id ASC
        LIMIT :limit
        """
    )
    result = await session.execute(sql, {"tsq": tsq, "limit": limit, "scope": document_ids})
    candidates: list[RankedCandidate] = []
    for idx, row in enumerate(result.mappings(), start=1):
        candidates.append(
            RankedCandidate(
                chunk_id=str(row["chunk_id"]),
                document_id=str(row["document_id"]),
                doc_slug=str(row["doc_slug"]),
                title=str(row["title"]),
                page=int(row["page"]),
                section=str(row["section"]),
                content=str(row["content"]),
                lexical_score=round(float(row["lexical_score"]), 6),
                lexical_rank=idx,
            )
        )
    return candidates


async def retrieve_chunks(
    session: AsyncSession,
    *,
    query: str,
    query_vector: list[float],
    mode: RetrievalMode,
    top_k: int,
    rerank: bool,
    settings: Settings,
    document_ids: list[str] | None = None,
) -> list[RankedCandidate]:
    """Execute either `vector_only` or `hybrid_rrf` retrieval against PostgreSQL + pgvector."""
    if mode == "vector_only":
        candidates = await _fetch_vector_candidates(
            session, query_vector, limit=top_k, document_ids=document_ids
        )
        for item in candidates:
            item.rrf_score = item.vector_score
        return candidates

    pool_limit = max(top_k * 4, settings.retrieval_candidate_limit)
    vec_candidates = await _fetch_vector_candidates(
        session, query_vector, limit=pool_limit, document_ids=document_ids
    )
    lex_candidates = await _fetch_lexical_candidates(
        session, query, limit=pool_limit, document_ids=document_ids
    )
    identifiers = extract_exact_identifiers(query)

    return reciprocal_rank_fusion(
        vec_candidates,
        lex_candidates,
        rrf_k=settings.rrf_k,
        vector_weight=settings.rrf_vector_weight,
        lexical_weight=settings.rrf_lexical_weight,
        exact_identifiers=identifiers,
        rerank=rerank,
        top_k=top_k,
    )
