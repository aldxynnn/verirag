"""Bounded LRU sliding-window rate limiter middleware (tier-aware, IP-spoofing hardened)."""

from __future__ import annotations

import time
from collections import OrderedDict, deque
from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import Response


class BoundedSlidingWindowRateLimiter:
    """In-memory sliding-window limiter with bounded LRU bucket eviction."""

    def __init__(self, *, max_buckets: int = 10_000, window_seconds: float = 60.0) -> None:
        self._max_buckets = max(100, max_buckets)
        self._window_seconds = window_seconds
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def check(self, key: str, *, limit: int, now: float | None = None) -> tuple[bool, int, int]:
        """Return (allowed, remaining, retry_after_seconds)."""
        current = time.monotonic() if now is None else now
        cutoff = current - self._window_seconds

        bucket = self._buckets.get(key)
        if bucket is None:
            self._evict_if_needed(cutoff)
            bucket = deque()
            self._buckets[key] = bucket
        else:
            self._buckets.move_to_end(key)

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= limit:
            oldest = bucket[0]
            retry_after = max(1, int(oldest + self._window_seconds - current) + 1)
            return False, 0, retry_after

        bucket.append(current)
        remaining = max(0, limit - len(bucket))
        return True, remaining, 0

    def _evict_if_needed(self, cutoff: float) -> None:
        if len(self._buckets) < self._max_buckets:
            return
        # First pass: drop expired buckets from oldest side
        expired_keys: list[str] = []
        for k, q in self._buckets.items():
            if not q or q[-1] <= cutoff:
                expired_keys.append(k)
            if len(self._buckets) - len(expired_keys) < self._max_buckets:
                break
        for k in expired_keys:
            self._buckets.pop(k, None)
        # Second pass: LRU eviction if still full
        while len(self._buckets) >= self._max_buckets:
            self._buckets.popitem(last=False)

    @property
    def bucket_count(self) -> int:
        return len(self._buckets)


def extract_client_ip(request: Request) -> str:
    """Extract client IP safely, trusting the last proxy hop when behind Railway/Vercel."""
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        # Use rightmost non-empty hop appended by the trusted reverse proxy (Railway/Vercel).
        parts = [p.strip() for p in forwarded.split(",") if p.strip()]
        if parts:
            return parts[-1][:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Applies tiered per-IP rate limits (RL-TIER-A/B/C) across API routes."""

    def __init__(
        self,
        app: Any,
        *,
        query_rpm: int = 60,
        mutation_rpm: int = 12,
        read_rpm: int = 180,
        max_buckets: int = 10_000,
    ) -> None:
        super().__init__(app)
        self._limiter = BoundedSlidingWindowRateLimiter(max_buckets=max_buckets)
        self._query_rpm = query_rpm
        self._mutation_rpm = mutation_rpm
        self._read_rpm = read_rpm

    def _resolve_tier(self, method: str, path: str) -> tuple[str, int] | None:
        if not path.startswith("/api/"):
            return None
        if path in {"/api/query", "/api/extract"} and method == "POST":
            return ("RL-TIER-A", self._query_rpm)
        if path.startswith(
            ("/api/documents", "/api/account/login", "/api/account/register", "/api/audit/run")
        ) and method in {"POST", "DELETE"}:
            return ("RL-TIER-B", self._mutation_rpm)
        return ("RL-TIER-C", self._read_rpm)

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        if request.method == "OPTIONS":
            return await call_next(request)
        tier_info = self._resolve_tier(request.method, request.url.path)
        if tier_info is None:
            return await call_next(request)

        tier, limit = tier_info
        client_ip = extract_client_ip(request)
        allowed, remaining, retry_after = self._limiter.check(f"{tier}:{client_ip}", limit=limit)

        if not allowed:
            return JSONResponse(
                status_code=429,
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Tier": tier,
                },
                content={
                    "error": {
                        "code": "ERR_RATE_4291",
                        "message": f"Rate limit exceeded for {tier}. Retry after {retry_after}s.",
                        "retry_after_seconds": retry_after,
                    }
                },
            )

        response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        response.headers["X-RateLimit-Tier"] = tier
        return response
