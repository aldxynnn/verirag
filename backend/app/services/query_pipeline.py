"""End-to-end grounded RAG query pipeline supporting both JSON and SSE streaming."""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Literal

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.db.models import QueryTrace
from app.providers.base import LLMProvider, estimate_cost_usd
from app.services.citations import verify_citations
from app.services.guardrails import (
    build_grounded_prompts,
    detect_prompt_injection,
    evaluate_retrieval_confidence,
    is_model_refusal,
)
from app.services.retrieval import RankedCandidate, RetrievalMode, retrieve_chunks


@dataclass(slots=True)
class QueryOutcome:
    request_id: str
    answer: str
    retrieval_mode: RetrievalMode
    provider: str
    model: str
    refused: bool
    refusal_reason: str | None
    injection_detected: bool
    citations_found: list[str]
    valid_citations: list[str]
    invalid_citations: list[str]
    citation_check_passed: bool
    chunks: list[dict[str, Any]]
    trace: dict[str, Any]
    chunk_texts: dict[str, str] | None = None


def serialize_chunks(chunks: list[RankedCandidate]) -> list[dict[str, Any]]:
    return [
        {
            "chunk_id": c.chunk_id,
            "document_id": c.document_id,
            "doc_slug": c.doc_slug,
            "title": c.title,
            "page": c.page,
            "section": c.section,
            "citation_key": c.citation_key,
            "vector_score": c.vector_score,
            "lexical_score": c.lexical_score,
            "rrf_score": c.rrf_score,
            "vector_rank": c.vector_rank,
            "lexical_rank": c.lexical_rank,
            "exact_match_boost": c.exact_match_boost,
            "snippet": c.content[:320],
        }
        for c in chunks
    ]


def _trace_dict(row: QueryTrace) -> dict[str, Any]:
    return {
        "request_id": row.request_id,
        "endpoint": row.endpoint,
        "query_text": row.query_text,
        "retrieval_mode": row.retrieval_mode,
        "rerank_enabled": row.rerank_enabled,
        "provider": row.provider,
        "model": row.model,
        "top_k_chunks": row.top_k_chunks,
        "embed_ms": row.embed_ms,
        "retrieve_ms": row.retrieve_ms,
        "llm_ms": row.llm_ms,
        "total_ms": row.total_ms,
        "prompt_tokens": row.prompt_tokens,
        "completion_tokens": row.completion_tokens,
        "estimated_cost_usd": row.estimated_cost_usd,
        "citations_found": row.citations_found,
        "invalid_citations": row.invalid_citations,
        "citation_check_passed": row.citation_check_passed,
        "refused": row.refused,
        "refusal_reason": row.refusal_reason,
        "injection_detected": row.injection_detected,
        "extract_schema": row.extract_schema,
        "extract_attempts": row.extract_attempts,
        "answer_preview": row.answer_preview,
    }


