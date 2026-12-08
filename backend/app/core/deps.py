"""Authentication & authorisation dependencies.

Every protected endpoint resolves the caller from a short-lived JWT *and* checks
that the session behind it is still live, so logout / suspension / password reset
take effect immediately. Student and admin tokens are not interchangeable.
"""
from __future__ import annotations

import ipaddress
import uuid
from collections.abc import Callable
from dataclasses import dataclass

import jwt
from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.errors import forbidden, unauthorized
from app.core.security import decode_access_token, utcnow
from app.db.session import get_db
from app.models import AdminUser, Student, UserSession

ALL_ADMIN_PERMISSIONS = (
    "students.read", "students.verify", "students.moderate",
    "products.review", "offers.read",
    "transactions.read", "transactions.resolve",
    "complaints.manage", "audit.read",
    "universities.manage", "settings.manage", "admins.manage",
)
ROLE_DEFAULT_PERMISSIONS = {
    "moderator": (
        "students.read", "students.verify", "students.moderate", "products.review", "offers.read",
        "transactions.read", "transactions.resolve", "complaints.manage", "audit.read",
    ),
    "support": ("students.read", "offers.read", "transactions.read", "complaints.manage"),
    "super_admin": ALL_ADMIN_PERMISSIONS,
}


@dataclass(frozen=True)
class Principal:
    type: str
    id: uuid.UUID
    session_id: uuid.UUID


def client_ip(request: Request) -> str | None:
    n = get_settings().trusted_proxy_count
    ip = request.client.host if request.client else None
    if n > 0:
        parts = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
        if len(parts) >= n:
            ip = parts[-n]
    try:
        return str(ipaddress.ip_address(ip)) if ip else None
    except ValueError:
        return None


def get_principal(request: Request, db: Session = Depends(get_db)) -> Principal:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise unauthorized()
    token = header[7:].strip()
    try:
        claims = decode_access_token(token)
    except jwt.ExpiredSignatureError:
        raise unauthorized("Your session has expired", "token_expired") from None
    except jwt.PyJWTError:
        raise unauthorized("Invalid credentials", "invalid_token") from None
    try:
        pid, sid = uuid.UUID(claims["sub"]), uuid.UUID(claims["sid"])
    except (ValueError, KeyError):
        raise unauthorized("Invalid credentials", "invalid_token") from None
    sess = db.get(UserSession, sid)
    if (
        sess is None
        or sess.revoked_at is not None
        or sess.expires_at < utcnow()
        or sess.principal_id != pid
        or sess.principal_type != claims["typ"]
    ):
        raise unauthorized("Your session has ended. Please sign in again.", "session_revoked")
    return Principal(type=claims["typ"], id=pid, session_id=sid)


# ----------------------------------------------------------------------------- students
def current_student(principal: Principal = Depends(get_principal), db: Session = Depends(get_db)) -> Student:
    if principal.type != "student":
        raise forbidden("This endpoint is for student accounts", "student_only")
    student = db.get(Student, principal.id)
    if student is None or student.deleted_at is not None:
        raise unauthorized("Account not found", "account_missing")
    if student.status == "blocked":
        raise forbidden("This account has been blocked", "account_blocked")
    return student


_STATUS_ERRORS = {
    "pending_verification": ("Your university verification is still pending", "verification_pending"),
    "rejected": ("Your university verification was rejected", "verification_rejected"),
    "suspended": ("Your account is suspended", "account_suspended"),
    "blocked": ("This account has been blocked", "account_blocked"),
}


def verified_student(student: Student = Depends(current_student)) -> Student:
    if student.status != "verified":
        msg, code = _STATUS_ERRORS.get(student.status, ("Account not verified", "not_verified"))
        raise forbidden(msg, code)
    if not student.university.is_active:
        raise forbidden("Your university is not currently active on CampCart", "university_inactive")
    return student


def seller_student(student: Student = Depends(verified_student)) -> Student:
    if "seller" not in student.role_set:
        raise forbidden("Enable selling on your profile to do this", "seller_role_required")
    return student


def buyer_student(student: Student = Depends(verified_student)) -> Student:
    if "buyer" not in student.role_set:
        raise forbidden("Enable buying on your profile to do this", "buyer_role_required")
    return student


# ----------------------------------------------------------------------------- admins
def current_admin(principal: Principal = Depends(get_principal), db: Session = Depends(get_db)) -> AdminUser:
    if principal.type != "admin":
        raise forbidden("Administrator access required", "admin_only")
    admin = db.get(AdminUser, principal.id)
    if admin is None or not admin.is_active:
        raise forbidden("Administrator access required", "admin_only")
    return admin


def admin_has(admin: AdminUser, perm: str) -> bool:
    return admin.role == "super_admin" or perm in admin.permission_set


def require_perm(*perms: str) -> Callable[..., AdminUser]:
    def dep(admin: AdminUser = Depends(current_admin)) -> AdminUser:
        missing = [p for p in perms if not admin_has(admin, p)]
        if missing:
            raise forbidden(f"Missing permission: {', '.join(missing)}", "permission_denied")
        return admin

    return dep


def admin_scope(admin: AdminUser) -> uuid.UUID | None:
    """University an admin is limited to (None = all universities)."""
    return admin.university_id
