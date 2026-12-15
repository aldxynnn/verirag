"""Factory resolving the configured LLM and embedding provider."""

from __future__ import annotations

from app.config import Settings
from app.providers.base import LLMProvider
from app.providers.gemini import GeminiProvider
from app.providers.offline import DeterministicOfflineProvider


def create_provider(settings: Settings) -> LLMProvider:
    if settings.resolved_provider_name == "gemini":
        return GeminiProvider(settings)
    return DeterministicOfflineProvider(settings)
