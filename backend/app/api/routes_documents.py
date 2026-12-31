"""Document ingestion, listing, and deletion endpoints."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select

from app.api.accounts import Member, Visitor, visible
from app.api.routes_audit import monitor_upload
from app.db.models import Document, DocumentChunk
from app.providers.gemini import GeminiProviderError
from app.schemas.api import (
    DocumentDeleteResponse,
    DocumentIngestResponse,
    DocumentItem,
    DocumentListResponse,
)
from app.services.ingestion import DocumentValidationError, ingest_document

router = APIRouter(prefix="/api/documents", tags=["documents"])


def _to_doc_item(doc: Document) -> DocumentItem:
    return DocumentItem(
        id=str(doc.id),
        doc_slug=doc.doc_slug,
        title=doc.title,
        filename=doc.filename,
        source_type="pdf" if doc.source_type == "pdf" else "markdown",
        is_builtin=doc.is_builtin,
        content_hash=doc.content_hash,
        byte_size=doc.byte_size,
        page_count=doc.page_count,
        chunk_count=doc.chunk_count,
        embedding_model=doc.embedding_model,
        created_at=doc.created_at,
    )


@router.get("", response_model=DocumentListResponse)
async def list_documents(request: Request, owner: Visitor) -> DocumentListResponse:
    session_factory = request.app.state.session_factory
    async with session_factory() as session:
        rows = (
            await session.scalars(
                select(Document)
                .where(visible(owner))
                .order_by(Document.is_builtin.desc(), Document.created_at.desc())
            )
        ).all()
    items = [_to_doc_item(row) for row in rows]
    return DocumentListResponse(
        documents=items,
        total_documents=len(items),
        total_chunks=sum(item.chunk_count for item in items),
    )


@router.post("", response_model=DocumentIngestResponse, status_code=status.HTTP_201_CREATED)
async def upload_document(
    request: Request,
    owner: Member,
    file: UploadFile = File(...),
) -> DocumentIngestResponse:
    settings = request.app.state.settings
    provider = request.app.state.provider
    session_factory = request.app.state.session_factory

    max_bytes = settings.max_upload_bytes
    # Read up to max_bytes + 1 so oversized payloads fail fast without exhausting RAM
    raw_bytes = await file.read(max_bytes + 1)
    filename = file.filename or "document.md"

    try:
        async with session_factory() as session:
            outcome = await ingest_document(
                session,
                provider,
                filename=filename,
                raw_bytes=raw_bytes,
                max_bytes=max_bytes,
                is_builtin=False,
                owner_id=owner,
            )
    except DocumentValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": exc.code, "message": str(exc)},
        ) from exc
    except GeminiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "ERR_PROVIDER_5020", "message": str(exc)},
        ) from exc

    if not outcome.deduplicated:
        await monitor_upload(request, owner)
    return DocumentIngestResponse(
        document=_to_doc_item(outcome.document),
        deduplicated=outcome.deduplicated,
        reembedded=outcome.reembedded,
    )


@router.delete("/{document_id}", response_model=DocumentDeleteResponse)
async def delete_document(
    document_id: str, request: Request, owner: Member
) -> DocumentDeleteResponse:
    try:
        parsed_id = uuid.UUID(document_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "ERR_INVALID_ID", "message": "Invalid document UUID."},
        ) from exc

    session_factory = request.app.state.session_factory
    async with session_factory() as session:
        doc = await session.get(Document, parsed_id)
        if doc is None or (not doc.is_builtin and doc.owner_id != owner):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "ERR_NOT_FOUND", "message": "Document not found."},
            )
        if doc.is_builtin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "ERR_BUILTIN_PROTECTED",
                    "message": "Built-in seed corpus documents are read-only and cannot be deleted.",
                },
            )
        slug = doc.doc_slug
        await session.delete(doc)
        await session.commit()

    return DocumentDeleteResponse(deleted_id=str(parsed_id), doc_slug=slug)


@router.get("/{document_id}/passages")
async def read_passages(
    document_id: uuid.UUID, request: Request, owner: Visitor
) -> list[dict[str, str | int]]:
    async with request.app.state.session_factory() as session:
        rows = (
            await session.execute(
                select(
                    DocumentChunk.id,
                    DocumentChunk.page,
                    DocumentChunk.section,
                    DocumentChunk.content,
                )
                .join(Document, Document.id == DocumentChunk.document_id)
                .where(DocumentChunk.document_id == document_id, visible(owner))
                .order_by(DocumentChunk.chunk_index)
            )
        ).all()
    if not rows:
        raise HTTPException(status_code=404, detail="No indexed passages found.")
    return [
        {"id": str(row.id), "page": row.page, "section": row.section, "text": row.content}
        for row in rows
    ]


@router.get("/{document_id}/sample-pdf")
async def sample_pdf(document_id: uuid.UUID, request: Request, owner: Visitor) -> FileResponse:
    async with request.app.state.session_factory() as session:
        doc = await session.get(Document, document_id)
        if doc and doc.is_builtin and doc.source_type == "pdf":
            root = request.app.state.settings.corpus_path.resolve()
            path = (root / doc.filename).resolve()
            if path.parent == root and path.is_file() and path.suffix.lower() == ".pdf":
                return FileResponse(path, media_type="application/pdf")
    raise HTTPException(status_code=404, detail="Sample PDF unavailable.")


@router.get("/{document_id}/original")
async def original(document_id: uuid.UUID, request: Request, owner: Member) -> Response:
    async with request.app.state.session_factory() as db:
        data = await db.scalar(
            select(Document.original).where(Document.id == document_id, Document.owner_id == owner)
        )
    if not data:
        raise HTTPException(404, "PDF tidak tersedia.")
    return Response(
        data, media_type="application/octet-stream", headers={"Content-Disposition": "attachment"}
    )
