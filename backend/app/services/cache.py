"""Cache abstraction with Redis backend and automatic in-memory TTL fallback."""

import json
import time
from abc import ABC, abstractmethod
from typing import Any, Optional, Tuple
import redis.asyncio as aioredis

from app.config import get_settings
from app.logging_config import get_logger

logger = get_logger(__name__)


class CacheBackend(ABC):
    @abstractmethod
    async def get(self, key: str) -> Optional[Any]: ...

    @abstractmethod
    async def set(self, key: str, value: Any, ttl_seconds: int = 600) -> None: ...


class MemoryCache(CacheBackend):
    """Thread/async-safe in-memory TTL cache for single-laptop or Redis-less operation."""

    def __init__(self) -> None:
        self._store: dict[str, Tuple[float, Any]] = {}

    async def get(self, key: str) -> Optional[Any]:
        item = self._store.get(key)
        if not item:
            return None
        expires_at, val = item
        if expires_at > 0 and time.time() > expires_at:
            self._store.pop(key, None)
            return None
        return val

    async def set(self, key: str, value: Any, ttl_seconds: int = 600) -> None:
        expires_at = time.time() + ttl_seconds if ttl_seconds > 0 else 0.0
        self._store[key] = (expires_at, value)


class ResilientCache(CacheBackend):
    """Uses Redis when reachable; falls back transparently to MemoryCache."""

    def __init__(self, redis_url: str) -> None:
        self._redis_url = redis_url
        self._memory = MemoryCache()
        self._redis: Optional[aioredis.Redis] = None
        self._redis_disabled = False

    async def _get_redis(self) -> Optional[aioredis.Redis]:
        if self._redis_disabled:
            return None
        if self._redis is None:
            try:
                client = aioredis.from_url(self._redis_url, decode_responses=True, socket_connect_timeout=1.0)
                await client.ping()
                self._redis = client
            except Exception as exc:
                logger.info(
                    "Redis unavailable, using in-memory TTL cache fallback",
                    extra={"extra_data": {"error": str(exc)}},
                )
                self._redis_disabled = True
                return None
        return self._redis

    async def get(self, key: str) -> Optional[Any]:
        r = await self._get_redis()
        if r is not None:
            try:
                raw = await r.get(key)
                return json.loads(raw) if raw is not None else None
            except Exception:
                self._redis_disabled = True
        return await self._memory.get(key)

    async def set(self, key: str, value: Any, ttl_seconds: int = 600) -> None:
        await self._memory.set(key, value, ttl_seconds)
        r = await self._get_redis()
        if r is not None:
            try:
                await r.set(key, json.dumps(value, default=str), ex=ttl_seconds if ttl_seconds > 0 else None)
            except Exception:
                self._redis_disabled = True


_cache_instance: Optional[ResilientCache] = None


def get_cache() -> ResilientCache:
    global _cache_instance
    if _cache_instance is None:
        _cache_instance = ResilientCache(get_settings().REDIS_URL)
    return _cache_instance
