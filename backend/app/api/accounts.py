"""Server-side identities. A missing cookie only grants access to public samples."""

import asyncio
import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.sql.elements import ColumnElement

from app.db.models import Account, Document, LoginSession

router = APIRouter(prefix="/api/account")
cookie = "verirag_sid"
hasher = PasswordHasher()
dummy = hasher.hash(secrets.token_hex(32))


class Credentials(BaseModel):
    name: str = Field(pattern=r"^[A-Za-z0-9_.-]{3,40}$")
    password: str = Field(min_length=12, max_length=128)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def visible(owner: uuid.UUID | None) -> ColumnElement[bool]:
    return (
        or_(Document.is_builtin, Document.owner_id == owner)
        if owner
        else Document.is_builtin.is_(True)
    )


async def identity(request: Request) -> uuid.UUID | None:
    token = request.cookies.get(cookie)
    owner = None
    if token:
        async with request.app.state.session_factory() as db:
            owner = await db.scalar(
                select(LoginSession.owner_id).where(
                    LoginSession.digest == digest(token), LoginSession.expires > datetime.now(UTC)
                )
            )
    expected = request.headers.get("X-Workspace")
    if expected and expected != (str(owner) if owner else "demo"):
        raise HTTPException(401, "Sesi berubah. Muat ulang halaman.")
    return owner


Visitor = Annotated[uuid.UUID | None, Depends(identity)]


async def required(owner: Visitor) -> uuid.UUID:
    if not owner:
        raise HTTPException(401, "Masuk untuk menggunakan ruang pribadi.")
    return owner


Member = Annotated[uuid.UUID, Depends(required)]


async def scope(
    request: Request, owner: uuid.UUID, ids: list[uuid.UUID] | None = None
) -> list[str]:
    async with request.app.state.session_factory() as db:
        query = select(Document.id).where(visible(owner))
        if ids is not None:
            query = query.where(Document.id.in_(ids))
        allowed = list((await db.scalars(query)).all())
    if ids and set(ids) != set(allowed):
        raise HTTPException(404, "Dokumen tidak tersedia.")
    return [str(k) for k in allowed]


@router.get("")
async def account(request: Request, owner: Visitor) -> dict[str, Any]:
    if not owner:
        return {"id": "demo", "name": None}
    async with request.app.state.session_factory() as db:
        name = await db.scalar(select(Account.name).where(Account.id == owner))
    return {"id": str(owner), "name": name}


async def establish(
    body: Credentials, request: Request, response: Response, register: bool
) -> dict[str, str]:
    name = body.name.lower()
    async with request.app.state.session_factory() as db:
        user = await db.scalar(select(Account).where(Account.name == name))
        if register:
            if user:
                raise HTTPException(409, "Nama pengguna ini sudah dipakai.")
            user = Account(
                name=name, password_hash=await asyncio.to_thread(hasher.hash, body.password)
            )
            db.add(user)
            try:
                await db.flush()
            except IntegrityError as exc:
                raise HTTPException(409, "Nama pengguna ini sudah dipakai.") from exc
        else:
            try:
                await asyncio.to_thread(
                    hasher.verify, user.password_hash if user else dummy, body.password
                )
            except VerificationError as exc:
                raise HTTPException(401, "Nama pengguna atau kata sandi salah.") from exc
            if not user:
                raise HTTPException(401, "Gagal masuk.")
        token = secrets.token_urlsafe(36)
        await db.execute(
            delete(LoginSession).where(
                or_(
                    LoginSession.digest == digest(request.cookies.get(cookie, "")),
                    LoginSession.expires < datetime.now(UTC),
                )
            )
        )
        db.add(
            LoginSession(
                digest=digest(token),
                owner_id=user.id,
                expires=datetime.now(UTC) + timedelta(hours=12),
            )
        )
        await db.commit()
    response.set_cookie(
        cookie,
        token,
        httponly=True,
        samesite="strict",
        secure=request.app.state.settings.app_env == "production" or request.url.scheme == "https",
        path="/api",
    )
    return {"id": str(user.id), "name": user.name}


@router.post("/register")
async def register(body: Credentials, request: Request, response: Response) -> dict[str, str]:
    return await establish(body, request, response, True)


@router.post("/login")
async def login(body: Credentials, request: Request, response: Response) -> dict[str, str]:
    return await establish(body, request, response, False)


@router.post("/logout")
async def logout(request: Request, response: Response) -> dict[str, bool]:
    async with request.app.state.session_factory() as db:
        await db.execute(
            delete(LoginSession).where(
                LoginSession.digest == digest(request.cookies.get(cookie, ""))
            )
        )
        await db.commit()
    response.delete_cookie(cookie, path="/api")
    return {"ok": True}


@router.get("/workspace")
async def get_workspace(request: Request, owner: Member) -> dict[str, Any]:
    async with request.app.state.session_factory() as db:
        return dict(await db.scalar(select(Account.workspace).where(Account.id == owner)) or {})


@router.post("/workspace")
async def save_workspace(request: Request, owner: Member, body: dict[str, Any]) -> dict[str, bool]:
    if len(await request.body()) > 8_000_000:
        raise HTTPException(413, "Riwayat penuh.")
    async with request.app.state.session_factory() as db:
        user = await db.get(Account, owner, with_for_update=True)
        user.workspace = body
        await db.commit()
    return {"ok": True}
