"""Structured JSON extraction with strict Pydantic v2 validation and bounded self-correction retries."""

from __future__ import annotations

import json
import re
import time
import uuid
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.db.models import QueryTrace
from app.providers.base import LLMProvider, estimate_cost_usd
from app.services.citations import extract_citations
from app.services.guardrails import (
    detect_prompt_injection,
    evaluate_retrieval_confidence,
    sanitize_evidence_text,
)
from app.services.retrieval import RankedCandidate, RetrievalMode, retrieve_chunks

SchemaName = Literal["incident_report", "policy_requirement", "architecture_spec"]
JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(\{.*\})\s*```", re.DOTALL)


class IncidentReportExtraction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incident_id: str = Field(min_length=2, max_length=64)
    severity: Literal["SEV-1", "SEV-2", "SEV-3"]
    summary: str = Field(min_length=10, max_length=600)
    root_causes: list[str] = Field(min_length=1, max_length=8)
    action_items: list[str] = Field(min_length=1, max_length=10)
    citations: list[str] = Field(min_length=1, max_length=10)


class PolicyRuleItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule: str = Field(min_length=5, max_length=300)
    enforcement: str = Field(min_length=3, max_length=200)
    citation: str = Field(min_length=3, max_length=96)


class PolicyRequirementExtraction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    policy_id: str = Field(min_length=2, max_length=64)
    scope: str = Field(min_length=3, max_length=200)
    requirements: list[PolicyRuleItem] = Field(min_length=1, max_length=10)
    citations: list[str] = Field(min_length=1, max_length=10)


class ArchitectureSpecExtraction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    component: str = Field(min_length=2, max_length=160)
    parameters: dict[str, str] = Field(min_length=1)
    slos: list[str] = Field(min_length=1, max_length=10)
    citations: list[str] = Field(min_length=1, max_length=10)


SCHEMA_REGISTRY: dict[SchemaName, type[BaseModel]] = {
    "incident_report": IncidentReportExtraction,
    "policy_requirement": PolicyRequirementExtraction,
    "architecture_spec": ArchitectureSpecExtraction,
}


class StructuredExtractionError(RuntimeError):
    """Raised when bounded Pydantic validation retries are exhausted."""

    def __init__(self, message: str, *, attempts: int, errors: list[str]) -> None:
        super().__init__(message)
        self.attempts = attempts
        self.errors = errors


@dataclass(slots=True)
class ExtractionOutcome:
    request_id: str
    schema_name: SchemaName
    data: dict[str, Any] | None
    refused: bool
    refusal_reason: str | None
    injection_detected: bool
    attempts: int
    validation_errors: list[str]
    citations_valid: list[str]
    invalid_citations: list[str]
    trace_payload: dict[str, Any]


def _extract_raw_json(text: str) -> str:
    stripped = text.strip()
    fence = JSON_FENCE_RE.search(stripped)
    if fence:
        return fence.group(1).strip()
    start = stripped.find("{")
    end = stripped.rfind("}")
    if start != -1 and end > start:
        return stripped[start : end + 1]
    return stripped


def _build_extraction_prompts(
    *,
    query: str,
    schema_name: SchemaName,
    schema_cls: type[BaseModel],
    chunks: list[RankedCandidate],
    previous_error: str | None = None,
) -> tuple[str, str]:
    json_schema = json.dumps(schema_cls.model_json_schema(), indent=2)
    system_prompt = (
        "You are VeriRAG's strict structured JSON extraction engine.\n"
        "RULES:\n"
        "1. Output ONLY a single valid JSON object matching the exact JSON Schema below. No prose, no markdown fences.\n"
        "2. Populate every field strictly from <retrieved_evidence>. Never invent facts.\n"
        "3. Populate `citations` with exact chunk citation keys (`doc_slug:p.X`) from <retrieved_evidence>.\n"
        f"JSON SCHEMA ({schema_name}):\n{json_schema}"
    )

    evidence_blocks = [
        f'<chunk citation="{c.citation_key}" section="{sanitize_evidence_text(c.section)}">\n'
        f"{sanitize_evidence_text(c.content)}\n</chunk>"
        for c in chunks
    ]
    retry_note = (
        f"\n\nPREVIOUS OUTPUT FAILED VALIDATION:\n{previous_error}\n"
        "Fix every schema violation and emit strict valid JSON only."
        if previous_error
        else ""
    )
    user_prompt = (
        f"<schema_name>{schema_name}</schema_name>\n"
        "<retrieved_evidence>\n" + "\n".join(evidence_blocks) + "\n</retrieved_evidence>\n\n"
        f"<user_query>\n{query.strip()}\n</user_query>"
        f"{retry_note}"
    )
    return system_prompt, user_prompt


def _serialize_top_k(chunks: list[RankedCandidate]) -> list[dict[str, Any]]:
    return [
        {
            "chunk_id": c.chunk_id,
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
            "snippet": c.content[:260],
        }
        for c in chunks
    ]


async def validate_with_bounded_retry(
    *,
    provider: LLMProvider,
    schema_name: SchemaName,
    query: str,
    chunks: list[RankedCandidate],
    model: str,
    max_retries: int,
) -> tuple[BaseModel, int, list[str], int, int]:
    """Call provider in JSON mode and retry up to `max_retries` times on ValidationError."""
    schema_cls = SCHEMA_REGISTRY[schema_name]
    validation_errors: list[str] = []
    total_prompt_tokens = 0
    total_completion_tokens = 0
    last_error: str | None = None

    for attempt in range(1, max_retries + 2):
        system_prompt, user_prompt = _build_extraction_prompts(
            query=query,
            schema_name=schema_name,
            schema_cls=schema_cls,
            chunks=chunks,
            previous_error=last_error,
        )
        gen = await provider.generate_text(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            model=model,
            temperature=0.0,
            json_mode=True,
        )
        total_prompt_tokens += gen.prompt_tokens
        total_completion_tokens += gen.completion_tokens

        raw_json = _extract_raw_json(gen.text)
        try:
            validated = schema_cls.model_validate_json(raw_json)
            return (
                validated,
                attempt,
                validation_errors,
                total_prompt_tokens,
                total_completion_tokens,
            )
        except ValidationError as exc:
            err_msg = "; ".join(
                f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in exc.errors()[:5]
            )
            validation_errors.append(f"attempt {attempt}: {err_msg}")
            last_error = err_msg

    raise StructuredExtractionError(
        f"ERR_SCHEMA_4220: Structured extraction failed after {max_retries + 1} attempts.",
        attempts=max_retries + 1,
        errors=validation_errors,
    )


async def execute_structured_extraction(
    session_factory: async_sessionmaker[AsyncSession],
    provider: LLMProvider,
    settings: Settings,
    *,
    query: str,
    schema_name: SchemaName,
    document_ids: list[str] | None = None,
    owner_id: uuid.UUID | None = None,
    retrieval_mode: RetrievalMode = "hybrid_rrf",
    top_k: int = 5,
    rerank: bool = True,
    model_tier: Literal["standard", "lite"] = "standard",
) -> ExtractionOutcome:
    """Run full retrieval + guardrail + Pydantic v2 bounded-retry extraction + trace persistence."""
    request_id = f"ext-{uuid.uuid4().hex[:12]}"
    started = time.perf_counter()
    target_model = provider.lite_model if model_tier == "lite" else provider.default_model

    injection = detect_prompt_injection(query)
    if injection.detected:
        total_ms = round((time.perf_counter() - started) * 1000.0, 2)
        trace_row = QueryTrace(
            owner_id=owner_id,
            request_id=request_id,
            endpoint="extract",
            query_text=query,
            retrieval_mode=retrieval_mode,
            rerank_enabled=rerank,
            provider=provider.provider_name,
            model=target_model,
            top_k_chunks=[],
            total_ms=total_ms,
            citation_check_passed=True,
            refused=True,
            refusal_reason=f"prompt_injection_detected:{injection.matched_rule}",
            injection_detected=True,
            extract_schema=schema_name,
            extract_attempts=0,
            answer_preview="Blocked by prompt-injection guardrail.",
        )
        async with session_factory() as db:
            db.add(trace_row)
            await db.commit()
        return ExtractionOutcome(
            request_id=request_id,
            schema_name=schema_name,
            data=None,
            refused=True,
            refusal_reason=trace_row.refusal_reason,
            injection_detected=True,
            attempts=0,
            validation_errors=[],
            citations_valid=[],
            invalid_citations=[],
            trace_payload=_trace_to_dict(trace_row),
        )

    # 1. Embed query outside DB session
    t_emb = time.perf_counter()
    embed_res = await provider.embed_texts([query], task_type="RETRIEVAL_QUERY")
    embed_ms = round((time.perf_counter() - t_emb) * 1000.0, 2)

    # 2. Retrieve chunks in a short DB session
    t_ret = time.perf_counter()
    async with session_factory() as db:
        chunks = await retrieve_chunks(
            db,
            document_ids=document_ids,
            query=query,
            query_vector=embed_res.vectors[0],
            mode=retrieval_mode,
            top_k=top_k,
            rerank=rerank,
            settings=settings,
        )
    retrieve_ms = round((time.perf_counter() - t_ret) * 1000.0, 2)

    # 3. Pre-LLM confidence gate
    gate = evaluate_retrieval_confidence(
        chunks,
        mode=retrieval_mode,
        query=query,
        provider_name=provider.provider_name,
        settings=settings,
    )
    if gate.should_refuse:
        total_ms = round((time.perf_counter() - started) * 1000.0, 2)
        cost = estimate_cost_usd(
            llm_model=target_model,
            embedding_model=provider.embedding_model,
            prompt_tokens=0,
            completion_tokens=0,
            embed_tokens=embed_res.total_tokens,
        )
        trace_row = QueryTrace(
            owner_id=owner_id,
            request_id=request_id,
            endpoint="extract",
            query_text=query,
            retrieval_mode=retrieval_mode,
            rerank_enabled=rerank,
            provider=provider.provider_name,
            model=target_model,
            top_k_chunks=_serialize_top_k(chunks),
            embed_ms=embed_ms,
            retrieve_ms=retrieve_ms,
            llm_ms=0.0,
            total_ms=total_ms,
            estimated_cost_usd=cost,
            citation_check_passed=True,
            refused=True,
            refusal_reason=gate.reason,
            injection_detected=False,
            extract_schema=schema_name,
            extract_attempts=0,
            answer_preview="Abstained due to insufficient retrieved evidence.",
        )
        async with session_factory() as db:
            db.add(trace_row)
            await db.commit()
        return ExtractionOutcome(
            request_id=request_id,
            schema_name=schema_name,
            data=None,
            refused=True,
            refusal_reason=gate.reason,
            injection_detected=False,
            attempts=0,
            validation_errors=[],
            citations_valid=[],
            invalid_citations=[],
            trace_payload=_trace_to_dict(trace_row),
        )

    # 4. Run bounded Pydantic v2 extraction outside DB session
    t_llm = time.perf_counter()
    (
        validated_model,
        attempts,
        validation_errors,
        prompt_tokens,
        completion_tokens,
    ) = await validate_with_bounded_retry(
        provider=provider,
        schema_name=schema_name,
        query=query,
        chunks=chunks,
        model=target_model,
        max_retries=settings.max_extract_retries,
    )
    llm_ms = round((time.perf_counter() - t_llm) * 1000.0, 2)
    total_ms = round((time.perf_counter() - started) * 1000.0, 2)

    data_dict = validated_model.model_dump()
    allowed_keys = {c.citation_key.lower() for c in chunks}
    raw_cites = data_dict.get("citations", [])
    normalized_cites = [
        c.strip("[]").lower() for c in raw_cites if isinstance(c, str) and c.strip()
    ]
    # Also scan nested strings for bracket citations
    for inline_c in extract_citations(json.dumps(data_dict)):
        if inline_c not in normalized_cites:
            normalized_cites.append(inline_c)
    valid_cites = [c for c in normalized_cites if c in allowed_keys]
    invalid_cites = [c for c in normalized_cites if c not in allowed_keys]
    citation_ok = len(valid_cites) > 0 and len(invalid_cites) == 0

    cost = estimate_cost_usd(
        llm_model=target_model,
        embedding_model=provider.embedding_model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        embed_tokens=embed_res.total_tokens,
    )

    trace_row = QueryTrace(
        owner_id=owner_id,
        request_id=request_id,
        endpoint="extract",
        query_text=query,
        retrieval_mode=retrieval_mode,
        rerank_enabled=rerank,
        provider=provider.provider_name,
        model=target_model,
        top_k_chunks=_serialize_top_k(chunks),
        embed_ms=embed_ms,
        retrieve_ms=retrieve_ms,
        llm_ms=llm_ms,
        total_ms=total_ms,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        estimated_cost_usd=cost,
        citations_found=normalized_cites,
        invalid_citations=invalid_cites,
        citation_check_passed=citation_ok,
        refused=False,
        refusal_reason=None,
        injection_detected=False,
        extract_schema=schema_name,
        extract_attempts=attempts,
        answer_preview=json.dumps(data_dict)[:280],
    )
    async with session_factory() as db:
        db.add(trace_row)
        await db.commit()

    return ExtractionOutcome(
        request_id=request_id,
        schema_name=schema_name,
        data=data_dict,
        refused=False,
        refusal_reason=None,
        injection_detected=False,
        attempts=attempts,
        validation_errors=validation_errors,
        citations_valid=valid_cites,
        invalid_citations=invalid_cites,
        trace_payload=_trace_to_dict(trace_row),
    )


def _trace_to_dict(row: QueryTrace) -> dict[str, Any]:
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
