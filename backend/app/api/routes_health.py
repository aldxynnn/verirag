"""Health check route verifying PostgreSQL connectivity, pgvector extension, and corpus stats."""

from __future__ import annotations

import time

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, text

from app.db.models import Document, DocumentChunk
from app.schemas.api import HealthResponse

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def health_check(request: Request) -> JSONResponse:
    settings = request.app.state.settings
    provider = request.app.state.provider
    session_factory = request.app.state.session_factory

    pg_connected = False
    pg_latency_ms = 0.0
    pgvector_enabled = False
    pgvector_version: str | None = None
    doc_count = 0
    chunk_count = 0

    started = time.perf_counter()
    try:
        async with session_factory() as session:
            await session.execute(text("SELECT 1"))
            pg_connected = True
            pg_latency_ms = round((time.perf_counter() - started) * 1000.0, 2)

            ext_row = (
                await session.execute(
                    text("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
                )
            ).first()
            if ext_row is not None:
                pgvector_enabled = True
                pgvector_version = str(ext_row[0])

            doc_count = int(
                (await session.scalar(select(func.count(Document.id)).where(Document.is_builtin)))
                or 0
            )
            chunk_count = int(
                (
                    await session.scalar(
                        select(func.count(DocumentChunk.id))
                        .join(Document)
                        .where(Document.is_builtin)
                    )
                )
                or 0
            )
    except Exception:
        pg_latency_ms = round((time.perf_counter() - started) * 1000.0, 2)

    healthy = pg_connected and pgvector_enabled
    payload = HealthResponse(
        status="ok" if healthy else "degraded",
        postgres_connected=pg_connected,
        postgres_latency_ms=pg_latency_ms,
        pgvector_enabled=pgvector_enabled,
        pgvector_version=pgvector_version,
        documents_count=doc_count,
        chunks_count=chunk_count,
        provider=provider.provider_name,
        llm_model=provider.default_model,
        lite_model=provider.lite_model,
        embedding_model=provider.embedding_model,
        embedding_dimension=provider.embedding_dimension,
        openapi_enabled=settings.openapi_enabled,
    )
    return JSONResponse(status_code=200 if healthy else 503, content=payload.model_dump())
