"""Evaluation benchmark readout endpoint backed by PostgreSQL eval_runs or JSON artifact."""

from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import select

from app.db.models import EvalRun
from app.schemas.api import EvalLatestResponse

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/evals", tags=["evals"])


@router.get("/latest", response_model=EvalLatestResponse)
async def get_latest_eval(request: Request) -> EvalLatestResponse:
    settings = request.app.state.settings
    session_factory = request.app.state.session_factory

    # 1. Prefer latest recorded run from PostgreSQL
    try:
        async with session_factory() as session:
            latest = await session.scalar(
                select(EvalRun).order_by(EvalRun.created_at.desc()).limit(1)
            )
        if latest is not None and isinstance(latest.payload, dict):
            return EvalLatestResponse(
                available=True,
                source="database",
                benchmark=latest.payload,
            )
    except Exception:
        logger.warning("Unable to read eval_runs table; checking JSON artifact", exc_info=True)

    # 2. Fallback to versioned reproducible benchmark JSON artifact on disk
    artifact_path = settings.eval_results_file
    if artifact_path.exists() and artifact_path.is_file():
        try:
            raw: dict[str, Any] = json.loads(artifact_path.read_text(encoding="utf-8"))
            return EvalLatestResponse(
                available=True,
                source="artifact",
                benchmark=raw,
            )
        except Exception:
            logger.warning("Failed to parse eval benchmark artifact", exc_info=True)

    return EvalLatestResponse(available=False, source="none", benchmark=None)
