"""
Shared one-time token store backed by Redis with a bounded in-memory TTL fallback.
Tokens are SHA-256 hashed before storage so raw tokens are never persisted in Redis or memory.
"""

import hashlib
import time

from app.cache.redis_client import REDIS_AVAILABLE, redis_client


class TokenStore:
    """TTL-protected one-time token store for password resets and email verification."""

    def __init__(self, prefix: str, ttl_seconds: int, max_mem_entries: int = 1000):
        self.prefix = prefix
        self.ttl_seconds = ttl_seconds
        self.max_mem_entries = max_mem_entries
        self._mem_tokens: dict[str, tuple[str, float]] = {}

    def _digest(self, token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def _redis_key(self, digest: str) -> str:
        return f"{self.prefix}:{digest}"

    def store(self, token: str, user_id: str) -> None:
        """Store a token -> user_id mapping with TTL."""
        digest = self._digest(token)
        if REDIS_AVAILABLE and redis_client:
            try:
                redis_client.setex(self._redis_key(digest), self.ttl_seconds, user_id)
                return
            except Exception:
                pass

        now = time.monotonic()
        expired = [k for k, (_, exp) in self._mem_tokens.items() if exp < now]
        for k in expired:
            self._mem_tokens.pop(k, None)

        if len(self._mem_tokens) >= self.max_mem_entries:
            oldest = min(self._mem_tokens, key=lambda k: self._mem_tokens[k][1])
            self._mem_tokens.pop(oldest, None)

        self._mem_tokens[digest] = (user_id, now + self.ttl_seconds)

    def consume(self, token: str) -> str | None:
        """Atomically pop a token and return user_id, or None if invalid/expired."""
        if not token:
            return None
        digest = self._digest(token)
        if REDIS_AVAILABLE and redis_client:
            try:
                key = self._redis_key(digest)
                if hasattr(redis_client, "getdel"):
                    user_id = redis_client.getdel(key)
                    if user_id:
                        return user_id
                else:
                    user_id = redis_client.get(key)
                    if user_id:
                        redis_client.delete(key)
                        return user_id
                return None
            except Exception:
                pass

        entry = self._mem_tokens.pop(digest, None)
        if not entry:
            return None
        user_id, exp = entry
        if exp < time.monotonic():
            return None
        return user_id

    def clear_memory(self) -> None:
        """Clear in-memory fallback store (useful in isolated tests)."""
        self._mem_tokens.clear()
