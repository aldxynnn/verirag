"""Application configuration powered by Pydantic Settings v2."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEPRECATED_MODELS: frozenset[str] = frozenset(
    {
        "gemini-2.5-flash",
        "gemini-2.5-pro",
        "gemini-2.0-flash",
        "gemini-1.5-flash",
        "gemini-1.5-pro",
        "text-embedding-004",
    }
)


class Settings(BaseSettings):
    """Runtime settings with fail-fast validation for production and model hygiene."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Database
    database_url: str = Field(
        default="postgresql+asyncpg://verirag:verirag_dev_password@localhost:5435/verirag",
        description="PostgreSQL async SQLAlchemy URL (postgresql+asyncpg://...)",
    )

    # LLM & Embedding Provider (Active Gemini models as of Dec 2026)
    gemini_api_key: str = Field(default="")
    gemini_model: str = Field(default="gemini-3.8-flash")
    gemini_lite_model: str = Field(default="gemini-3.5-flash-lite")
    gemini_embedding_model: str = Field(default="gemini-embedding-2")
    embedding_dimension: int = Field(default=768, ge=128, le=2000)
    provider_mode: Literal["auto", "gemini", "offline_test"] = Field(default="auto")
    gemini_api_base_url: str = Field(default="https://generativelanguage.googleapis.com/v1beta")
    gemini_primary_timeout_seconds: float = Field(default=18.0, ge=5.0, le=90.0)
    gemini_timeout_seconds: float = Field(default=45.0, ge=5.0, le=180.0)

    # Retrieval & Guardrail thresholds
    rrf_k: int = Field(default=60, ge=1, le=500)
    rrf_vector_weight: float = Field(default=0.60, ge=0.0, le=1.0)
    rrf_lexical_weight: float = Field(default=0.40, ge=0.0, le=1.0)
    default_top_k: int = Field(default=5, ge=1, le=20)
    retrieval_candidate_limit: int = Field(default=20, ge=5, le=100)
    min_vector_score_threshold: float = Field(default=0.67, ge=0.0, le=1.0)
    min_lexical_score_threshold: float = Field(default=0.05, ge=0.0, le=10.0)
    min_rrf_score_threshold: float = Field(default=0.014, ge=0.0, le=1.0)
    max_extract_retries: int = Field(default=2, ge=0, le=5)

    # Security & runtime
    app_env: Literal["development", "test", "production"] = Field(default="development")
    openapi_enabled: bool = Field(default=False)
    cors_allow_origins: str = Field(default="http://localhost:3000,http://127.0.0.1:3000")
    rate_limit_requests_per_minute: int = Field(default=60, ge=5, le=10000)
    rate_limit_mutation_rpm: int = Field(default=12, ge=2, le=1000)
    rate_limit_read_rpm: int = Field(default=180, ge=10, le=10000)
    rate_limit_max_buckets: int = Field(default=10_000, ge=100, le=100_000)
    max_upload_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=50 * 1024 * 1024)

    # Seed & Evaluation files
    audit_examples: bool = Field(default=True)
    auto_seed_corpus: bool = Field(default=True)
    corpus_dir: str = Field(default="../corpus")
    eval_results_path: str = Field(default="../evals/results/latest_benchmark.json")
    log_level: str = Field(default="INFO")

    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        """Accept postgres:// or postgresql:// URLs from Railway/Supabase and convert to asyncpg."""
        raw = str(value).strip()
        if raw.startswith("postgres://"):
            return "postgresql+asyncpg://" + raw[len("postgres://") :]
        if raw.startswith("postgresql://") and "+asyncpg" not in raw:
            return "postgresql+asyncpg://" + raw[len("postgresql://") :]
        return raw

    @field_validator("gemini_model", "gemini_lite_model", "gemini_embedding_model")
    @classmethod
    def reject_deprecated_models(cls, value: str) -> str:
        cleaned = value.strip()
        if cleaned.lower() in DEPRECATED_MODELS:
            raise ValueError(
                f"Model '{cleaned}' is deprecated/retired. Use an active Gemini model "
                "(e.g. gemini-3.8-flash, gemini-3.5-flash-lite, gemini-embedding-2)."
            )
        return cleaned

    @model_validator(mode="after")
    def validate_provider_requirements(self) -> Settings:
        if self.provider_mode == "gemini" and not self.gemini_api_key.strip():
            raise ValueError(
                "PROVIDER_MODE=gemini requires a non-empty GEMINI_API_KEY environment variable."
            )
        return self

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_allow_origins.split(",") if origin.strip()]

    @property
    def resolved_provider_name(self) -> Literal["gemini", "offline_deterministic"]:
        if self.provider_mode == "offline_test":
            return "offline_deterministic"
        if self.gemini_api_key.strip():
            return "gemini"
        return "offline_deterministic"

    @property
    def corpus_path(self) -> Path:
        candidate = Path(self.corpus_dir)
        if candidate.is_absolute():
            return candidate
        return (Path(__file__).resolve().parent.parent / candidate).resolve()

    @property
    def eval_results_file(self) -> Path:
        candidate = Path(self.eval_results_path)
        if candidate.is_absolute():
            return candidate
        return (Path(__file__).resolve().parent.parent / candidate).resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
