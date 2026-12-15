"""Unit tests for strict Pydantic v2 structured extraction and bounded retry self-correction."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Literal

import pytest
from app.providers.base import EmbeddingResult, GenerationResult, StreamEvent, TaskType
from app.services.extraction import (
    IncidentReportExtraction,
    StructuredExtractionError,
    validate_with_bounded_retry,
)
from app.services.retrieval import RankedCandidate


class ScriptedJsonProvider:
    """Test double returning scripted raw outputs to exercise Pydantic retry recovery."""

    def __init__(self, responses: list[str]) -> None:
        self._responses = list(responses)
        self.prompts_seen: list[str] = []

    @property
    def provider_name(self) -> Literal["gemini", "offline_deterministic"]:
        return "offline_deterministic"

    @property
    def default_model(self) -> str:
        return "offline-deterministic-v1"

    @property
    def lite_model(self) -> str:
        return "offline-deterministic-v1"

    @property
    def embedding_model(self) -> str:
        return "offline-deterministic-v1"

    @property
    def embedding_dimension(self) -> int:
        return 768

    async def embed_texts(
        self, texts: list[str], *, task_type: TaskType = "RETRIEVAL_DOCUMENT"
    ) -> EmbeddingResult:
        _ = (texts, task_type)
        return EmbeddingResult(
            vectors=[], total_tokens=0, model=self.default_model, provider=self.provider_name
        )

    async def generate_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> GenerationResult:
        _ = (system_prompt, model, temperature, json_mode)
        self.prompts_seen.append(user_prompt)
        text = self._responses.pop(0)
        return GenerationResult(
            text=text,
            prompt_tokens=100,
            completion_tokens=60,
            model=self.default_model,
            provider=self.provider_name,
        )

    async def stream_generate_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        temperature: float = 0.1,
    ) -> AsyncIterator[StreamEvent]:
        _ = (system_prompt, user_prompt, model, temperature)
        yield StreamEvent(done=True)

    async def aclose(self) -> None:
        return None


def _sample_chunks() -> list[RankedCandidate]:
    return [
        RankedCandidate(
            chunk_id="c1",
            document_id="d1",
            doc_slug="incident-postmortem-2026-q3-search",
            title="Postmortem INC-2026-0819",
            page=1,
            section="Executive Summary",
            content="Incident INC-2026-0819 was SEV-2 caused by missing ANALYZE and vector_only drift.",
            vector_score=0.82,
            lexical_score=0.50,
            rrf_score=0.017,
        )
    ]


async def test_extraction_recovers_on_second_attempt_with_error_feedback() -> None:
    valid_json = json.dumps(
        {
            "incident_id": "INC-2026-0819",
            "severity": "SEV-2",
            "summary": "Bulk re-ingest without ANALYZE caused p95 latency spike and vector_only drift.",
            "root_causes": ["Missing ANALYZE after bulk reindex", "Config drifted to vector_only"],
            "action_items": ["AI-1: Run ANALYZE automatically after batch ingest"],
            "citations": ["incident-postmortem-2026-q3-search:p.1"],
        }
    )
    provider = ScriptedJsonProvider(
        responses=[
            '{"incident_id": "INC-2026-0819", "severity": "INVALID_SEV"}',  # fails Pydantic
            f"```json\n{valid_json}\n```",  # succeeds on retry
        ]
    )

    model, attempts, errors, p_tok, c_tok = await validate_with_bounded_retry(
        provider=provider,
        schema_name="incident_report",
        query="Extract INC-2026-0819 report",
        chunks=_sample_chunks(),
        model="offline-deterministic-v1",
        max_retries=2,
    )
    assert isinstance(model, IncidentReportExtraction)
    assert model.incident_id == "INC-2026-0819"
    assert model.severity == "SEV-2"
    assert attempts == 2
    assert len(errors) == 1
    assert p_tok == 200
    assert c_tok == 120
    assert "PREVIOUS OUTPUT FAILED VALIDATION" in provider.prompts_seen[1]


async def test_extraction_fails_cleanly_after_bounded_retries_exhausted() -> None:
    provider = ScriptedJsonProvider(
        responses=["not json at all", '{"wrong": true}', '{"still_wrong": 123}']
    )
    with pytest.raises(StructuredExtractionError) as exc_info:
        await validate_with_bounded_retry(
            provider=provider,
            schema_name="incident_report",
            query="Extract INC-2026-0819 report",
            chunks=_sample_chunks(),
            model="offline-deterministic-v1",
            max_retries=2,
        )
    assert exc_info.value.attempts == 3
    assert len(exc_info.value.errors) == 3
