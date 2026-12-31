"""Unit tests for document deletion protection on built-in seed corpus records."""

from __future__ import annotations

import uuid
from typing import Any

from app.api.accounts import required
from app.config import Settings
from app.db.models import Document
from app.main import create_app
from httpx import ASGITransport, AsyncClient


class _FakeSession:
    def __init__(self, doc: Document | None) -> None:
        self._doc = doc
        self.deleted: list[Document] = []
        self.committed = False

    async def __aenter__(self) -> _FakeSession:
        return self

    async def __aexit__(self, *_args: object) -> None:
        return None

    async def get(self, _model: type[Document], _doc_id: uuid.UUID) -> Document | None:
        return self._doc

    async def delete(self, obj: Document) -> None:
        self.deleted.append(obj)

    async def commit(self) -> None:
        self.committed = True


def _make_doc(*, doc_id: uuid.UUID, is_builtin: bool) -> Document:
    return Document(
        id=doc_id,
        doc_slug="production-rag-architecture-guide" if is_builtin else "custom-runbook",
        title="Production RAG Architecture Guide" if is_builtin else "Custom Runbook",
        filename="01-production-rag.md" if is_builtin else "custom-runbook.md",
        source_type="markdown",
        is_builtin=is_builtin,
        content_hash="a" * 64,
        byte_size=1024,
        page_count=2,
        chunk_count=4,
        embedding_model="gemini-embedding-2",
    )


def _app_with_session(session: _FakeSession) -> Any:
    app = create_app(
        settings=Settings(provider_mode="offline_test", gemini_api_key=""),
        seed_on_startup=False,
    )
    owner = uuid.uuid4()
    if session._doc is not None and not session._doc.is_builtin:
        session._doc.owner_id = owner
    app.dependency_overrides[required] = lambda: owner
    app.state.session_factory = lambda: session
    return app


async def test_delete_builtin_document_returns_403_and_does_not_delete() -> None:
    doc_id = uuid.uuid4()
    session = _FakeSession(_make_doc(doc_id=doc_id, is_builtin=True))
    app = _app_with_session(session)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        resp = await client.delete(f"/api/documents/{doc_id}")

    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "ERR_BUILTIN_PROTECTED"
    assert session.deleted == []
    assert session.committed is False


async def test_delete_custom_document_returns_200_and_commits() -> None:
    doc_id = uuid.uuid4()
    doc = _make_doc(doc_id=doc_id, is_builtin=False)
    session = _FakeSession(doc)
    app = _app_with_session(session)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        resp = await client.delete(f"/api/documents/{doc_id}")

    assert resp.status_code == 200
    assert resp.json() == {"deleted_id": str(doc_id), "doc_slug": "custom-runbook"}
    assert session.deleted == [doc]
    assert session.committed is True
