"""Serves files for STORAGE_PROVIDER=local using short-lived HMAC-signed URLs.
(With Supabase, clients receive Supabase signed URLs and this route is unused.)"""
from __future__ import annotations

import mimetypes
import time

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse

from app.config import get_settings
from app.core.errors import ApiError, not_found
from app.core.security import constant_time_equals, sign_path
from app.services import storage

router = APIRouter(tags=["media"], include_in_schema=False)


@router.get("/media/{bucket}/{path:path}")
def serve_media(bucket: str, path: str, exp: int = Query(...), sig: str = Query(..., max_length=64)):
    if get_settings().storage_provider != "local" or bucket not in storage.BUCKETS or ".." in path:
        raise not_found("File")
    if exp < int(time.time()):
        raise ApiError(403, "link_expired", "This link has expired")
    if not constant_time_equals(sig, sign_path(f"{bucket}/{path}", exp)):
        raise ApiError(403, "invalid_signature", "Invalid link")
    backend = storage.backend()
    assert isinstance(backend, storage.LocalStorage)
    f = backend._file(bucket, path)
    if not f.is_file():
        raise not_found("File")
    mime = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
    max_age = max(0, exp - int(time.time()))
    return FileResponse(
        f,
        media_type=mime,
        headers={
            "Cache-Control": f"private, max-age={max_age}",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "attachment" if mime == "application/pdf" else "inline",
        },
    )
