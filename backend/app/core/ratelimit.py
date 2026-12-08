"""Sliding-window rate limiter.

In-memory and per-process: correct for a single API instance (the Render
starter deployment). For horizontal scaling swap `_store` for Redis — the
interface (`hit`) stays the same. Business-critical limits (messages, offers,
login lockout) are additionally enforced from the database, so they hold
across instances regardless.
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from app.config import get_settings
from app.core.errors import too_many

_lock = threading.Lock()
_store: dict[str, deque[float]] = defaultdict(deque)


def hit(bucket: str, key: str, limit: int, window_seconds: int) -> None:
    if not get_settings().rate_limit_enabled:
        return
    now = time.monotonic()
    k = f"{bucket}:{key}"
    with _lock:
        q = _store[k]
        while q and q[0] <= now - window_seconds:
            q.popleft()
        if len(q) >= limit:
            retry = int(window_seconds - (now - q[0])) + 1
            raise too_many(retry_after=retry)
        q.append(now)
        if len(_store) > 50_000:  # crude memory guard
            for stale in [kk for kk, v in _store.items() if not v][:10_000]:
                _store.pop(stale, None)


def reset() -> None:
    with _lock:
        _store.clear()
