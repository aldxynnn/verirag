"""Unit tests for GeminiProvider 503/429 automatic fallback to lite tier."""

from __future__ import annotations

import httpx
from app.config import Settings
from app.providers.gemini import GeminiProvider


async def test_gemini_provider_falls_back_to_lite_model_on_503() -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        if "gemini-3.8-flash" in str(request.url):
            return httpx.Response(
                503,
                json={"error": {"code": 503, "message": "high demand", "status": "UNAVAILABLE"}},
            )
        return httpx.Response(
            200,
            json={
                "candidates": [{"content": {"parts": [{"text": "Grounded reply [doc:p.1]"}]}}],
                "usageMetadata": {"promptTokenCount": 42, "candidatesTokenCount": 9},
            },
        )

    settings = Settings(
        gemini_api_key="test-key-not-real",
        gemini_model="gemini-3.8-flash",
        gemini_lite_model="gemini-3.5-flash-lite",
    )
    provider = GeminiProvider(settings)
    await provider.aclose()
    provider._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))

    res = await provider.generate_text(
        system_prompt="Be concise.",
        user_prompt="Question",
        model="gemini-3.8-flash",
    )
    await provider.aclose()

    assert res.model == "gemini-3.5-flash-lite"
    assert res.text == "Grounded reply [doc:p.1]"
    assert res.prompt_tokens == 42
    assert res.completion_tokens == 9
    # Primary fails over immediately (1 attempt) instead of wasting 3 retries before lite fallback
    assert sum(1 for u in calls if "gemini-3.8-flash" in u) == 1
    assert sum(1 for u in calls if "gemini-3.5-flash-lite" in u) == 1


async def test_gemini_provider_falls_back_fast_on_primary_timeout() -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        if "gemini-3.8-flash" in str(request.url):
            raise httpx.ReadTimeout("primary model timed out", request=request)
        return httpx.Response(
            200,
            json={
                "candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}],
                "usageMetadata": {"promptTokenCount": 55, "candidatesTokenCount": 12},
            },
        )

    settings = Settings(
        gemini_api_key="test-key-not-real",
        gemini_model="gemini-3.8-flash",
        gemini_lite_model="gemini-3.5-flash-lite",
        gemini_primary_timeout_seconds=12.0,
    )
    provider = GeminiProvider(settings)
    await provider.aclose()
    provider._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))

    res = await provider.generate_text(
        system_prompt="Return JSON.",
        user_prompt="Extract fields",
        model="gemini-3.8-flash",
        json_mode=True,
    )
    await provider.aclose()

    assert res.model == "gemini-3.5-flash-lite"
    assert res.text == '{"ok": true}'
    assert sum(1 for u in calls if "gemini-3.8-flash" in u) == 1
    assert sum(1 for u in calls if "gemini-3.5-flash-lite" in u) == 1
