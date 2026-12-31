"""Idempotent startup seeder for the built-in real technical corpus."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.providers.base import LLMProvider
from app.services.ingestion import ingest_document

SAMPLES = Path(__file__).resolve().parent.parent / "samples"
logger = logging.getLogger(__name__)


def _discover_corpus_files(corpus_dir: Path) -> list[tuple[str, bytes]]:
    if not corpus_dir.exists() or not corpus_dir.is_dir():
        return []
    files = sorted(
        p
        for p in corpus_dir.iterdir()
        if p.is_file() and p.suffix.lower() in {".md", ".markdown", ".pdf"}
    )
    return [(p.name, p.read_bytes()) for p in files]


async def seed_builtin_corpus(
    session_factory: async_sessionmaker[AsyncSession],
    provider: LLMProvider,
    settings: Settings,
) -> dict[str, int]:
    """Index all `.md` and `.pdf` files from `corpus/` idempotently via SHA-256 content_hash."""
    corpus_dir: Path = settings.corpus_path
    file_entries = await asyncio.to_thread(_discover_corpus_files, corpus_dir)
    if settings.audit_examples:
        file_entries += await asyncio.to_thread(_discover_corpus_files, SAMPLES)
    if not file_entries:
        logger.warning(
            "Corpus directory not found or empty; skipping seed",
            extra={"extra_fields": {"corpus_dir": str(corpus_dir)}},
        )
        return {"ingested": 0, "deduplicated": 0, "reembedded": 0}

    ingested = 0
    deduplicated = 0
    reembedded = 0

    for filename, raw_bytes in file_entries:
        async with session_factory() as session:
            outcome = await ingest_document(
                session,
                provider,
                filename=filename,
                raw_bytes=raw_bytes,
                max_bytes=settings.max_upload_bytes,
                is_builtin=True,
            )
        if outcome.reembedded:
            reembedded += 1
        elif outcome.deduplicated:
            deduplicated += 1
        else:
            ingested += 1

    logger.info(
        "Built-in corpus seed finished",
        extra={
            "extra_fields": {
                "files_found": len(file_entries),
                "ingested": ingested,
                "deduplicated": deduplicated,
                "reembedded": reembedded,
                "embedding_model": provider.embedding_model,
            }
        },
    )
    return {"ingested": ingested, "deduplicated": deduplicated, "reembedded": reembedded}
