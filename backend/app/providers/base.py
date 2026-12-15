"""Provider interfaces, structured results, and Dec 2026 Gemini cost calculator."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Literal, Protocol

TaskType = Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]

# Reference API rates (USD per 1M tokens), effective December 2026.
MODEL_PRICING_PER_MILLION: dict[str, tuple[float, float]] = {
    "gemini-3.8-flash": (1.50, 7.50),
    "gemini-3.5-flash-lite": (0.30, 2.50),
    "gemini-embedding-2": (0.20, 0.00),
    "gemini-embedding-001": (0.15, 0.00),
    "offline-deterministic-v1": (0.00, 0.00),
}


def estimate_cost_usd(
    *,
    llm_model: str,
    embedding_model: str,
    prompt_tokens: int,
    completion_tokens: int,
    embed_tokens: int = 0,
) -> float:
    """Compute estimated USD cost using active model rates."""
    in_rate, out_rate = MODEL_PRICING_PER_MILLION.get(llm_model, (1.50, 7.50))
    emb_rate, _ = MODEL_PRICING_PER_MILLION.get(embedding_model, (0.20, 0.0))
    cost = (
        (prompt_tokens / 1_000_000.0) * in_rate
        + (completion_tokens / 1_000_000.0) * out_rate
        + (embed_tokens / 1_000_000.0) * emb_rate
    )
    return round(cost, 8)


def estimate_tokens(text: str) -> int:
    """Fast deterministic token approximation (~4 chars/token) for budgets and offline tests."""
    stripped = text.strip()
    if not stripped:
        return 0
    return max(1, (len(stripped) + 3) // 4)


@dataclass(slots=True)
class EmbeddingResult:
    vectors: list[list[float]]
    total_tokens: int
    model: str
    provider: str


@dataclass(slots=True)
class GenerationResult:
    text: str
    prompt_tokens: int
    completion_tokens: int
    model: str
    provider: str


@dataclass(slots=True)
class StreamEvent:
    delta: str = ""
    done: bool = False
    prompt_tokens: int = 0
    completion_tokens: int = 0
    model: str = ""
    provider: str = ""
    metadata: dict[str, str] = field(default_factory=dict)


class LLMProvider(Protocol):
    """Abstract interface implemented by live Gemini and offline deterministic test providers."""

    @property
    def provider_name(self) -> Literal["gemini", "offline_deterministic"]: ...

    @property
    def default_model(self) -> str: ...

    @property
    def lite_model(self) -> str: ...

    @property
    def embedding_model(self) -> str: ...

    @property
    def embedding_dimension(self) -> int: ...

    async def embed_texts(
        self,
        texts: list[str],
        *,
        task_type: TaskType = "RETRIEVAL_DOCUMENT",
    ) -> EmbeddingResult: ...

    async def generate_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> GenerationResult: ...

    def stream_generate_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        temperature: float = 0.1,
    ) -> AsyncIterator[StreamEvent]: ...

    async def aclose(self) -> None: ...
