"""Live Google Gemini REST API provider (async httpx, header auth, Matryoshka L2 normalization)."""

from __future__ import annotations

import asyncio
import json
import logging
import math
from collections.abc import AsyncIterator
from typing import Any, Literal

import httpx

from app.config import Settings
from app.providers.base import (
    EmbeddingResult,
    GenerationResult,
    StreamEvent,
    TaskType,
    estimate_tokens,
)

logger = logging.getLogger(__name__)

RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({429, 500, 502, 503, 504})


def _l2_normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vector))
    if norm <= 1e-12:
        return vector
    return [v / norm for v in vector]


class GeminiProviderError(RuntimeError):
    """Raised when the Gemini API fails after bounded retries."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class GeminiProvider:
    """Async REST provider targeting active Gemini 3.x models & gemini-embedding-2."""

    def __init__(self, settings: Settings) -> None:
        if not settings.gemini_api_key.strip():
            raise ValueError("GeminiProvider requires a non-empty GEMINI_API_KEY.")
        self._api_key = settings.gemini_api_key.strip()
        self._base_url = settings.gemini_api_base_url.rstrip("/")
        self._default_model = settings.gemini_model
        self._lite_model = settings.gemini_lite_model
        self._embedding_model = settings.gemini_embedding_model
        self._embedding_dimension = settings.embedding_dimension
        self._primary_timeout_seconds = settings.gemini_primary_timeout_seconds
        self._client = httpx.AsyncClient(
            timeout=httpx.Timeout(settings.gemini_timeout_seconds, connect=10.0),
            headers={
                "x-goog-api-key": self._api_key,
                "Content-Type": "application/json",
            },
        )

    @property
    def provider_name(self) -> Literal["gemini", "offline_deterministic"]:
        return "gemini"

    @property
    def default_model(self) -> str:
        return self._default_model

    @property
    def lite_model(self) -> str:
        return self._lite_model

    @property
    def embedding_model(self) -> str:
        return self._embedding_model

    @property
    def embedding_dimension(self) -> int:
        return self._embedding_dimension

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _post_with_retry(
        self,
        url: str,
        payload: dict[str, Any],
        *,
        max_attempts: int = 3,
        timeout_seconds: float | None = None,
    ) -> dict[str, Any]:
        last_error: Exception | None = None
        req_timeout = (
            httpx.Timeout(timeout_seconds, connect=min(10.0, timeout_seconds))
            if timeout_seconds is not None
            else None
        )
        for attempt in range(1, max_attempts + 1):
            try:
                if req_timeout is not None:
                    response = await self._client.post(url, json=payload, timeout=req_timeout)
                else:
                    response = await self._client.post(url, json=payload)
                if response.status_code in RETRYABLE_STATUS_CODES and attempt < max_attempts:
                    delay = 0.6 * (2 ** (attempt - 1))
                    logger.warning(
                        "Gemini transient HTTP error, retrying",
                        extra={
                            "extra_fields": {"status": response.status_code, "attempt": attempt}
                        },
                    )
                    await asyncio.sleep(delay)
                    continue
                if response.status_code >= 400:
                    detail = response.text[:300]
                    raise GeminiProviderError(
                        f"Gemini API request failed with HTTP {response.status_code}: {detail}",
                        status_code=response.status_code,
                    )
                data: dict[str, Any] = response.json()
                return data
            except httpx.HTTPError as exc:
                last_error = exc
                if attempt < max_attempts:
                    await asyncio.sleep(0.5 * attempt)
                    continue
                raise GeminiProviderError(
                    f"Gemini transport error: {exc.__class__.__name__}"
                ) from exc
        raise GeminiProviderError(f"Gemini API failed after retries: {last_error}")

    async def embed_texts(
        self,
        texts: list[str],
        *,
        task_type: TaskType = "RETRIEVAL_DOCUMENT",
    ) -> EmbeddingResult:
        if not texts:
            return EmbeddingResult(
                vectors=[],
                total_tokens=0,
                model=self._embedding_model,
                provider=self.provider_name,
            )

        vectors: list[list[float]] = []
        total_tokens = sum(estimate_tokens(t) for t in texts)
        batch_size = 50

        for start in range(0, len(texts), batch_size):
            batch = texts[start : start + batch_size]
            if len(batch) == 1:
                url = f"{self._base_url}/models/{self._embedding_model}:embedContent"
                payload: dict[str, Any] = {
                    "model": f"models/{self._embedding_model}",
                    "content": {"parts": [{"text": batch[0]}]},
                    "taskType": task_type,
                    "outputDimensionality": self._embedding_dimension,
                }
                data = await self._post_with_retry(url, payload)
                raw_vec = data.get("embedding", {}).get("values", [])
                if len(raw_vec) != self._embedding_dimension:
                    raise GeminiProviderError(
                        f"PGV-204: expected {self._embedding_dimension} dims, got {len(raw_vec)}"
                    )
                vectors.append(_l2_normalize([float(x) for x in raw_vec]))
            else:
                url = f"{self._base_url}/models/{self._embedding_model}:batchEmbedContents"
                requests_payload = [
                    {
                        "model": f"models/{self._embedding_model}",
                        "content": {"parts": [{"text": item}]},
                        "taskType": task_type,
                        "outputDimensionality": self._embedding_dimension,
                    }
                    for item in batch
                ]
                data = await self._post_with_retry(url, {"requests": requests_payload})
                embeddings = data.get("embeddings", [])
                if len(embeddings) != len(batch):
                    raise GeminiProviderError(
                        f"Batch embedding count mismatch: expected {len(batch)}, got {len(embeddings)}"
                    )
                for emb in embeddings:
                    raw_vec = emb.get("values", [])
                    if len(raw_vec) != self._embedding_dimension:
                        raise GeminiProviderError(
                            f"PGV-204: expected {self._embedding_dimension} dims, got {len(raw_vec)}"
                        )
                    vectors.append(_l2_normalize([float(x) for x in raw_vec]))

        return EmbeddingResult(
            vectors=vectors,
            total_tokens=total_tokens,
            model=self._embedding_model,
            provider=self.provider_name,
        )

    def _build_generate_payload(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        temperature: float,
        json_mode: bool = False,
    ) -> dict[str, Any]:
        generation_config: dict[str, Any] = {
            "temperature": temperature,
            "maxOutputTokens": 1400,
        }
        if json_mode:
            generation_config["responseMimeType"] = "application/json"
            generation_config["maxOutputTokens"] = 4096
        return {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": generation_config,
        }

    @staticmethod
    def _extract_candidate_text(payload: dict[str, Any]) -> str:
        candidates = payload.get("candidates", [])
        if not candidates:
            return ""
        parts = candidates[0].get("content", {}).get("parts", [])
        return "".join(str(p.get("text", "")) for p in parts if isinstance(p, dict))

    @staticmethod
    def _extract_usage(payload: dict[str, Any]) -> tuple[int, int]:
        usage = payload.get("usageMetadata", {})
        prompt_tokens = int(usage.get("promptTokenCount", 0) or 0)
        completion_tokens = int(usage.get("candidatesTokenCount", 0) or 0)
        return prompt_tokens, completion_tokens

    async def generate_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> GenerationResult:
        requested = model or self._default_model
        candidate_models = [requested]
        if requested != self._lite_model:
            candidate_models.append(self._lite_model)

        payload = self._build_generate_payload(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            temperature=temperature,
            json_mode=json_mode,
        )

        last_exc: GeminiProviderError | None = None
        for idx, target_model in enumerate(candidate_models):
            url = f"{self._base_url}/models/{target_model}:generateContent"
            has_fallback = idx + 1 < len(candidate_models)
            try:
                # Fail fast on primary when a lite fallback exists (avoids 3x45s hang on congestion)
                data = await self._post_with_retry(
                    url,
                    payload,
                    max_attempts=1 if has_fallback else 3,
                    timeout_seconds=self._primary_timeout_seconds if has_fallback else None,
                )
                text = self._extract_candidate_text(data).strip()
                prompt_tokens, completion_tokens = self._extract_usage(data)
                if prompt_tokens == 0:
                    prompt_tokens = estimate_tokens(system_prompt + user_prompt)
                if completion_tokens == 0:
                    completion_tokens = estimate_tokens(text)
                return GenerationResult(
                    text=text,
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                    model=target_model,
                    provider=self.provider_name,
                )
            except GeminiProviderError as exc:
                last_exc = exc
                if (
                    exc.status_code in RETRYABLE_STATUS_CODES or exc.status_code is None
                ) and idx + 1 < len(candidate_models):
                    logger.warning(
                        "Primary Gemini model unavailable; falling back to lite tier",
                        extra={
                            "extra_fields": {
                                "failed_model": target_model,
                                "fallback_model": candidate_models[idx + 1],
                                "status": exc.status_code,
                            }
                        },
                    )
                    continue
                raise

        raise last_exc or GeminiProviderError("Gemini generation failed.")

    async def stream_generate_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        temperature: float = 0.1,
    ) -> AsyncIterator[StreamEvent]:
        requested = model or self._default_model
        candidate_models = [requested]
        if requested != self._lite_model:
            candidate_models.append(self._lite_model)

        payload = self._build_generate_payload(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            temperature=temperature,
            json_mode=False,
        )

        for idx, target_model in enumerate(candidate_models):
            url = f"{self._base_url}/models/{target_model}:streamGenerateContent?alt=sse"
            has_fallback = idx + 1 < len(candidate_models)
            stream_timeout = (
                httpx.Timeout(
                    self._primary_timeout_seconds, connect=min(10.0, self._primary_timeout_seconds)
                )
                if has_fallback
                else None
            )
            prompt_tokens = 0
            completion_tokens = 0
            accumulated: list[str] = []

            try:
                stream_kwargs: dict[str, Any] = {"json": payload}
                if stream_timeout is not None:
                    stream_kwargs["timeout"] = stream_timeout
                async with self._client.stream("POST", url, **stream_kwargs) as response:
                    if response.status_code >= 400:
                        body = (await response.aread()).decode("utf-8", errors="replace")[:300]
                        if response.status_code in RETRYABLE_STATUS_CODES and idx + 1 < len(
                            candidate_models
                        ):
                            logger.warning(
                                "Primary Gemini stream unavailable; falling back to lite tier",
                                extra={
                                    "extra_fields": {
                                        "failed_model": target_model,
                                        "fallback_model": candidate_models[idx + 1],
                                        "status": response.status_code,
                                    }
                                },
                            )
                            continue
                        raise GeminiProviderError(
                            f"Gemini stream failed with HTTP {response.status_code}: {body}",
                            status_code=response.status_code,
                        )
                    async for line in response.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        raw_json = line[5:].strip()
                        if not raw_json or raw_json == "[DONE]":
                            continue
                        try:
                            chunk = json.loads(raw_json)
                        except json.JSONDecodeError:
                            continue
                        p_tok, c_tok = self._extract_usage(chunk)
                        if p_tok > 0:
                            prompt_tokens = p_tok
                        if c_tok > 0:
                            completion_tokens = c_tok
                        delta = self._extract_candidate_text(chunk)
                        if delta:
                            accumulated.append(delta)
                            yield StreamEvent(
                                delta=delta,
                                done=False,
                                model=target_model,
                                provider=self.provider_name,
                            )
            except httpx.HTTPError as exc:
                if has_fallback and not accumulated:
                    logger.warning(
                        "Primary Gemini stream transport error; falling back to lite tier",
                        extra={
                            "extra_fields": {
                                "failed_model": target_model,
                                "fallback_model": candidate_models[idx + 1],
                                "error": exc.__class__.__name__,
                            }
                        },
                    )
                    continue
                raise GeminiProviderError(
                    f"Gemini streaming transport error: {exc.__class__.__name__}"
                ) from exc

            full_text = "".join(accumulated)
            yield StreamEvent(
                delta="",
                done=True,
                prompt_tokens=prompt_tokens or estimate_tokens(system_prompt + user_prompt),
                completion_tokens=completion_tokens or estimate_tokens(full_text),
                model=target_model,
                provider=self.provider_name,
            )
            return
