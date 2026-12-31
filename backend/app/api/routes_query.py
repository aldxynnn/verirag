"""Grounded RAG query (SSE streaming & JSON) and structured Pydantic v2 extraction routes."""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import JSONResponse, StreamingResponse

from app.api.accounts import Member
from app.api.accounts import scope as allowed_docs
from app.providers.gemini import GeminiProviderError
from app.schemas.api import ExtractRequest, ExtractResponse, QueryRequest, QueryResponse
from app.services.extraction import StructuredExtractionError, execute_structured_extraction
from app.services.query_pipeline import execute_grounded_query, stream_grounded_query

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["rag"])


@router.post("/query", response_model=None)
async def query_rag(
    body: QueryRequest, request: Request, owner: Member
) -> StreamingResponse | JSONResponse:
    settings = request.app.state.settings
    provider = request.app.state.provider
    session_factory = request.app.state.session_factory

    scope = await allowed_docs(request, owner, body.document_ids)
    if body.stream:

        async def safe_stream() -> AsyncIterator[str]:
            try:
                async for frame in stream_grounded_query(
                    session_factory,
                    provider,
                    settings,
                    document_ids=scope,
                    owner_id=owner,
                    query=body.query,
                    retrieval_mode=body.retrieval_mode,
                    top_k=body.top_k,
                    rerank=body.rerank,
                    model_tier=body.model_tier,
                ):
                    yield frame
            except GeminiProviderError as exc:
                logger.error("Gemini provider error during SSE stream", exc_info=True)
                err_payload = json.dumps(
                    {"code": "ERR_PROVIDER_5020", "message": str(exc)}, ensure_ascii=False
                )
                yield f"event: error\ndata: {err_payload}\n\n"
            except Exception:
                logger.error("Unexpected error during SSE stream", exc_info=True)
                err_payload = json.dumps(
                    {"code": "ERR_INTERNAL_5000", "message": "Internal query pipeline failure."}
                )
                yield f"event: error\ndata: {err_payload}\n\n"

        return StreamingResponse(
            safe_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    try:
        outcome = await execute_grounded_query(
            session_factory,
            provider,
            settings,
            query=body.query,
            retrieval_mode=body.retrieval_mode,
            top_k=body.top_k,
            rerank=body.rerank,
            model_tier=body.model_tier,
            document_ids=scope,
            owner_id=owner,
        )
    except GeminiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "ERR_PROVIDER_5020", "message": str(exc)},
        ) from exc

    payload = QueryResponse(
        request_id=outcome.request_id,
        answer=outcome.answer,
        retrieval_mode=outcome.retrieval_mode,
        provider=outcome.provider,
        model=outcome.model,
        refused=outcome.refused,
        refusal_reason=outcome.refusal_reason,
        injection_detected=outcome.injection_detected,
        citations_found=outcome.citations_found,
        valid_citations=outcome.valid_citations,
        invalid_citations=outcome.invalid_citations,
        citation_check_passed=outcome.citation_check_passed,
        chunks=outcome.chunks,
        trace=outcome.trace,
    )
    return JSONResponse(content=payload.model_dump())


@router.post("/extract", response_model=ExtractResponse)
async def extract_structured(
    body: ExtractRequest, request: Request, owner: Member
) -> ExtractResponse:
    settings = request.app.state.settings
    provider = request.app.state.provider
    session_factory = request.app.state.session_factory

    try:
        outcome = await execute_structured_extraction(
            session_factory,
            provider,
            settings,
            query=body.query,
            schema_name=body.schema_name,
            document_ids=await allowed_docs(request, owner),
            owner_id=owner,
            retrieval_mode=body.retrieval_mode,
            top_k=body.top_k,
            rerank=body.rerank,
            model_tier=body.model_tier,
        )
    except StructuredExtractionError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "ERR_SCHEMA_4220",
                "message": str(exc),
                "attempts": exc.attempts,
                "validation_errors": exc.errors,
            },
        ) from exc
    except GeminiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "ERR_PROVIDER_5020", "message": str(exc)},
        ) from exc

    return ExtractResponse(
        request_id=outcome.request_id,
        schema_name=outcome.schema_name,
        data=outcome.data,
        refused=outcome.refused,
        refusal_reason=outcome.refusal_reason,
        injection_detected=outcome.injection_detected,
        attempts=outcome.attempts,
        validation_errors=outcome.validation_errors,
        citations_valid=outcome.citations_valid,
        invalid_citations=outcome.invalid_citations,
        trace=outcome.trace_payload,
    )
