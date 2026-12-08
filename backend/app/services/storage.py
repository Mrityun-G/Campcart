"""Media storage: validation, sanitisation and private object storage.

Every upload is:
  * size-limited while streaming (never fully buffered beyond the limit),
  * type-checked by magic bytes (the client-declared Content-Type is ignored),
  * for images: decoded, EXIF/GPS metadata stripped, orientation applied,
    downscaled and re-encoded as JPEG, with a thumbnail for feeds,
  * optionally scanned by ClamAV (CLAMAV_HOST),
  * written under a random, unguessable path in a PRIVATE bucket.
Reads go through short-lived signed URLs only.
"""
from __future__ import annotations

import hashlib
import io
import logging
import socket
import struct
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

import httpx
from fastapi import UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import get_settings
from app.core.errors import ApiError, bad_request
from app.core.security import sign_path

log = logging.getLogger("campcart.storage")

BUCKETS = {"avatars", "product-media", "transaction-evidence", "complaint-evidence", "message-images", "verification-docs"}
Image.MAX_IMAGE_PIXELS = 40_000_000  # decompression-bomb guard

IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}
VIDEO_MIMES = {"video/mp4", "video/quicktime", "video/webm"}
PDF_MIME = "application/pdf"
EXT = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "application/pdf": "pdf",
}


def sniff_mime(head: bytes) -> str | None:
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand == b"qt  ":
            return "video/quicktime"
        if brand in {b"heic", b"heix", b"mif1", b"msf1", b"avif"}:
            return None  # HEIC/AVIF stills are not accepted; the apps upload JPEG
        return "video/mp4"
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    if head.startswith(b"%PDF-"):
        return PDF_MIME
    return None


@dataclass
class StoredObject:
    bucket: str
    path: str
    mime_type: str
    size_bytes: int
    sha256: str
    width: int | None = None
    height: int | None = None
    thumb_path: str | None = None

    @property
    def kind(self) -> str:
        return "video" if self.mime_type in VIDEO_MIMES else ("image" if self.mime_type in IMAGE_MIMES else "file")


async def read_limited(upload: UploadFile, max_bytes: int) -> bytes:
    buf = bytearray()
    while True:
        chunk = await upload.read(1024 * 1024)
        if not chunk:
            break
        buf.extend(chunk)
        if len(buf) > max_bytes:
            raise ApiError(413, "file_too_large", f"File exceeds the {max_bytes // (1024 * 1024)} MB limit")
    if not buf:
        raise bad_request("empty_file", "The uploaded file is empty")
    return bytes(buf)


def _process_image(data: bytes, max_dim: int, thumb_dim: int | None) -> tuple[bytes, bytes | None, int, int]:
    try:
        with Image.open(io.BytesIO(data)) as probe:
            probe.verify()
        with Image.open(io.BytesIO(data)) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "L"):
                bg = Image.new("RGB", im.size, (255, 255, 255))
                if im.mode in ("RGBA", "LA", "P"):
                    im = im.convert("RGBA")
                    bg.paste(im, mask=im.split()[-1])
                else:
                    bg.paste(im.convert("RGB"))
                im = bg
            else:
                im = im.convert("RGB")
            im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            im.save(out, "JPEG", quality=82, optimize=True, progressive=True)  # no exif= => metadata stripped
            thumb_bytes = None
            if thumb_dim:
                t = im.copy()
                t.thumbnail((thumb_dim, thumb_dim), Image.Resampling.LANCZOS)
                tb = io.BytesIO()
                t.save(tb, "JPEG", quality=76, optimize=True, progressive=True)
                thumb_bytes = tb.getvalue()
            return out.getvalue(), thumb_bytes, im.width, im.height
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, SyntaxError) as exc:
        raise bad_request("invalid_image", "The image could not be read. Upload a JPEG, PNG or WebP photo.") from exc


def _clamav_scan(data: bytes) -> None:
    s = get_settings()
    if not s.clamav_host:
        return
    try:
        with socket.create_connection((s.clamav_host, s.clamav_port), timeout=20) as sock:
            sock.sendall(b"zINSTREAM\0")
            for i in range(0, len(data), 64 * 1024):
                chunk = data[i : i + 64 * 1024]
                sock.sendall(struct.pack("!L", len(chunk)) + chunk)
            sock.sendall(struct.pack("!L", 0))
            reply = sock.recv(4096).decode(errors="ignore")
    except OSError as exc:
        log.error("clamav unavailable: %s", exc)
        raise ApiError(503, "scanner_unavailable",
                       "File scanning is temporarily unavailable. Try again shortly.") from exc
    if "FOUND" in reply:
        raise bad_request("malware_detected", "This file was rejected by the security scanner")


