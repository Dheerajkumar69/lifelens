"""
Per-account failed login tracking with exponential backoff lockout.
Uses Redis when available and falls back to a bounded in-memory store.
"""

from __future__ import annotations

import hashlib
import logging
import time

from app.cache.redis_client import get_redis_client, mark_redis_failure

logger = logging.getLogger("lifelens.auth")

LOCKOUT_THRESHOLD = 5
BASE_LOCKOUT_SECONDS = 15 * 60  # 15 minutes
MAX_LOCKOUT_SECONDS = 24 * 60 * 60  # 24 hours
ATTEMPT_WINDOW_SECONDS = 24 * 60 * 60  # 24 hours


_INCR_EXPIRE_LUA = (
    "local c = redis.call('INCR', KEYS[1]) "
    "if c == 1 or redis.call('TTL', KEYS[1]) == -1 then "
    "redis.call('EXPIRE', KEYS[1], ARGV[1]) end "
    "return c"
)


class LoginLockoutTracker:
    """Tracks per-account failed login attempts and enforces exponential backoff lockouts."""

    def __init__(self, max_mem_entries: int = 2000):
        self.max_mem_entries = max_mem_entries
        # email_digest -> {"fails": int, "locked_until": float, "expires_at": float}
        self._mem_state: dict[str, dict[str, float | int]] = {}

    @staticmethod
    def _digest(email: str) -> str:
        normalized = (email or "").strip().lower()
        return hashlib.sha256(normalized.encode("utf-8")).hexdigest()

    @staticmethod
    def compute_lockout_seconds(fail_count: int) -> int | None:
        """
        Return lockout duration in seconds if fail_count triggers a lockout, else None.
        5 fails -> 15 min, 10 fails -> 30 min, 15 fails -> 60 min (or exponential on subsequent fails).
        """
        if fail_count < LOCKOUT_THRESHOLD:
            return None
        exponent = fail_count - LOCKOUT_THRESHOLD
        duration = BASE_LOCKOUT_SECONDS * (2 ** exponent)
        return min(duration, MAX_LOCKOUT_SECONDS)

    async def check_locked(self, email: str) -> int | None:
        """Return remaining lockout seconds if the account is currently locked, else None."""
        digest = self._digest(email)
        client = await get_redis_client()
        if client is not None:
            try:
                ttl = await client.ttl(f"login_lock:{digest}")
                if ttl and ttl > 0:
                    return int(ttl)
                return None
            except Exception as exc:
                mark_redis_failure()
                logger.warning("Redis login lockout check failed; using in-memory fallback (%s)", type(exc).__name__)

        now = time.monotonic()
        entry = self._mem_state.get(digest)
        if not entry:
            return None
        locked_until = float(entry.get("locked_until", 0.0))
        if locked_until > now:
            return max(1, int(locked_until - now))
        if float(entry.get("expires_at", 0.0)) < now:
            self._mem_state.pop(digest, None)
        return None

    async def record_failure(self, email: str) -> tuple[int, int | None]:
        """
        Increment failed login counter for email.
        Returns (fail_count, newly_triggered_lockout_seconds_or_None).
        """
        digest = self._digest(email)
        client = await get_redis_client()
        if client is not None:
            try:
                fail_key = f"login_fail:{digest}"
                fails = int(await client.eval(_INCR_EXPIRE_LUA, 1, fail_key, ATTEMPT_WINDOW_SECONDS))
                lock_seconds = self.compute_lockout_seconds(fails)
                if lock_seconds is not None:
                    await client.setex(f"login_lock:{digest}", lock_seconds, "1")
                return fails, lock_seconds
            except Exception as exc:
                mark_redis_failure()
                logger.warning("Redis login lockout check failed; using in-memory fallback (%s)", type(exc).__name__)

        now = time.monotonic()
        expired = [k for k, v in self._mem_state.items() if float(v.get("expires_at", 0.0)) < now]
        for k in expired:
            self._mem_state.pop(k, None)

        if digest not in self._mem_state and len(self._mem_state) >= self.max_mem_entries:
            oldest = min(self._mem_state, key=lambda k: float(self._mem_state[k].get("expires_at", 0.0)))
            self._mem_state.pop(oldest, None)

        entry = self._mem_state.get(digest) or {"fails": 0, "locked_until": 0.0, "expires_at": now + ATTEMPT_WINDOW_SECONDS}
        fails = int(entry["fails"]) + 1
        entry["fails"] = fails
        entry["expires_at"] = now + ATTEMPT_WINDOW_SECONDS

        lock_seconds = self.compute_lockout_seconds(fails)
        if lock_seconds is not None:
            entry["locked_until"] = now + lock_seconds
        self._mem_state[digest] = entry
        return fails, lock_seconds

    async def reset(self, email: str) -> None:
        """Clear failed login tracking and any active lockout after a successful login."""
        digest = self._digest(email)
        client = await get_redis_client()
        if client is not None:
            try:
                await client.delete(f"login_fail:{digest}", f"login_lock:{digest}")
            except Exception as exc:
                mark_redis_failure()
                logger.warning("Redis login lockout check failed; using in-memory fallback (%s)", type(exc).__name__)
        self._mem_state.pop(digest, None)

    def clear_memory(self) -> None:
        """Clear in-memory fallback state (for isolated tests)."""
        self._mem_state.clear()


login_lockout = LoginLockoutTracker()
