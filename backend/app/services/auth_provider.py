"""Identity providers.

The backend always issues its own short-lived session tokens. The provider
only answers "is this password right?" and "is this email code right?":

  * LocalAuthProvider    — bcrypt hashes in auth_credentials, OTP codes in otp_codes,
                           delivered by SMTP (or the dev console).
  * SupabaseAuthProvider — Supabase Auth (GoTrue) does sign-up, email OTP and password
                           checks; the Supabase user id becomes the student/admin id, so
                           RLS policies using auth.uid() line up with our rows.
                           Requires SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY,
                           and Supabase email templates that include {{ .Token }}.
"""
from __future__ import annotations

import logging
import uuid
from datetime import timedelta

import httpx
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.errors import ApiError, bad_request, conflict
from app.core.security import (
    constant_time_equals,
    dummy_verify,
    hash_otp,
    hash_password,
    new_otp,
    utcnow,
    verify_password,
)
from app.models import AuthCredential, OtpCode
from app.services.delivery import send_email

log = logging.getLogger("campcart.auth")

OTP_RESEND_COOLDOWN_S = 45


class LocalAuthProvider:
    name = "local"

    def create_identity(self, db: Session, principal_type: str, email: str, password: str) -> uuid.UUID:
        existing = db.scalar(
            select(AuthCredential).where(AuthCredential.principal_type == principal_type, AuthCredential.email == email)
        )
        if existing:
            raise conflict("email_taken", "An account with this email already exists")
        pid = uuid.uuid4()
        db.add(AuthCredential(principal_type=principal_type, principal_id=pid, email=email, password_hash=hash_password(password)))
        return pid

    def authenticate(self, db: Session, principal_type: str, email: str, password: str) -> uuid.UUID | None:
        cred = db.scalar(
            select(AuthCredential).where(AuthCredential.principal_type == principal_type, AuthCredential.email == email)
        )
        if cred is None:
            dummy_verify(password)  # equalise timing so emails cannot be enumerated
            return None
        return cred.principal_id if verify_password(password, cred.password_hash) else None

    # -- OTP ------------------------------------------------------------------
    def send_code(self, db: Session, email: str, purpose: str) -> str | None:
        s = get_settings()
        last = db.scalar(
            select(OtpCode).where(OtpCode.email == email, OtpCode.purpose == purpose).order_by(OtpCode.created_at.desc()).limit(1)
        )
        if last and (utcnow() - last.created_at).total_seconds() < OTP_RESEND_COOLDOWN_S:
            raise ApiError(429, "otp_cooldown", "Please wait a moment before requesting another code")
        # Invalidate older unused codes for this purpose.
        db.execute(
            update(OtpCode)
            .where(OtpCode.email == email, OtpCode.purpose == purpose, OtpCode.consumed_at.is_(None))
            .values(consumed_at=utcnow())
        )
        code = new_otp()
        db.add(
            OtpCode(
                email=email,
                purpose=purpose,
                code_hash=hash_otp(email, purpose, code),
                expires_at=utcnow() + timedelta(minutes=s.otp_ttl_minutes),
            )
        )
        subject = "Your CampCart verification code" if purpose == "verify_email" else "Reset your CampCart password"
        body = (
            f"Your CampCart code is {code}.\n\nIt expires in {s.otp_ttl_minutes} minutes. "
            "CampCart staff will never ask you for this code."
        )
        delivered = send_email(email, subject, body)
        if not delivered and s.app_env == "production":
            raise ApiError(503, "email_unavailable", "We could not send the email right now. Try again shortly.")
        return code if (s.dev_expose_otp and s.app_env != "production") else None

    def check_code(self, db: Session, email: str, purpose: str, code: str) -> bool:
        s = get_settings()
        otp = db.scalar(
            select(OtpCode)
            .where(OtpCode.email == email, OtpCode.purpose == purpose, OtpCode.consumed_at.is_(None))
            .order_by(OtpCode.created_at.desc())
            .limit(1)
            .with_for_update()
        )
        if otp is None or otp.expires_at < utcnow():
            return False
        if otp.attempts >= s.otp_max_attempts:
            return False
        if constant_time_equals(otp.code_hash, hash_otp(email, purpose, code.strip())):
            otp.consumed_at = utcnow()
            return True
        otp.attempts += 1
        return False

    def send_verification(self, db: Session, email: str) -> str | None:
        return self.send_code(db, email, "verify_email")

    def verify_email(self, db: Session, email: str, code: str) -> bool:
        return self.check_code(db, email, "verify_email", code)

    def start_password_reset(self, db: Session, email: str) -> str | None:
        return self.send_code(db, email, "reset_password")

    def complete_password_reset(self, db: Session, principal_type: str, email: str, code: str, new_password: str) -> bool:
        if not self.check_code(db, email, "reset_password", code):
            return False
        cred = db.scalar(
            select(AuthCredential).where(AuthCredential.principal_type == principal_type, AuthCredential.email == email)
        )
        if cred is None:
            return False
        cred.password_hash = hash_password(new_password)
        cred.password_changed_at = utcnow()
        return True

    def set_password(self, db: Session, principal_type: str, principal_id: uuid.UUID, email: str, password: str) -> None:
        cred = db.scalar(
            select(AuthCredential).where(
                AuthCredential.principal_type == principal_type, AuthCredential.principal_id == principal_id
            )
        )
        if cred:
            cred.password_hash = hash_password(password)
            cred.password_changed_at = utcnow()
        else:
            db.add(AuthCredential(principal_type=principal_type, principal_id=principal_id, email=email,
                                  password_hash=hash_password(password)))


