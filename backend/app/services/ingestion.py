"""Document validation, structure-aware parsing/chunking, and idempotent pgvector ingestion."""

from __future__ import annotations

import hashlib
import io
import logging
import re
import unicodedata
import uuid
from dataclasses import dataclass
from typing import Literal

from pypdf import PdfReader
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Document, DocumentChunk
from app.providers.base import LLMProvider, estimate_tokens

logger = logging.getLogger(__name__)

SourceType = Literal["pdf", "markdown"]

PDF_MAGIC = b"%PDF-"
DISALLOWED_BINARY_PREFIXES: tuple[bytes, ...] = (
    b"MZ",
    b"\x7fELF",
    b"PK\x03\x04",
    b"\x89PNG",
    b"\xff\xd8\xff",
    b"GIF8",
)
BIDI_CONTROL_RE = re.compile(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069\x00-\x1f\x7f]")
HEADING_RE = re.compile(r"^(#{1,3})\s+(.+?)\s*$")
SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9`\[(])")


class DocumentValidationError(ValueError):
    """Raised when an uploaded document fails size, extension, or magic-byte checks."""

    def __init__(self, message: str, *, code: str = "ERR_UPLOAD_4152") -> None:
        super().__init__(message)
        self.code = code


@dataclass(slots=True)
class ExtractedSegment:
    page: int
    section: str
    text: str


@dataclass(slots=True)
class ChunkDraft:
    page: int
    section: str
    chunk_index: int
    content: str
    token_count: int
    content_hash: str


@dataclass(slots=True)
class IngestOutcome:
    document: Document
    deduplicated: bool
    reembedded: bool = False


def sanitize_filename(filename: str) -> str:
    """Strip path traversal, bidi overrides, and control chars from uploaded filenames."""
    base = filename.replace("\\", "/").rsplit("/", maxsplit=1)[-1]
    cleaned = BIDI_CONTROL_RE.sub("", unicodedata.normalize("NFKC", base)).strip()
    cleaned = cleaned.replace("..", "")
    cleaned = re.sub(r"[^A-Za-z0-9._ -]", "_", cleaned).strip(" .")
    return cleaned[:160] or "untitled.md"


def make_doc_slug(filename: str) -> str:
    """Derive a compact, readable slug used in inline `[doc_slug:p.X]` citations."""
    stem = sanitize_filename(filename).rsplit(".", maxsplit=1)[0].lower()
    stem = re.sub(r"^\d+[-_]+", "", stem)
    slug = re.sub(r"[^a-z0-9]+", "-", stem).strip("-")
    if len(slug) > 36:
        parts = slug.split("-")
        compact: list[str] = []
        total = 0
        for part in parts:
            if total + len(part) + (1 if compact else 0) > 36:
                break
            compact.append(part)
            total += len(part) + (1 if len(compact) > 1 else 0)
        slug = "-".join(compact) or slug[:36]
    return slug or "doc"


def validate_upload(
    filename: str,
    raw_bytes: bytes,
    *,
    max_bytes: int = 10 * 1024 * 1024,
) -> tuple[str, SourceType]:
    """Validate file size, extension, and strict magic bytes before parsing."""
    safe_name = sanitize_filename(filename)
    if not raw_bytes:
        raise DocumentValidationError("Uploaded file is empty.")
    if len(raw_bytes) > max_bytes:
        raise DocumentValidationError(
            f"File exceeds maximum allowed size of {max_bytes // (1024 * 1024)} MiB."
        )

    lower_name = safe_name.lower()
    if lower_name.endswith(".pdf"):
        if not raw_bytes.startswith(PDF_MAGIC):
            raise DocumentValidationError("Invalid PDF file: missing %PDF- magic-byte signature.")
        return safe_name, "pdf"

    if lower_name.endswith((".md", ".markdown")):
        if raw_bytes.startswith(PDF_MAGIC) or any(
            raw_bytes.startswith(prefix) for prefix in DISALLOWED_BINARY_PREFIXES
        ):
            raise DocumentValidationError("Invalid Markdown file: binary file signature detected.")
        if b"\x00" in raw_bytes:
            raise DocumentValidationError("Invalid Markdown file: unexpected NUL byte found.")
        try:
            decoded = raw_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise DocumentValidationError(
                "Invalid Markdown file: payload is not valid UTF-8 text."
            ) from exc
        if not decoded.strip():
            raise DocumentValidationError("Markdown file contains no readable text.")
        return safe_name, "markdown"

    raise DocumentValidationError(
        "Unsupported file format. Only PDF (.pdf) and Markdown (.md, .markdown) are accepted."
    )


def extract_pdf_segments(
    raw_bytes: bytes, fallback_title: str
) -> tuple[str, list[ExtractedSegment]]:
    """Extract text page by page from a validated PDF payload."""
    try:
        reader = PdfReader(io.BytesIO(raw_bytes))
    except Exception as exc:
        raise DocumentValidationError(f"Unable to parse PDF structure: {exc}") from exc

    if len(reader.pages) == 0:
        raise DocumentValidationError("PDF contains zero pages.")

    segments: list[ExtractedSegment] = []
    title = fallback_title
    for idx, page in enumerate(reader.pages, start=1):
        raw_text = (page.extract_text() or "").strip()
        if not raw_text:
            continue
        lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
        section = lines[0][:120] if lines else f"Page {idx}"
        if idx == 1 and lines:
            title = lines[0][:160]
        segments.append(ExtractedSegment(page=idx, section=section, text=raw_text))

    if not segments:
        raise DocumentValidationError(
            "PDF has no extractable text layer (scanned image PDFs are unsupported)."
        )

    return title, segments


def extract_markdown_segments(
    raw_bytes: bytes, fallback_title: str
) -> tuple[str, list[ExtractedSegment]]:
    """Extract Markdown into logical heading-bounded sections with 1-indexed page numbers."""
    text_body = raw_bytes.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    title = fallback_title
    segments: list[ExtractedSegment] = []

    current_section = "Overview"
    current_lines: list[str] = []
    page_counter = 0

    def flush() -> None:
        nonlocal page_counter
        body = "\n".join(current_lines).strip()
        if not body:
            return
        page_counter += 1
        segments.append(ExtractedSegment(page=page_counter, section=current_section, text=body))

    for line in text_body.splitlines():
        match = HEADING_RE.match(line.strip())
        if match:
            level = len(match.group(1))
            heading_text = match.group(2).strip()
            if level == 1 and title == fallback_title:
                title = heading_text[:160]
                if len(current_lines) > 1:
                    flush()
                    current_lines = []
                current_section = heading_text[:140]
                if not current_lines:
                    current_lines.append(heading_text)
                continue
            if level <= 2:
                # Only flush prior section if it has actual body content beyond the heading line
                non_empty = [ln for ln in current_lines if ln.strip()]
                if len(non_empty) > 1 or (len(non_empty) == 1 and non_empty[0] != current_section):
                    flush()
                current_lines = [heading_text]
                current_section = heading_text[:140]
                continue
            current_lines.append(heading_text)
        else:
            current_lines.append(line)

    flush()

    if not segments:
        segments.append(ExtractedSegment(page=1, section="Document", text=text_body.strip()))

    return title, segments


def _split_long_paragraph(paragraph: str, max_tokens: int) -> list[str]:
    if estimate_tokens(paragraph) <= max_tokens:
        return [paragraph]
    sentences = SENTENCE_SPLIT_RE.split(paragraph)
    if len(sentences) == 1:
        # Hard split by word boundaries when a single line/table row exceeds max_tokens
        words = paragraph.split()
        pieces: list[str] = []
        buf: list[str] = []
        for word in words:
            candidate = " ".join([*buf, word])
            if buf and estimate_tokens(candidate) > max_tokens:
                pieces.append(" ".join(buf))
                buf = [word]
            else:
                buf.append(word)
        if buf:
            pieces.append(" ".join(buf))
        return pieces

    pieces = []
    buf = []
    for sent in sentences:
        candidate = " ".join([*buf, sent])
        if buf and estimate_tokens(candidate) > max_tokens:
            pieces.append(" ".join(buf))
            buf = [sent]
        else:
            buf.append(sent)
    if buf:
        pieces.append(" ".join(buf))
    return pieces


def _tail_overlap_text(text_block: str, overlap_tokens: int) -> str:
    if overlap_tokens <= 0:
        return ""
    words = text_block.split()
    if not words:
        return ""
    approx_words = max(8, int(overlap_tokens * 0.75))
    return " ".join(words[-approx_words:])


def build_structure_aware_chunks(
    segments: list[ExtractedSegment],
    *,
    target_tokens: int = 380,
    max_tokens: int = 512,
    overlap_tokens: int = 64,
) -> list[ChunkDraft]:
    """Chunk extracted pages/sections on paragraph boundaries with sliding overlap."""
    drafts: list[ChunkDraft] = []
    chunk_index = 0

    for segment in segments:
        raw_paragraphs = [p.strip() for p in re.split(r"\n\s*\n", segment.text) if p.strip()]
        units: list[str] = []
        for para in raw_paragraphs:
            units.extend(_split_long_paragraph(para, max_tokens=max_tokens))

        if not units:
            continue

        current_units: list[str] = []
        for unit in units:
            candidate = "\n\n".join([*current_units, unit])
            current_tokens = estimate_tokens("\n\n".join(current_units)) if current_units else 0
            if (
                current_units
                and current_tokens >= 20
                and estimate_tokens(candidate) > target_tokens
            ):
                chunk_text = "\n\n".join(current_units).strip()
                drafts.append(
                    ChunkDraft(
                        page=segment.page,
                        section=segment.section,
                        chunk_index=chunk_index,
                        content=chunk_text,
                        token_count=estimate_tokens(chunk_text),
                        content_hash=hashlib.sha256(chunk_text.encode("utf-8")).hexdigest(),
                    )
                )
                chunk_index += 1
                overlap = _tail_overlap_text(chunk_text, overlap_tokens)
                current_units = [overlap, unit] if overlap else [unit]
            else:
                current_units.append(unit)

        if current_units:
            chunk_text = "\n\n".join(current_units).strip()
            drafts.append(
                ChunkDraft(
                    page=segment.page,
                    section=segment.section,
                    chunk_index=chunk_index,
                    content=chunk_text,
                    token_count=estimate_tokens(chunk_text),
                    content_hash=hashlib.sha256(chunk_text.encode("utf-8")).hexdigest(),
                )
            )
            chunk_index += 1

    return drafts


def compute_content_hash(raw_bytes: bytes, source_type: SourceType) -> str:
    """Compute canonical SHA-256 content hash for idempotent deduplication."""
    if source_type == "markdown":
        normalized = raw_bytes.decode("utf-8").replace("\r\n", "\n").strip().encode("utf-8")
        return hashlib.sha256(normalized).hexdigest()
    return hashlib.sha256(raw_bytes).hexdigest()


async def _allocate_unique_slug(
    session: AsyncSession, base_slug: str, owner_id: uuid.UUID | None
) -> str:
    candidate = base_slug
    suffix = 2
    while True:
        existing = await session.scalar(
            select(Document.id).where(
                Document.doc_slug == candidate,
                (Document.owner_id == owner_id) | Document.is_builtin,
            )
        )
        if existing is None:
            return candidate
        candidate = f"{base_slug[:70]}-{suffix}"
        suffix += 1


async def ingest_document(
    session: AsyncSession,
    provider: LLMProvider,
    *,
    filename: str,
    raw_bytes: bytes,
    max_bytes: int = 10 * 1024 * 1024,
    is_builtin: bool = False,
    owner_id: uuid.UUID | None = None,
) -> IngestOutcome:
    """Validate, parse, chunk, embed, and persist a PDF or Markdown document."""
    safe_name, source_type = validate_upload(filename, raw_bytes, max_bytes=max_bytes)
    content_hash = compute_content_hash(raw_bytes, source_type)

    existing_doc = await session.scalar(
        select(Document).where(
            Document.content_hash == content_hash,
            Document.owner_id == owner_id,
            Document.is_builtin == is_builtin,
        )
    )
    if existing_doc is not None:
        if existing_doc.embedding_model == provider.embedding_model:
            return IngestOutcome(document=existing_doc, deduplicated=True, reembedded=False)
        # Re-embed existing chunks cleanly when switching between offline and Gemini models
        chunks_result = await session.scalars(
            select(DocumentChunk)
            .where(DocumentChunk.document_id == existing_doc.id)
            .order_by(DocumentChunk.chunk_index.asc())
        )
        existing_chunks = list(chunks_result.all())
        if existing_chunks:
            embed_inputs = [
                f"{existing_doc.title} | {c.section}\n{c.content}" for c in existing_chunks
            ]
            embed_res = await provider.embed_texts(embed_inputs, task_type="RETRIEVAL_DOCUMENT")
            for chunk_row, vec in zip(existing_chunks, embed_res.vectors, strict=True):
                chunk_row.embedding = vec
            existing_doc.embedding_model = provider.embedding_model
            await session.commit()
            await session.refresh(existing_doc)
            return IngestOutcome(document=existing_doc, deduplicated=True, reembedded=True)

    fallback_title = (
        safe_name.rsplit(".", maxsplit=1)[0].replace("-", " ").replace("_", " ").title()
    )
    if source_type == "pdf":
        title, segments = extract_pdf_segments(raw_bytes, fallback_title)
    else:
        title, segments = extract_markdown_segments(raw_bytes, fallback_title)

    drafts = build_structure_aware_chunks(segments)
    if not drafts:
        raise DocumentValidationError("Document yielded zero indexable text chunks.")

    # Generate embeddings outside any write lock before inserting rows
    embed_inputs = [f"{title} | {draft.section}\n{draft.content}" for draft in drafts]
    embed_res = await provider.embed_texts(embed_inputs, task_type="RETRIEVAL_DOCUMENT")

    doc_slug = await _allocate_unique_slug(session, make_doc_slug(safe_name), owner_id)
    document = Document(
        owner_id=owner_id,
        original=raw_bytes if source_type == "pdf" and owner_id else None,
        doc_slug=doc_slug,
        title=title,
        filename=safe_name,
        source_type=source_type,
        is_builtin=is_builtin,
        content_hash=content_hash,
        byte_size=len(raw_bytes),
        page_count=max(s.page for s in segments),
        chunk_count=len(drafts),
        embedding_model=provider.embedding_model,
    )
    session.add(document)
    await session.flush()

    chunk_rows = [
        DocumentChunk(
            document_id=document.id,
            doc_slug=doc_slug,
            title=title,
            page=draft.page,
            section=draft.section,
            chunk_index=draft.chunk_index,
            content=draft.content,
            token_count=draft.token_count,
            content_hash=draft.content_hash,
            embedding=vec,
        )
        for draft, vec in zip(drafts, embed_res.vectors, strict=True)
    ]
    session.add_all(chunk_rows)
    await session.commit()
    await session.refresh(document)

    if len(chunk_rows) >= 20:
        await session.execute(text("ANALYZE document_chunks"))
        await session.commit()

    logger.info(
        "Ingested document",
        extra={
            "extra_fields": {
                "doc_slug": doc_slug,
                "source_type": source_type,
                "pages": document.page_count,
                "chunks": document.chunk_count,
                "embedding_model": provider.embedding_model,
            }
        },
    )
    return IngestOutcome(document=document, deduplicated=False, reembedded=False)
