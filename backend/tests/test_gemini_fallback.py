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
    assert any("gemini-3.8-flash" in u for u in calls)
    assert any("gemini-3.5-flash-lite" in u for u in calls)