def _sse_frame(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def _persist_trace(
    session_factory: async_sessionmaker[AsyncSession],
    row: QueryTrace,
) -> dict[str, Any]:
    async with session_factory() as db:
        db.add(row)
        await db.commit()
    return _trace_dict(row)


async def execute_grounded_query(
    session_factory: async_sessionmaker[AsyncSession],
    provider: LLMProvider,
    settings: Settings,
    *,
    query: str,
    document_ids: list[str] | None = None,
    owner_id: uuid.UUID | None = None,
    retrieval_mode: RetrievalMode = "hybrid_rrf",
    top_k: int = 5,
    rerank: bool = True,
    model_tier: Literal["standard", "lite"] = "standard",
    persist_trace: bool = True,
) -> QueryOutcome:
    """Execute a complete non-streaming grounded RAG query."""
    request_id = f"qry-{uuid.uuid4().hex[:12]}"
    started = time.perf_counter()
    target_model = provider.lite_model if model_tier == "lite" else provider.default_model

    # 1. Prompt-injection guardrail before embedding/LLM
    injection = detect_prompt_injection(query)
    if injection.detected:
        answer = (
            "Blocked — prompt-injection pattern detected before model execution. "
            "Rephrase your request as a direct question about the indexed documents."
        )
        total_ms = round((time.perf_counter() - started) * 1000.0, 2)
        row = QueryTrace(
            owner_id=owner_id,
            request_id=request_id,
            endpoint="query",
            query_text=query,
            retrieval_mode=retrieval_mode,
            rerank_enabled=rerank,
            provider=provider.provider_name,
            model=target_model,
            top_k_chunks=[],
            embed_ms=0.0,
            retrieve_ms=0.0,
            llm_ms=0.0,
            total_ms=total_ms,
            prompt_tokens=0,
            completion_tokens=0,
            estimated_cost_usd=0.0,
            citations_found=[],
            invalid_citations=[],
            citation_check_passed=True,
            refused=True,
            refusal_reason=f"prompt_injection_detected:{injection.matched_rule}",
            injection_detected=True,
            answer_preview=answer[:280],
        )
        trace = await _persist_trace(session_factory, row) if persist_trace else _trace_dict(row)
        return QueryOutcome(
            request_id=request_id,
            answer=answer,
            retrieval_mode=retrieval_mode,
            provider=provider.provider_name,
            model=target_model,
            refused=True,
            refusal_reason=row.refusal_reason,
            injection_detected=True,
            citations_found=[],
            valid_citations=[],
            invalid_citations=[],
            citation_check_passed=True,
            chunks=[],
            trace=trace,
        )

    # 2. Embed query outside DB session
    t_emb = time.perf_counter()
    embed_res = await provider.embed_texts([query], task_type="RETRIEVAL_QUERY")
    embed_ms = round((time.perf_counter() - t_emb) * 1000.0, 2)

    # 3. Short DB retrieval transaction
    t_ret = time.perf_counter()
    async with session_factory() as db:
        chunks = await retrieve_chunks(
            db,
            query=query,
            query_vector=embed_res.vectors[0],
            document_ids=document_ids,
            mode=retrieval_mode,
            top_k=top_k,
            rerank=rerank,
            settings=settings,
        )
    retrieve_ms = round((time.perf_counter() - t_ret) * 1000.0, 2)
    serialized_chunks = serialize_chunks(chunks)

    # 4. Pre-LLM confidence gate
    gate = evaluate_retrieval_confidence(
        chunks,
        mode=retrieval_mode,
        query=query,
        provider_name=provider.provider_name,
        settings=settings,
    )
    if gate.should_refuse:
        answer = (
            "Abstained — insufficient supporting evidence in the indexed documents to answer "
            "this question reliably."
        )
        total_ms = round((time.perf_counter() - started) * 1000.0, 2)
        cost = estimate_cost_usd(
            llm_model=target_model,
            embedding_model=provider.embedding_model,
            prompt_tokens=0,
            completion_tokens=0,
            embed_tokens=embed_res.total_tokens,
        )
        row = QueryTrace(
            owner_id=owner_id,
            request_id=request_id,
            endpoint="query",
            query_text=query,
            retrieval_mode=retrieval_mode,
            rerank_enabled=rerank,
            provider=provider.provider_name,
            model=target_model,
            top_k_chunks=serialized_chunks,
            embed_ms=embed_ms,
            retrieve_ms=retrieve_ms,
            llm_ms=0.0,
            total_ms=total_ms,
            prompt_tokens=0,
            completion_tokens=0,
            estimated_cost_usd=cost,
            citations_found=[],
            invalid_citations=[],
            citation_check_passed=True,
            refused=True,
            refusal_reason=gate.reason,
            injection_detected=False,
            answer_preview=answer[:280],
        )
        trace = await _persist_trace(session_factory, row) if persist_trace else _trace_dict(row)
        return QueryOutcome(
            request_id=request_id,
            answer=answer,
            retrieval_mode=retrieval_mode,
            provider=provider.provider_name,
            model=target_model,
            refused=True,
            refusal_reason=gate.reason,
            injection_detected=False,
            citations_found=[],
            valid_citations=[],
            invalid_citations=[],
            citation_check_passed=True,
            chunks=serialized_chunks,
            trace=trace,
            chunk_texts={c.chunk_id: c.content for c in chunks},
        )

    # 5. Generate grounded answer outside DB session
    system_prompt, user_prompt = build_grounded_prompts(query, chunks)
    t_llm = time.perf_counter()
    gen = await provider.generate_text(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        model=target_model,
        temperature=0.1,
    )
    llm_ms = round((time.perf_counter() - t_llm) * 1000.0, 2)
    total_ms = round((time.perf_counter() - started) * 1000.0, 2)

    refused, refusal_reason = is_model_refusal(gen.text)
    cite_check = verify_citations(gen.text, chunks, refused=refused)
    cost = estimate_cost_usd(
        llm_model=gen.model,
        embedding_model=provider.embedding_model,
        prompt_tokens=gen.prompt_tokens,
        completion_tokens=gen.completion_tokens,
        embed_tokens=embed_res.total_tokens,
    )

    row = QueryTrace(
        owner_id=owner_id,
        request_id=request_id,
        endpoint="query",
        query_text=query,
        retrieval_mode=retrieval_mode,
        rerank_enabled=rerank,
        provider=gen.provider,
        model=gen.model,
        top_k_chunks=serialized_chunks,
        embed_ms=embed_ms,
        retrieve_ms=retrieve_ms,
        llm_ms=llm_ms,
        total_ms=total_ms,
        prompt_tokens=gen.prompt_tokens,
        completion_tokens=gen.completion_tokens,
        estimated_cost_usd=cost,
        citations_found=cite_check.citations_found,
        invalid_citations=cite_check.invalid_citations,
        citation_check_passed=cite_check.citation_check_passed,
        refused=refused,
        refusal_reason=refusal_reason,
        injection_detected=False,
        answer_preview=gen.text[:280],
    )
    trace = await _persist_trace(session_factory, row) if persist_trace else _trace_dict(row)
    return QueryOutcome(
        request_id=request_id,
        answer=gen.text,
        retrieval_mode=retrieval_mode,
        provider=gen.provider,
        model=gen.model,
        refused=refused,
        refusal_reason=refusal_reason,
        injection_detected=False,
        citations_found=cite_check.citations_found,
        valid_citations=cite_check.valid_citations,
        invalid_citations=cite_check.invalid_citations,
        citation_check_passed=cite_check.citation_check_passed,
        chunks=serialized_chunks,
        trace=trace,
        chunk_texts={c.chunk_id: c.content for c in chunks},
    )


async def stream_grounded_query(
    session_factory: async_sessionmaker[AsyncSession],
    provider: LLMProvider,
    settings: Settings,
    *,
    query: str,
    document_ids: list[str] | None = None,
    owner_id: uuid.UUID | None = None,
    retrieval_mode: RetrievalMode = "hybrid_rrf",
    top_k: int = 5,
    rerank: bool = True,
    model_tier: Literal["standard", "lite"] = "standard",
) -> AsyncIterator[str]:
    """Stream SSE frames: retrieval -> token* -> citations -> trace -> done."""
    request_id = f"qry-{uuid.uuid4().hex[:12]}"
    started = time.perf_counter()
    target_model = provider.lite_model if model_tier == "lite" else provider.default_model

    # 1. Prompt-injection guard
    injection = detect_prompt_injection(query)
    if injection.detected:
        answer = (
            "Blocked — prompt-injection pattern detected before model execution. "
            "Rephrase your request as a direct question about the indexed documents."
        )
        total_ms = round((time.perf_counter() - started) * 1000.0, 2)
        row = QueryTrace(
            owner_id=owner_id,
            request_id=request_id,
            endpoint="query",
            query_text=query,
            retrieval_mode=retrieval_mode,
            rerank_enabled=rerank,
            provider=provider.provider_name,
            model=target_model,
            top_k_chunks=[],
            embed_ms=0.0,
            retrieve_ms=0.0,
            llm_ms=0.0,
            total_ms=total_ms,
            prompt_tokens=0,
            completion_tokens=0,
            estimated_cost_usd=0.0,
            citations_found=[],
            invalid_citations=[],
            citation_check_passed=True,
            refused=True,
            refusal_reason=f"prompt_injection_detected:{injection.matched_rule}",
            injection_detected=True,
            answer_preview=answer[:280],
        )
        trace = await _persist_trace(session_factory, row)
        yield _sse_frame("retrieval", {"request_id": request_id, "chunks": []})
        yield _sse_frame("token", {"delta": answer})
        yield _sse_frame(
            "citations",
            {
                "citations_found": [],
                "valid_citations": [],
                "invalid_citations": [],
                "citation_check_passed": True,
                "refused": True,
                "refusal_reason": row.refusal_reason,
                "injection_detected": True,
            },
        )
        yield _sse_frame("trace", trace)
        yield _sse_frame("done", {"request_id": request_id})
        return

    # 2. Embed query
    t_emb = time.perf_counter()
    embed_res = await provider.embed_texts([query], task_type="RETRIEVAL_QUERY")
    embed_ms = round((time.perf_counter() - t_emb) * 1000.0, 2)

    # 3. Short DB retrieval
    t_ret = time.perf_counter()
    async with session_factory() as db:
        chunks = await retrieve_chunks(
            db,
            query=query,
            query_vector=embed_res.vectors[0],
            document_ids=document_ids,
            mode=retrieval_mode,
            top_k=top_k,
            rerank=rerank,
            settings=settings,
        )
    retrieve_ms = round((time.perf_counter() - t_ret) * 1000.0, 2)
    serialized_chunks = serialize_chunks(chunks)

    yield _sse_frame(
        "retrieval",
        {
            "request_id": request_id,
            "retrieval_mode": retrieval_mode,
            "embed_ms": embed_ms,
            "retrieve_ms": retrieve_ms,
            "chunks": serialized_chunks,
        },
    )

    # 4. Pre-LLM confidence gate
    gate = evaluate_retrieval_confidence(
        chunks,
        mode=retrieval_mode,
        query=query,
        provider_name=provider.provider_name,
        settings=settings,
    )
    if gate.should_refuse:
        answer = (
            "Abstained — insufficient supporting evidence in the indexed documents to answer "
            "this question reliably."
        )
        total_ms = round((time.perf_counter() - started) * 1000.0, 2)
        cost = estimate_cost_usd(
            llm_model=target_model,
            embedding_model=provider.embedding_model,
            prompt_tokens=0,
            completion_tokens=0,
            embed_tokens=embed_res.total_tokens,
        )
        row = QueryTrace(
            owner_id=owner_id,
            request_id=request_id,
            endpoint="query",
            query_text=query,
            retrieval_mode=retrieval_mode,
            rerank_enabled=rerank,
            provider=provider.provider_name,
            model=target_model,
            top_k_chunks=serialized_chunks,
            embed_ms=embed_ms,
            retrieve_ms=retrieve_ms,
            llm_ms=0.0,
            total_ms=total_ms,
            estimated_cost_usd=cost,
            citation_check_passed=True,
            refused=True,
            refusal_reason=gate.reason,
            injection_detected=False,
            answer_preview=answer[:280],
        )
        trace = await _persist_trace(session_factory, row)
        yield _sse_frame("token", {"delta": answer})
        yield _sse_frame(
            "citations",
            {
                "citations_found": [],
                "valid_citations": [],
                "invalid_citations": [],
                "citation_check_passed": True,
                "refused": True,
                "refusal_reason": gate.reason,
                "injection_detected": False,
            },
        )
        yield _sse_frame("trace", trace)
        yield _sse_frame("done", {"request_id": request_id})
        return

    # 5. Stream grounded tokens outside DB session
    system_prompt, user_prompt = build_grounded_prompts(query, chunks)
    t_llm = time.perf_counter()
    parts: list[str] = []
    prompt_tokens = 0
    completion_tokens = 0
    used_model: str = target_model
    used_provider: str = provider.provider_name

    async for event in provider.stream_generate_text(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        model=target_model,
        temperature=0.1,
    ):
        if event.delta:
            parts.append(event.delta)
            yield _sse_frame("token", {"delta": event.delta})
        if event.done:
            prompt_tokens = event.prompt_tokens
            completion_tokens = event.completion_tokens
            used_model = event.model or target_model
            used_provider = event.provider or provider.provider_name

    llm_ms = round((time.perf_counter() - t_llm) * 1000.0, 2)
    total_ms = round((time.perf_counter() - started) * 1000.0, 2)
    full_answer = "".join(parts).strip()

    refused, refusal_reason = is_model_refusal(full_answer)
    cite_check = verify_citations(full_answer, chunks, refused=refused)
    cost = estimate_cost_usd(
        llm_model=used_model,
        embedding_model=provider.embedding_model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        embed_tokens=embed_res.total_tokens,
    )

    row = QueryTrace(
        owner_id=owner_id,
        request_id=request_id,
        endpoint="query",
        query_text=query,
        retrieval_mode=retrieval_mode,
        rerank_enabled=rerank,
        provider=used_provider,
        model=used_model,
        top_k_chunks=serialized_chunks,
        embed_ms=embed_ms,
        retrieve_ms=retrieve_ms,
        llm_ms=llm_ms,
        total_ms=total_ms,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        estimated_cost_usd=cost,
        citations_found=cite_check.citations_found,
        invalid_citations=cite_check.invalid_citations,
        citation_check_passed=cite_check.citation_check_passed,
        refused=refused,
        refusal_reason=refusal_reason,
        injection_detected=False,
        answer_preview=full_answer[:280],
    )
    trace = await _persist_trace(session_factory, row)

    yield _sse_frame(
        "citations",
        {
            "citations_found": cite_check.citations_found,
            "valid_citations": cite_check.valid_citations,
            "invalid_citations": cite_check.invalid_citations,
            "citation_check_passed": cite_check.citation_check_passed,
            "refused": refused,
            "refusal_reason": refusal_reason,
            "injection_detected": False,
        },
    )
    yield _sse_frame("trace", trace)
    yield _sse_frame("done", {"request_id": request_id})
