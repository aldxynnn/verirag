"""Unit tests for document validation, magic-byte checks, PDF/MD parsing, and chunking."""

from __future__ import annotations

from pathlib import Path

import pytest
from app.services.ingestion import (
    DocumentValidationError,
    build_structure_aware_chunks,
    compute_content_hash,
    extract_markdown_segments,
    extract_pdf_segments,
    make_doc_slug,
    sanitize_filename,
    validate_upload,
)

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def test_validate_upload_accepts_real_pdf_and_markdown() -> None:
    pdf_path = REPO_ROOT / "corpus" / "06-deployment-slo-checklist.pdf"
    pdf_bytes = pdf_path.read_bytes()
    safe_name, src_type = validate_upload(pdf_path.name, pdf_bytes)
    assert safe_name == "06-deployment-slo-checklist.pdf"
    assert src_type == "pdf"

    md_bytes = b"# Title\n\n## Section 1\n\nValid UTF-8 markdown text."
    md_name, md_type = validate_upload("guide.md", md_bytes)
    assert md_name == "guide.md"
    assert md_type == "markdown"


def test_validate_upload_rejects_spoofed_magic_bytes_and_oversize() -> None:
    with pytest.raises(DocumentValidationError, match="%PDF-"):
        validate_upload("fake.pdf", b"This is plain text pretending to be PDF")

    with pytest.raises(DocumentValidationError, match="binary"):
        validate_upload("payload.md", b"MZ\x90\x00executable-header")

    with pytest.raises(DocumentValidationError, match="NUL"):
        validate_upload("nulls.md", b"# Heading\x00hidden")

    with pytest.raises(DocumentValidationError, match="maximum allowed size"):
        validate_upload("huge.md", b"a" * (1024 * 1024 + 10), max_bytes=1024 * 1024)

    with pytest.raises(DocumentValidationError, match="Unsupported file format"):
        validate_upload("script.py", b"print('hi')")


def test_sanitize_filename_blocks_traversal_and_bidi() -> None:
    assert sanitize_filename("../../etc/passwd.md") == "passwd.md"
    assert "\u202e" not in sanitize_filename("report\u202efdp.md")
    assert (
        make_doc_slug("01-production-rag-architecture-guide.md")
        == "production-rag-architecture-guide"
    )


def test_extract_pdf_pages_and_markdown_sections() -> None:
    pdf_path = REPO_ROOT / "corpus" / "06-deployment-slo-checklist.pdf"
    title, segments = extract_pdf_segments(pdf_path.read_bytes(), "Fallback")
    assert "REL-CHK-2026-06" in title
    assert len(segments) == 3
    assert [s.page for s in segments] == [1, 2, 3]
    assert "RL-TIER-A" in segments[1].text
    assert "30-minute canary" in segments[2].text

    md_raw = (
        b"# Spec Title\n\nIntro text.\n\n## 1. Indexing\n\nHNSW m=16.\n\n"
        b"## 2. Guardrails\n\nRefusal gate rules."
    )
    md_title, md_segments = extract_markdown_segments(md_raw, "Fallback")
    assert md_title == "Spec Title"
    assert len(md_segments) == 3
    assert md_segments[1].section == "1. Indexing"


def test_structure_aware_chunking_respects_overlap_and_cap() -> None:
    long_para = " ".join(f"Sentence number {i} documents pgvector HNSW tuning." for i in range(120))
    md_raw = f"# Long Doc\n\n## Section A\n\n{long_para}\n\n{long_para}".encode()
    _, segments = extract_markdown_segments(md_raw, "Long Doc")
    chunks = build_structure_aware_chunks(
        segments, target_tokens=200, max_tokens=260, overlap_tokens=40
    )

    assert len(chunks) >= 3
    for ch in chunks:
        assert ch.token_count <= 340
        assert ch.page == 1
        assert len(ch.content_hash) == 64

    # Consecutive chunks within same section carry sliding overlap words
    tail_words = set(chunks[0].content.split()[-15:])
    head_words = set(chunks[1].content.split()[:35])
    assert len(tail_words & head_words) >= 5


def test_content_hash_normalizes_markdown_line_endings() -> None:
    h_lf = compute_content_hash(b"# Heading\n\nLine 1\n", "markdown")
    h_crlf = compute_content_hash(b"# Heading\r\n\r\nLine 1\r\n", "markdown")
    assert h_lf == h_crlf
