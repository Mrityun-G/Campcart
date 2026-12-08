"""Typed access to the system_settings table with a short in-process cache."""
from __future__ import annotations

import threading
import time
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import SystemSetting

DEFAULTS: dict[str, Any] = {
    "offers.expiry_hours": 48,
    "listings.expiry_days": 60,
    "listings.min_images": 2,
    "listings.max_images": 10,
    "listings.max_videos": 3,
    "media.max_image_mb": 10,
    "media.max_video_mb": 50,
    "payments.methods": ["cash", "upi", "other_offline"],
    "messages.per_minute": 20,
    "messages.per_day": 400,
    "offers.per_hour": 30,
    "audit.retention_days": 730,
}

_cache: dict[str, Any] = {}
_cache_at = 0.0
_lock = threading.Lock()
TTL = 30.0


def _load(db: Session) -> dict[str, Any]:
    global _cache, _cache_at
    with _lock:
        if time.monotonic() - _cache_at < TTL and _cache:
            return _cache
    rows = db.execute(select(SystemSetting.key, SystemSetting.value)).all()
    with _lock:
        _cache = {**DEFAULTS, **{k: v for k, v in rows}}
        _cache_at = time.monotonic()
        return _cache


def get_setting(db: Session, key: str) -> Any:
    return _load(db).get(key, DEFAULTS.get(key))


def all_settings(db: Session) -> dict[str, Any]:
    return dict(_load(db))


def invalidate() -> None:
    global _cache_at
    with _lock:
        _cache_at = 0.0
