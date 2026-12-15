"""Unit tests for bounded LRU sliding-window rate limiter, XFF IP extraction, and 429 CORS."""

from __future__ import annotations

from types import SimpleNamespace
from typing import cast

from app.config import Settings
from app.main import create_app
from app.middleware.rate_limit import BoundedSlidingWindowRateLimiter, extract_client_ip
from fastapi import Request
from httpx import ASGITransport, AsyncClient


def _fake_request(*, xff: str | None = None, client_host: str | None = "127.0.0.1") -> Request:
    headers = {"x-forwarded-for": xff} if xff is not None else {}
    client = SimpleNamespace(host=client_host) if client_host is not None else None
    return cast(Request, SimpleNamespace(headers=headers, client=client))


def test_rate_limiter_enforces_limit_and_recovers_after_window() -> None:
    limiter = BoundedSlidingWindowRateLimiter(max_buckets=100, window_seconds=60.0)
    t = 1000.0
    for i in range(3):
        allowed, remaining, retry = limiter.check("RL-TIER-A:10.0.0.1", limit=3, now=t + i)
        assert allowed is True
        assert remaining == 2 - i
        assert retry == 0

    blocked, remaining, retry = limiter.check("RL-TIER-A:10.0.0.1", limit=3, now=t + 5)
    assert blocked is False
    assert remaining == 0
    assert retry >= 55

    # After sliding window passes, requests succeed again
    recovered, remaining, _ = limiter.check("RL-TIER-A:10.0.0.1", limit=3, now=t + 65)
    assert recovered is True
    assert remaining == 2


def test_rate_limiter_caps_buckets_under_spoofed_ip_flood() -> None:
    limiter = BoundedSlidingWindowRateLimiter(max_buckets=100, window_seconds=60.0)
    for idx in range(250):
        limiter.check(f"RL-TIER-A:192.168.1.{idx}", limit=60, now=1000.0 + idx * 0.01)
    assert limiter.bucket_count <= 100


def test_extract_client_ip_uses_rightmost_trusted_proxy_hop() -> None:
    req_multi = _fake_request(xff="10.0.0.1, 198.51.100.7, 203.0.113.50")
    assert extract_client_ip(req_multi) == "203.0.113.50"

    req_trailing = _fake_request(xff="1.2.3.4, 203.0.113.50 , ")
    assert extract_client_ip(req_trailing) == "203.0.113.50"

    req_single = _fake_request(xff="203.0.113.10")
    assert extract_client_ip(req_single) == "203.0.113.10"

    req_no_xff = _fake_request(xff=None, client_host="198.51.100.42")
    assert extract_client_ip(req_no_xff) == "198.51.100.42"


async def test_spoofed_leftmost_xff_cannot_bypass_rate_limit() -> None:
    app = create_app(
        settings=Settings(
            provider_mode="offline_test",
            gemini_api_key="",
            rate_limit_mutation_rpm=2,
            cors_allow_origins="https://verirag-rho.vercel.app",
        ),
        seed_on_startup=False,
    )
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        # Rotating leftmost spoofed IP while rightmost proxy hop stays constant must still throttle
        r1 = await client.delete(
            "/api/documents/not-a-uuid",
            headers={"X-Forwarded-For": "10.0.0.1, 203.0.113.99"},
        )
        r2 = await client.delete(
            "/api/documents/not-a-uuid",
            headers={"X-Forwarded-For": "10.0.0.2, 203.0.113.99"},
        )
        r3 = await client.delete(
            "/api/documents/not-a-uuid",
            headers={"X-Forwarded-For": "10.0.0.3, 203.0.113.99"},
        )

    assert r1.status_code == 400
    assert r2.status_code == 400
    assert r3.status_code == 429
    assert r3.json()["error"]["code"] == "ERR_RATE_4291"


async def test_rate_limit_429_preserves_cors_headers() -> None:
    allowed_origin = "https://verirag-rho.vercel.app"
    app = create_app(
        settings=Settings(
            provider_mode="offline_test",
            gemini_api_key="",
            rate_limit_mutation_rpm=2,
            cors_allow_origins=allowed_origin,
        ),
        seed_on_startup=False,
    )
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        for _ in range(2):
            ok_resp = await client.delete(
                "/api/documents/not-a-uuid",
                headers={"Origin": allowed_origin, "X-Forwarded-For": "203.0.113.42"},
            )
            assert ok_resp.status_code == 400
            assert ok_resp.headers.get("access-control-allow-origin") == allowed_origin

        limited = await client.delete(
            "/api/documents/not-a-uuid",
            headers={"Origin": allowed_origin, "X-Forwarded-For": "203.0.113.42"},
        )
        blocked_origin = await client.delete(
            "/api/documents/not-a-uuid",
            headers={"Origin": "https://evil.example", "X-Forwarded-For": "203.0.113.42"},
        )

    assert limited.status_code == 429
    assert limited.headers.get("access-control-allow-origin") == allowed_origin
    assert limited.headers.get("x-ratelimit-tier") == "RL-TIER-B"
    assert limited.json()["error"]["code"] == "ERR_RATE_4291"

    assert blocked_origin.status_code == 429
    assert "access-control-allow-origin" not in blocked_origin.headers
