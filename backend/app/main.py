"""FastAPI application factory with lifespan corpus seeding, CORS allowlist, and rate limits."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import RequestResponseEndpoint
from starlette.responses import Response

from app.api import (
    accounts,
    routes_audit,
    routes_documents,
    routes_evals,
    routes_health,
    routes_query,
    routes_traces,
)
from app.config import Settings, get_settings
from app.db.session import build_engine, build_session_factory
from app.logging_config import configure_logging
from app.middleware.rate_limit import RateLimitMiddleware
from app.providers.base import LLMProvider
from app.providers.factory import create_provider
from app.services.corpus_seeder import seed_builtin_corpus

logger = logging.getLogger(__name__)


def create_app(
    settings: Settings | None = None,
    *,
    provider_override: LLMProvider | None = None,
    seed_on_startup: bool | None = None,
) -> FastAPI:
    cfg = settings or get_settings()
    configure_logging(cfg.log_level)

    docs_url = "/docs" if cfg.openapi_enabled else None
    redoc_url = "/redoc" if cfg.openapi_enabled else None
    openapi_url = "/openapi.json" if cfg.openapi_enabled else None

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = build_engine(cfg)
        session_factory = build_session_factory(engine)
        provider = provider_override or create_provider(cfg)

        app.state.settings = cfg
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.provider = provider

        should_seed = cfg.auto_seed_corpus if seed_on_startup is None else seed_on_startup
        if should_seed:
            try:
                await seed_builtin_corpus(session_factory, provider, cfg)
            except Exception:
                logger.error("Startup corpus seeding failed", exc_info=True)

        logger.info(
            "VeriRAG backend started",
            extra={
                "extra_fields": {
                    "app_env": cfg.app_env,
                    "provider": provider.provider_name,
                    "llm_model": provider.default_model,
                    "embedding_model": provider.embedding_model,
                    "openapi_enabled": cfg.openapi_enabled,
                }
            },
        )
        try:
            yield
        finally:
            await provider.aclose()
            await engine.dispose()

    app = FastAPI(
        title="VeriRAG API",
        version="1.0.2",
        docs_url=docs_url,
        redoc_url=redoc_url,
        openapi_url=openapi_url,
        lifespan=lifespan,
    )

    # Register RateLimitMiddleware before CORSMiddleware: Starlette wraps middleware in
    # LIFO order so CORSMiddleware stays outermost and attaches Access-Control-Allow-Origin
    # even on HTTP 429 rate-limit responses.
    @app.middleware("http")
    async def private_api(request: Request, call_next: RequestResponseEndpoint) -> Response:
        origin = request.headers.get("origin")
        if (
            request.method not in {"GET", "OPTIONS", "HEAD"}
            and origin
            and origin not in cfg.cors_origins_list
        ):
            return JSONResponse({"detail": "Origin denied"}, 403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "private, no-store"
        return response

    app.include_router(accounts.router)
    app.include_router(routes_audit.router)
    app.add_middleware(
        RateLimitMiddleware,
        query_rpm=cfg.rate_limit_requests_per_minute,
        mutation_rpm=cfg.rate_limit_mutation_rpm,
        read_rpm=cfg.rate_limit_read_rpm,
        max_buckets=cfg.rate_limit_max_buckets,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "X-Request-Id", "X-Workspace"],
    )

    app.include_router(routes_health.router)
    app.include_router(routes_documents.router)
    app.include_router(routes_query.router)
    app.include_router(routes_traces.router)
    app.include_router(routes_evals.router)

    return app


app = create_app()