class SupabaseAuthProvider:  # pragma: no cover - requires live Supabase credentials
    name = "supabase"

    def __init__(self) -> None:
        s = get_settings()
        if not (s.supabase_url and s.supabase_anon_key and s.supabase_service_role_key):
            raise RuntimeError("AUTH_PROVIDER=supabase requires SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY")
        self.base = s.supabase_url.rstrip("/") + "/auth/v1"
        self.anon = {"apikey": s.supabase_anon_key, "Content-Type": "application/json"}
        self.service = {
            "apikey": s.supabase_service_role_key,
            "Authorization": f"Bearer {s.supabase_service_role_key}",
            "Content-Type": "application/json",
        }

    def _post(self, path: str, json: dict, headers: dict) -> httpx.Response:
        return httpx.post(self.base + path, json=json, headers=headers, timeout=20)

    def create_identity(self, db: Session, principal_type: str, email: str, password: str) -> uuid.UUID:
        if principal_type == "admin":
            r = self._post("/admin/users", {"email": email, "password": password, "email_confirm": True}, self.service)
            if r.status_code >= 300:
                raise conflict("email_taken", "Could not create the administrator identity")
            return uuid.UUID(r.json()["id"])
        r = self._post("/signup", {"email": email, "password": password}, self.anon)
        if r.status_code >= 300:
            raise bad_request("signup_failed", "Registration failed. Check the email and password requirements.")
        body = r.json()
        user = body.get("user") or body
        if not user.get("id") or (user.get("identities") == []):
            raise conflict("email_taken", "An account with this email already exists")
        return uuid.UUID(user["id"])

    def authenticate(self, db: Session, principal_type: str, email: str, password: str) -> uuid.UUID | None:
        r = self._post("/token?grant_type=password", {"email": email, "password": password}, self.anon)
        if r.status_code != 200:
            return None
        return uuid.UUID(r.json()["user"]["id"])

    def send_verification(self, db: Session, email: str) -> str | None:
        self._post("/resend", {"type": "signup", "email": email}, self.anon)
        return None

    def verify_email(self, db: Session, email: str, code: str) -> bool:
        r = self._post("/verify", {"type": "signup", "email": email, "token": code.strip()}, self.anon)
        if r.status_code == 200:
            return True
        r = self._post("/verify", {"type": "email", "email": email, "token": code.strip()}, self.anon)
        return r.status_code == 200

    def start_password_reset(self, db: Session, email: str) -> str | None:
        self._post("/recover", {"email": email}, self.anon)
        return None

    def complete_password_reset(self, db: Session, principal_type: str, email: str, code: str, new_password: str) -> bool:
        r = self._post("/verify", {"type": "recovery", "email": email, "token": code.strip()}, self.anon)
        if r.status_code != 200:
            return False
        token = r.json().get("access_token")
        r2 = httpx.put(
            self.base + "/user",
            json={"password": new_password},
            headers={**self.anon, "Authorization": f"Bearer {token}"},
            timeout=20,
        )
        return r2.status_code == 200

    def set_password(self, db: Session, principal_type: str, principal_id: uuid.UUID, email: str, password: str) -> None:
        httpx.put(f"{self.base}/admin/users/{principal_id}", json={"password": password}, headers=self.service, timeout=20)


_provider: LocalAuthProvider | SupabaseAuthProvider | None = None


def provider() -> LocalAuthProvider | SupabaseAuthProvider:
    global _provider
    if _provider is None:
        _provider = SupabaseAuthProvider() if get_settings().auth_provider == "supabase" else LocalAuthProvider()
    return _provider


def reset_provider() -> None:
    global _provider
    _provider = None
