"""Per-request trace observability endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request, status
from sqlalchemy import case, func, select

from app.api.accounts import Member
from app.db.models import QueryTrace
from app.schemas.api import TraceItem, TraceListResponse

router = APIRouter(prefix="/api/traces", tags=["traces"])


def _to_trace_item(row: QueryTrace) -> TraceItem:
    return TraceItem(
        request_id=row.request_id,
        endpoint=row.endpoint,
        query_text=row.query_text,
        retrieval_mode=row.retrieval_mode,
        rerank_enabled=row.rerank_enabled,
        provider=row.provider,
        model=row.model,
        top_k_chunks=row.top_k_chunks,
        embed_ms=row.embed_ms,
        retrieve_ms=row.retrieve_ms,
        llm_ms=row.llm_ms,
        total_ms=row.total_ms,
        prompt_tokens=row.prompt_tokens,
        completion_tokens=row.completion_tokens,
        estimated_cost_usd=row.estimated_cost_usd,
        citations_found=row.citations_found,
        invalid_citations=row.invalid_citations,
        citation_check_passed=row.citation_check_passed,
        refused=row.refused,
        refusal_reason=row.refusal_reason,
        injection_detected=row.injection_detected,
        extract_schema=row.extract_schema,
        extract_attempts=row.extract_attempts,
        answer_preview=row.answer_preview,
        created_at=row.created_at,
    )


@router.get("", response_model=TraceListResponse)
async def list_traces(
    request: Request,
    owner: Member,
    limit: int = Query(default=25, ge=1, le=50),
) -> TraceListResponse:
    session_factory = request.app.state.session_factory
    async with session_factory() as session:
        rows = (
            await session.scalars(
                select(QueryTrace)
                .where(QueryTrace.owner_id == owner)
                .order_by(QueryTrace.created_at.desc())
                .limit(limit)
            )
        ).all()
        agg = (
            await session.execute(
                select(
                    func.count(QueryTrace.id),
                    func.coalesce(func.sum(case((QueryTrace.refused.is_(True), 1), else_=0)), 0),
                    func.coalesce(
                        func.sum(case((QueryTrace.injection_detected.is_(True), 1), else_=0)), 0
                    ),
                    func.coalesce(func.avg(QueryTrace.total_ms), 0.0),
                ).where(QueryTrace.owner_id == owner)
            )
        ).one()

    return TraceListResponse(
        traces=[_to_trace_item(r) for r in rows],
        total_count=int(agg[0] or 0),
        refusal_count=int(agg[1] or 0),
        injection_count=int(agg[2] or 0),
        avg_total_ms=round(float(agg[3] or 0.0), 2),
    )


@router.get("/{request_id}", response_model=TraceItem)
async def get_trace(request_id: str, request: Request, owner: Member) -> TraceItem:
    session_factory = request.app.state.session_factory
    async with session_factory() as session:
        row = await session.scalar(
            select(QueryTrace)
            .where(QueryTrace.owner_id == owner)
            .where(QueryTrace.request_id == request_id)
        )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ERR_TRACE_NOT_FOUND", "message": "Trace record not found."},
        )
    return _to_trace_item(row)