# ----------------------------------------------------------------------------- backends
class LocalStorage:
    """Filesystem storage for development. URLs are HMAC-signed and served by /media."""

    def __init__(self, root: Path):
        self.root = root

    def _file(self, bucket: str, path: str) -> Path:
        assert bucket in BUCKETS
        p = (self.root / bucket / path).resolve()
        if not str(p).startswith(str((self.root / bucket).resolve())):
            raise bad_request("invalid_path", "Invalid path")
        return p

    def put(self, bucket: str, path: str, data: bytes, mime: str) -> None:
        f = self._file(bucket, path)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)

    def delete(self, bucket: str, path: str) -> None:
        try:
            self._file(bucket, path).unlink(missing_ok=True)
        except OSError:  # pragma: no cover
            log.warning("could not delete %s/%s", bucket, path)

    def read(self, bucket: str, path: str) -> bytes | None:
        f = self._file(bucket, path)
        return f.read_bytes() if f.is_file() else None

    def signed_urls(self, bucket: str, paths: list[str], ttl: int) -> dict[str, str]:
        exp = int(time.time()) + ttl
        # Round expiry to the minute so URLs are cache-friendly across requests.
        exp -= exp % 60
        return {p: f"/media/{bucket}/{p}?exp={exp}&sig={sign_path(f'{bucket}/{p}', exp)}" for p in paths}


class SupabaseStorage:
    """Supabase Storage via its REST API using the service-role key (server-side only)."""

    def __init__(self, url: str, service_key: str):
        if not url or not service_key:
            raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for STORAGE_PROVIDER=supabase")
        self.base = url.rstrip("/") + "/storage/v1"
        self.headers = {"Authorization": f"Bearer {service_key}", "apikey": service_key}

    def put(self, bucket: str, path: str, data: bytes, mime: str) -> None:
        r = httpx.post(
            f"{self.base}/object/{bucket}/{path}",
            content=data,
            headers={**self.headers, "Content-Type": mime, "x-upsert": "false"},
            timeout=60,
        )
        if r.status_code >= 300:
            log.error("supabase upload failed: %s %s", r.status_code, r.text[:200])
            raise ApiError(502, "storage_error", "Upload failed. Please try again.")

    def delete(self, bucket: str, path: str) -> None:
        httpx.request("DELETE", f"{self.base}/object/{bucket}", json={"prefixes": [path]}, headers=self.headers, timeout=20)

    def read(self, bucket: str, path: str) -> bytes | None:  # pragma: no cover - not used with Supabase
        return None

    def signed_urls(self, bucket: str, paths: list[str], ttl: int) -> dict[str, str]:
        if not paths:
            return {}
        r = httpx.post(
            f"{self.base}/object/sign/{bucket}", json={"expiresIn": ttl, "paths": paths}, headers=self.headers, timeout=20
        )
        if r.status_code >= 300:
            log.error("supabase sign failed: %s", r.status_code)
            return {}
        root = self.base
        return {item["path"]: f"{root}{item['signedURL']}" for item in r.json() if item.get("signedURL")}


_backend: LocalStorage | SupabaseStorage | None = None


def backend() -> LocalStorage | SupabaseStorage:
    global _backend
    if _backend is None:
        s = get_settings()
        _backend = (
            SupabaseStorage(s.supabase_url, s.supabase_service_role_key)
            if s.storage_provider == "supabase"
            else LocalStorage(Path(s.local_storage_dir))
        )
    return _backend


def reset_backend() -> None:
    global _backend
    _backend = None


# ----------------------------------------------------------------------------- public API
async def store_upload(
    upload: UploadFile,
    *,
    bucket: str,
    prefix: str,
    allow: set[str],
    max_bytes: int,
    image_max_dim: int = 1600,
    thumb_dim: int | None = None,
) -> StoredObject:
    data = await read_limited(upload, max_bytes)
    mime = sniff_mime(data[:32])
    if mime is None or mime not in allow:
        allowed = ", ".join(sorted(EXT[m] for m in allow))
        raise ApiError(415, "unsupported_media_type", f"Unsupported file type. Allowed: {allowed}")
    _clamav_scan(data)

    width = height = None
    thumb_bytes = None
    if mime in IMAGE_MIMES:
        data, thumb_bytes, width, height = _process_image(data, image_max_dim, thumb_dim)
        mime = "image/jpeg"

    name = uuid.uuid4().hex
    path = f"{prefix}/{name}.{EXT[mime]}"
    store = backend()
    store.put(bucket, path, data, mime)
    thumb_path = None
    if thumb_bytes:
        thumb_path = f"{prefix}/{name}.thumb.jpg"
        store.put(bucket, thumb_path, thumb_bytes, "image/jpeg")
    return StoredObject(
        bucket=bucket,
        path=path,
        mime_type=mime,
        size_bytes=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        width=width,
        height=height,
        thumb_path=thumb_path,
    )


def signed_urls(bucket: str, paths: list[str | None]) -> dict[str, str]:
    clean = sorted({p for p in paths if p})
    if not clean:
        return {}
    return backend().signed_urls(bucket, clean, get_settings().signed_url_ttl_seconds)


def signed_url(bucket: str, path: str | None) -> str | None:
    if not path:
        return None
    return signed_urls(bucket, [path]).get(path)


def delete_object(bucket: str, path: str | None) -> None:
    if path:
        backend().delete(bucket, path)
