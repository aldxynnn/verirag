"""Pydantic v2 request and response schemas for VeriRAG HTTP API."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    postgres_connected: bool
    postgres_latency_ms: float
    pgvector_enabled: bool
    pgvector_version: str | None
    documents_count: int
    chunks_count: int
    provider: Literal["gemini", "offline_deterministic"]
    llm_model: str
    lite_model: str
    embedding_model: str
    embedding_dimension: int
    openapi_enabled: bool


class DocumentItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    doc_slug: str
    title: str
    filename: str
    source_type: Literal["pdf", "markdown"]
    is_builtin: bool
    content_hash: str
    byte_size: int
    page_count: int
    chunk_count: int
    embedding_model: str
    created_at: datetime


class DocumentListResponse(BaseModel):
    documents: list[DocumentItem]
    total_documents: int
    total_chunks: int


class DocumentIngestResponse(BaseModel):
    document: DocumentItem
    deduplicated: bool
    reembedded: bool


class DocumentDeleteResponse(BaseModel):
    deleted_id: str
    doc_slug: str


class QueryRequest(BaseModel):
    document_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=500)
    query: str = Field(min_length=2, max_length=2000)
    retrieval_mode: Literal["vector_only", "hybrid_rrf"] = "hybrid_rrf"
    top_k: int = Field(default=5, ge=1, le=10)
    rerank: bool = True
    model_tier: Literal["standard", "lite"] = "standard"
    stream: bool = True


class ChunkEvidenceItem(BaseModel):
    chunk_id: str
    document_id: str | None = None
    doc_slug: str
    title: str
    page: int
    section: str
    citation_key: str
    vector_score: float
    lexical_score: float
    rrf_score: float
    vector_rank: int | None = None
    lexical_rank: int | None = None
    exact_match_boost: float = 0.0
    snippet: str


class TraceItem(BaseModel):
    request_id: str
    endpoint: str
    query_text: str
    retrieval_mode: str
    rerank_enabled: bool
    provider: str
    model: str
    top_k_chunks: list[dict[str, Any]]
    embed_ms: float
    retrieve_ms: float
    llm_ms: float
    total_ms: float
    prompt_tokens: int
    completion_tokens: int
    estimated_cost_usd: float
    citations_found: list[str]
    invalid_citations: list[str]
    citation_check_passed: bool
    refused: bool
    refusal_reason: str | None
    injection_detected: bool
    extract_schema: str | None = None
    extract_attempts: int | None = None
    answer_preview: str = ""
    created_at: datetime | None = None


class TraceListResponse(BaseModel):
    traces: list[TraceItem]
    total_count: int
    refusal_count: int
    injection_count: int
    avg_total_ms: float


class QueryResponse(BaseModel):
    request_id: str
    answer: str
    retrieval_mode: Literal["vector_only", "hybrid_rrf"]
    provider: str
    model: str
    refused: bool
    refusal_reason: str | None
    injection_detected: bool
    citations_found: list[str]
    valid_citations: list[str]
    invalid_citations: list[str]
    citation_check_passed: bool
    chunks: list[dict[str, Any]]
    trace: dict[str, Any]


class ExtractRequest(BaseModel):
    query: str = Field(min_length=2, max_length=2000)
    schema_name: Literal["incident_report", "policy_requirement", "architecture_spec"] = (
        "incident_report"
    )
    retrieval_mode: Literal["vector_only", "hybrid_rrf"] = "hybrid_rrf"
    top_k: int = Field(default=5, ge=1, le=10)
    rerank: bool = True
    model_tier: Literal["standard", "lite"] = "standard"


class ExtractResponse(BaseModel):
    request_id: str
    schema_name: Literal["incident_report", "policy_requirement", "architecture_spec"]
    data: dict[str, Any] | None
    refused: bool
    refusal_reason: str | None
    injection_detected: bool
    attempts: int
    validation_errors: list[str]
    citations_valid: list[str]
    invalid_citations: list[str]
    trace: dict[str, Any]


class EvalLatestResponse(BaseModel):
    available: bool
    source: Literal["database", "artifact", "none"]
    benchmark: dict[str, Any] | None
