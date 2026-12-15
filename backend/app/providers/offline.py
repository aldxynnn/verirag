"""Deterministic offline provider strictly for unit tests and CI without GEMINI_API_KEY.

IMPORTANT: Every response emitted by this provider is explicitly tagged
`provider="offline_deterministic"` and `model="offline-deterministic-v1"` so it
can NEVER be mistaken for live Gemini evaluation metrics.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections.abc import AsyncIterator
from typing import Literal

from app.config import Settings
from app.providers.base import (
    EmbeddingResult,
    GenerationResult,
    StreamEvent,
    TaskType,
    estimate_tokens,
)

TOKEN_RE = re.compile(r"[a-z0-9]+")
EVIDENCE_BLOCK_RE = re.compile(
    r'<chunk\s+citation="([^"]+)"\s+section="([^"]*)">\s*(.*?)\s*</chunk>',
    re.DOTALL,
)
QUERY_TAG_RE = re.compile(r"<user_query>\s*(.*?)\s*</user_query>", re.DOTALL)
SCHEMA_TAG_RE = re.compile(r"<schema_name>\s*([a-z_]+)\s*</schema_name>", re.DOTALL)
STOPWORDS: frozenset[str] = frozenset(
    {
        "the",
        "and",
        "for",
        "that",
        "with",
        "this",
        "from",
        "are",
        "was",
        "were",
        "what",
        "when",
        "where",
        "which",
        "how",
        "does",
        "into",
        "about",
        "your",
        "have",
        "has",
        "not",
        "but",
        "can",
        "all",
        "any",
        "its",
        "per",
        "under",
    }
)


def _deterministic_hash_vector(text: str, dim: int) -> list[float]:
    """Build a normalized feature-hashed vector (word unigrams + char 4-grams).

    Uses pure hashing without external ML weights so CI and unit tests run
    deterministically in <5ms while keeping cosine similarity meaningful for tests.
    """
    vec = [0.0] * dim
    normalized = text.lower()
    words = [w for w in TOKEN_RE.findall(normalized) if len(w) >= 2 and w not in STOPWORDS]

    features: list[tuple[str, float]] = []
    for w in words:
        features.append((f"w:{w}", 1.5))
        if len(w) >= 5:
            for idx in range(len(w) - 3):
                features.append((f"c:{w[idx : idx + 4]}", 0.35))
    for i in range(len(words) - 1):
        features.append((f"b:{words[i]}_{words[i + 1]}", 1.2))

    if not features:
        vec[0] = 1.0
        return vec

    for feat, weight in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        raw_int = int.from_bytes(digest, "big")
        bucket = raw_int % dim
        sign = 1.0 if (raw_int & 1) == 0 else -1.0
        vec[bucket] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-12:
        vec[0] = 1.0
        return vec
    return [v / norm for v in vec]


def _extract_best_sentences(
    query: str, chunks: list[tuple[str, str, str]]
) -> list[tuple[str, str]]:
    query_terms = {t for t in TOKEN_RE.findall(query.lower()) if len(t) >= 2 and t not in STOPWORDS}
    scored: list[tuple[float, str, str]] = []
    for citation, _section, body in chunks:
        sentences = re.split(r"(?<=[.!?])\s+|\n+", body.strip())
        for sent in sentences:
            cleaned = sent.strip().lstrip("-*• ").strip()
            if len(cleaned) < 25:
                continue
            sent_terms = set(TOKEN_RE.findall(cleaned.lower()))
            overlap = len(query_terms & sent_terms)
            if overlap == 0:
                continue
            score = overlap / max(1.0, math.sqrt(len(query_terms) + 1.0))
            scored.append((score, citation, cleaned))
    scored.sort(key=lambda item: item[0], reverse=True)
    selected: list[tuple[str, str]] = []
    seen_texts: set[str] = set()
    for _score, citation, sent in scored:
        key = sent[:80].lower()
        if key in seen_texts:
            continue
        seen_texts.add(key)
        selected.append((citation, sent))
        if len(selected) >= 3:
            break
    return selected


class DeterministicOfflineProvider:
    """Offline test double providing deterministic embeddings and grounded extractive responses."""

    def __init__(self, settings: Settings) -> None:
        self._dim = settings.embedding_dimension
        self._model = "offline-deterministic-v1"

    @property
    def provider_name(self) -> Literal["gemini", "offline_deterministic"]:
        return "offline_deterministic"

    @property
    def default_model(self) -> str:
        return self._model

    @property
    def lite_model(self) -> str:
        return self._model

    @property
    def embedding_model(self) -> str:
        return self._model

    @property
    def embedding_dimension(self) -> int:
        return self._dim

    async def aclose(self) -> None:
        return None

    async def embed_texts(
        self,
        texts: list[str],
        *,
        task_type: TaskType = "RETRIEVAL_DOCUMENT",
    ) -> EmbeddingResult:
        _ = task_type
        vectors = [_deterministic_hash_vector(text, self._dim) for text in texts]
        tokens = sum(estimate_tokens(t) for t in texts)
        return EmbeddingResult(
            vectors=vectors,
            total_tokens=tokens,
            model=self._model,
            provider=self.provider_name,
        )

    def _synthesize_answer(self, user_prompt: str) -> str:
        query_match = QUERY_TAG_RE.search(user_prompt)
        query = query_match.group(1).strip() if query_match else user_prompt
        chunks = EVIDENCE_BLOCK_RE.findall(user_prompt)
        if not chunks:
            return "INSUFFICIENT_EVIDENCE: No supporting document passages were retrieved."
        selected = _extract_best_sentences(query, chunks)
        if not selected:
            return "INSUFFICIENT_EVIDENCE: Retrieved passages do not contain evidence answering this query."
        lines = [f"{sentence} [{citation}]" for citation, sentence in selected]
        return " ".join(lines)

    def _synthesize_json(self, user_prompt: str) -> str:
        schema_match = SCHEMA_TAG_RE.search(user_prompt)
        schema_name = schema_match.group(1).strip() if schema_match else "architecture_spec"
        chunks = EVIDENCE_BLOCK_RE.findall(user_prompt)
        citations = sorted({c[0] for c in chunks[:3]})
        combined = "\n".join(c[2] for c in chunks[:3])

        if schema_name == "incident_report":
            inc_match = re.search(r"INC-\d{4}-\d{4}", combined)
            sev_match = re.search(r"SEV-[123]", combined)
            payload = {
                "incident_id": inc_match.group(0) if inc_match else "UNSPECIFIED",
                "severity": sev_match.group(0) if sev_match else "SEV-2",
                "summary": (
                    chunks[0][2][:220].strip() if chunks else "No incident details retrieved."
                ),
                "root_causes": [
                    line.strip("-* ")
                    for line in combined.splitlines()
                    if "root cause" in line.lower()
                    or "missing" in line.lower()
                    or "drift" in line.lower()
                ][:3]
                or ["See cited evidence for root cause details."],
                "action_items": [
                    line.strip("-* ")
                    for line in combined.splitlines()
                    if "AI-" in line or "ANALYZE" in line
                ][:4]
                or ["Verify remediation steps in cited postmortem."],
                "citations": citations,
            }
            return json.dumps(payload)

        if schema_name == "policy_requirement":
            pol_match = re.search(
                r"(SEC-POL-\d{4}-\d{2}|AI-QA-\d{2}|REL-CHK-\d{4}-\d{2})", combined
            )
            req_lines = [
                line.strip("-* ")
                for line in combined.splitlines()
                if any(k in line.lower() for k in ("must", "rotate", "limit", "tier", "within"))
            ][:4]
            payload = {
                "policy_id": pol_match.group(0) if pol_match else "CORPUS-POLICY",
                "scope": chunks[0][1] if chunks else "Retrieved corpus evidence",
                "requirements": [
                    {
                        "rule": item[:180],
                        "enforcement": "Mandatory per cited policy section",
                        "citation": citations[0] if citations else "unknown:p.1",
                    }
                    for item in (req_lines or ["Grounded policy rule from retrieved evidence."])
                ],
                "citations": citations,
            }
            return json.dumps(payload)

        # Default: architecture_spec
        kv_pairs: dict[str, str] = {}
        for m in re.finditer(
            r"`?([a-zA-Z_][a-zA-Z0-9_.-]{2,32})`?\s*=\s*`?([^\s,;)`]+)`?", combined
        ):
            kv_pairs[m.group(1)] = m.group(2)
            if len(kv_pairs) >= 6:
                break
        if not kv_pairs:
            kv_pairs["retrieval_mode"] = "hybrid_rrf"
        payload = {
            "component": chunks[0][1] if chunks else "RAG Pipeline",
            "parameters": kv_pairs,
            "slos": [
                line.strip("-* ")
                for line in combined.splitlines()
                if any(
                    k in line.lower() for k in ("ms", "p95", "rpo", "rto", "recall", "mb", "mib")
                )
            ][:4]
            or ["Measured SLOs documented in cited specification."],
            "citations": citations,
        }
        return json.dumps(payload)

    async def generate_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> GenerationResult:
        _ = (model, temperature)
        text = (
            self._synthesize_json(user_prompt)
            if json_mode
            else self._synthesize_answer(user_prompt)
        )
        return GenerationResult(
            text=text,
            prompt_tokens=estimate_tokens(system_prompt + user_prompt),
            completion_tokens=estimate_tokens(text),
            model=self._model,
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
        result = await self.generate_text(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            model=model,
            temperature=temperature,
            json_mode=False,
        )
        words = result.text.split(" ")
        for idx, word in enumerate(words):
            suffix = "" if idx == len(words) - 1 else " "
            yield StreamEvent(
                delta=word + suffix,
                done=False,
                model=result.model,
                provider=result.provider,
            )
        yield StreamEvent(
            delta="",
            done=True,
            prompt_tokens=result.prompt_tokens,
            completion_tokens=result.completion_tokens,
            model=result.model,
            provider=result.provider,
        )
