"""Scoped audit reports, monitoring and human review."""

import asyncio
import re
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.accounts import Member, Visitor, visible
from app.db.models import Account, Document, DocumentChunk
from app.services.auditor import Line, changes, combined_scan, scan, semantic

router = APIRouter(prefix="/api/audit")


class Audit(BaseModel):
    mode: Literal["scan", "claim", "compare"] = "scan"
    ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
    claim: str = Field(default="", max_length=1000)
    ai: bool = False


class Review(BaseModel):
    id: str = Field(max_length=32)
    status: Literal["pending", "accepted", "dismissed"]
    note: str = Field(default="", max_length=1000)


class Monitoring(BaseModel):
    enabled: bool


async def read_lines(db: AsyncSession, owner: uuid.UUID | None, ids: list[uuid.UUID]) -> list[Line]:
    query = (
        select(
            DocumentChunk.id,
            DocumentChunk.document_id,
            DocumentChunk.title,
            DocumentChunk.section,
            DocumentChunk.page,
            DocumentChunk.content,
        )
        .join(Document)
        .where(visible(owner), Document.id.in_(ids))
        .order_by(DocumentChunk.chunk_index)
    )
    rows = (await db.execute(query.limit(3001))).all()
    if len(rows) > 3000:
        raise HTTPException(413, "Pilih lebih sedikit dokumen untuk audit ini.")
    seen = set()
    lines = []
    for row in rows:
        for sentence in re.split(r"(?<=[.!?])\s+|\n+", row.content):
            quote = sentence.strip().lstrip("-*• ").strip()
            key = (row.document_id, quote)
            if len(quote) < 4 or quote in {row.title, row.section} or key in seen:
                continue
            seen.add(key)
            lines.append(
                Line(str(row.document_id), row.title, row.page, str(row.id), quote, row.section)
            )
    if {row.document_id for row in rows} != set(ids):
        raise HTTPException(404, "Dokumen tidak tersedia.")
    if len(lines) > 5000:
        raise HTTPException(413, "Lebih dari 5.000 kalimat. Pecah audit menjadi beberapa bagian.")
    if not lines:
        raise HTTPException(422, "Tidak ada teks yang dapat diperiksa.")
    order = {str(key): i for i, key in enumerate(ids)}
    return sorted(lines, key=lambda line: order[line.doc])


async def generate(
    request: Request,
    db: AsyncSession,
    owner: uuid.UUID | None,
    body: Audit,
    automatic: bool = False,
) -> dict[str, Any]:
    if body.mode == "compare" and len(set(body.ids)) != 2:
        raise HTTPException(422, "Pilih tepat dua versi.")
    if len(set(body.ids)) != len(body.ids):
        raise HTTPException(422, "Dokumen ganda.")
    claim = body.claim.strip() if body.mode == "claim" else ""
    if body.mode == "claim" and len(claim) < 3:
        raise HTTPException(422, "Masukkan pernyataan.")
    lines = await read_lines(db, owner, body.ids)
    fallback = False
    if body.ai:
        provider = request.app.state.provider
        if not owner or provider.provider_name != "gemini" or body.mode == "compare":
            raise HTTPException(400, "Gemini tidak aktif untuk audit ini.")
        if sum(len(line.quote) + len(line.title) for line in lines) > 75000:
            raise HTTPException(413, "Untuk Gemini pilih kurang dari 75.000 karakter.")
        try:
            findings = await semantic(provider, lines, claim)
        except (RuntimeError, ValueError, KeyError, TypeError, TimeoutError):
            fallback = True
            findings = await asyncio.to_thread(scan, lines, claim)
        else:
            if not claim:
                findings = await asyncio.to_thread(combined_scan, lines, findings)
    elif body.mode == "compare":
        if len(lines) > 1200:
            raise HTTPException(413, "Perbandingan dibatasi 1.200 kalimat.")
        findings = await asyncio.to_thread(
            changes,
            [s for s in lines if s.doc == str(body.ids[0])],
            [s for s in lines if s.doc == str(body.ids[1])],
        )
    else:
        findings = await asyncio.to_thread(scan, lines, claim)
    return {
        "id": str(uuid.uuid4()),
        "mode": body.mode,
        "ids": list(map(str, body.ids)),
        "claim": claim,
        "created": datetime.now(UTC).isoformat(),
        "ai": body.ai and not fallback,
        "fallback": fallback,
        "auto": automatic,
        "count": len(lines),
        "total": len(findings),
        "items": findings[:150],
    }


async def save(db: AsyncSession, owner: uuid.UUID, report: dict[str, Any]) -> None:
    user = await db.get(Account, owner, with_for_update=True, populate_existing=True)
    if user is None:
        raise HTTPException(401, "Sesi tidak valid.")
    user.reports = [report, *user.reports[:19]]
    await db.commit()


async def monitor_upload(request: Request, owner: uuid.UUID) -> None:
    async with request.app.state.session_factory() as db:
        if not await db.scalar(select(Account.monitor).where(Account.id == owner)):
            return
        keys = list(
            (
                await db.scalars(
                    select(Document.id)
                    .where(Document.owner_id == owner)
                    .order_by(Document.created_at)
                )
            ).all()
        )
        if not keys:
            return
        try:
            if len(keys) > 100:
                raise HTTPException(413, "Pilih maksimal 100 dokumen untuk pemantauan.")
            report = await generate(request, db, owner, Audit(ids=keys), True)
        except HTTPException as exc:
            report = {
                "id": str(uuid.uuid4()),
                "mode": "scan",
                "ids": list(map(str, keys)),
                "claim": "",
                "created": datetime.now(UTC).isoformat(),
                "ai": False,
                "auto": True,
                "count": 0,
                "total": 0,
                "items": [],
                "error": exc.detail,
            }
        await save(db, owner, report)


@router.post("/run")
async def run(request: Request, owner: Visitor, body: Audit) -> dict[str, Any]:
    async with request.app.state.session_factory() as db:
        report = await generate(request, db, owner, body)
        if owner:
            await save(db, owner, report)
        return report


@router.get("")
async def history(request: Request, owner: Member) -> dict[str, Any]:
    async with request.app.state.session_factory() as db:
        user = await db.get(Account, owner)
        return {"reports": user.reports, "reviews": user.reviews, "monitor": user.monitor}


@router.post("/monitor")
async def monitor(request: Request, owner: Member, body: Monitoring) -> dict[str, bool]:
    async with request.app.state.session_factory() as db:
        user = await db.get(Account, owner, with_for_update=True)
        user.monitor = body.enabled
        await db.commit()
    return {"monitor": body.enabled}


@router.post("/review")
async def review(request: Request, owner: Member, body: Review) -> dict[str, str]:
    async with request.app.state.session_factory() as db:
        user = await db.get(Account, owner, with_for_update=True)
        if not any(item["id"] == body.id for report in user.reports for item in report["items"]):
            raise HTTPException(404, "Temuan tidak tersedia.")
        record = {"status": body.status, "note": body.note, "time": datetime.now(UTC).isoformat()}
        user.reviews = {**user.reviews, body.id: record}
        await db.commit()
    return record
