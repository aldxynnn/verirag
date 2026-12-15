"""Unit tests for bounded LRU sliding-window rate limiter."""

from __future__ import annotations

from app.middleware.rate_limit import BoundedSlidingWindowRateLimiter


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
