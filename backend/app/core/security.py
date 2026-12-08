"""Cryptographic primitives: passwords, JWTs, refresh tokens, OTPs, field encryption."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta

import bcrypt
import jwt
from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings

JWT_ALG = "HS256"
JWT_AUDIENCE = "campcart"


def utcnow() -> datetime:
    return datetime.now(UTC)


# ----------------------------------------------------------------------------- passwords
def hash_password(password: str) -> str:
    # bcrypt only uses the first 72 bytes; pre-hash so long passphrases are not truncated.
    digest = base64.b64encode(hashlib.sha256(password.encode()).digest())
    return bcrypt.hashpw(digest, bcrypt.gensalt(rounds=12)).decode()


def verify_password(password: str, password_hash: str) -> bool:
    digest = base64.b64encode(hashlib.sha256(password.encode()).digest())
    try:
        return bcrypt.checkpw(digest, password_hash.encode())
    except ValueError:
        return False


# A constant hash to compare against when the account does not exist (timing equalisation).
_DUMMY_HASH: str | None = None


def dummy_verify(password: str) -> None:
    global _DUMMY_HASH
    if _DUMMY_HASH is None:
        _DUMMY_HASH = hash_password(secrets.token_urlsafe(16))
    verify_password(password, _DUMMY_HASH)


# ----------------------------------------------------------------------------- JWT
def create_access_token(principal_type: str, principal_id: uuid.UUID, session_id: uuid.UUID) -> tuple[str, int]:
    s = get_settings()
    now = utcnow()
    ttl = s.access_token_minutes * 60
    payload = {
        "iss": s.jwt_issuer,
        "aud": JWT_AUDIENCE,
        "sub": str(principal_id),
        "typ": principal_type,
        "sid": str(session_id),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl)).timestamp()),
        "jti": secrets.token_hex(8),
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=JWT_ALG), ttl


def decode_access_token(token: str) -> dict:
    s = get_settings()
    return jwt.decode(
        token,
        s.jwt_secret,
        algorithms=[JWT_ALG],
        audience=JWT_AUDIENCE,
        issuer=s.jwt_issuer,
        options={"require": ["exp", "sub", "typ", "sid", "iss", "aud"]},
    )


# ----------------------------------------------------------------------------- opaque tokens
def new_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ----------------------------------------------------------------------------- OTP
def new_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp(email: str, purpose: str, code: str) -> str:
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, f"{email}|{purpose}|{code}".encode(), hashlib.sha256).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


# ----------------------------------------------------------------------------- signed media URLs (local storage)
def sign_path(path: str, expires: int) -> str:
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, f"media|{path}|{expires}".encode(), hashlib.sha256).hexdigest()[:40]


# ----------------------------------------------------------------------------- field encryption
def _fernet() -> Fernet:
    key = get_settings().encryption_key
    if not key:
        # Development fallback derived from the JWT secret. Production requires ENCRYPTION_KEY.
        key = base64.urlsafe_b64encode(hashlib.sha256(("enc|" + get_settings().jwt_secret).encode()).digest()).decode()
    return Fernet(key.encode())


def encrypt_field(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt_field(value: str) -> str | None:
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken:
        return None
