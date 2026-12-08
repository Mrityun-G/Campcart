"""Administrator authentication — separate identity space, shorter sessions, TOTP MFA."""
from __future__ import annotations

import pyotp
from fastapi import APIRouter, Depends, Request
from pydantic import Field
from sqlalchemy.orm import Session

from app.core import ratelimit
from app.core.deps import ALL_ADMIN_PERMISSIONS, Principal, admin_has, client_ip, current_admin, get_principal
from app.core.errors import bad_request, forbidden, unauthorized
from app.core.security import decrypt_field, encrypt_field, utcnow
from app.db.session import get_db
from app.models import AdminUser
from app.schemas import AdminLoginIn, RefreshIn, StrictModel
from app.services import sessions
from app.services.audit import audit
from app.services.auth_provider import provider

router = APIRouter(prefix="/admin/auth", tags=["admin-auth"])


class CodeIn(StrictModel):
    code: str = Field(pattern=r"^\d{6}$")


def admin_out(a: AdminUser) -> dict:
    return {
        "id": str(a.id),
        "email": a.email,
        "full_name": a.full_name,
        "role": a.role,
        "university_id": str(a.university_id) if a.university_id else None,
        "permissions": [p for p in ALL_ADMIN_PERMISSIONS if admin_has(a, p)],
        "mfa_enabled": a.mfa_enabled,
        "last_login_at": a.last_login_at,
    }


@router.post("/login")
def admin_login(body: AdminLoginIn, request: Request, db: Session = Depends(get_db)):
    ratelimit.hit("admin-login", client_ip(request) or "unknown", 8, 60)
    sessions.check_lockout(db, "admin", body.email)
    admin_id = provider().authenticate(db, "admin", body.email, body.password)
    admin = db.get(AdminUser, admin_id) if admin_id else None
    if admin is None or not admin.is_active:
        from sqlalchemy import select

        known = db.scalar(select(AdminUser.id).where(AdminUser.email == body.email))
        sessions.record_failed_login(db, "admin", body.email, known)
        db.commit()
        raise unauthorized("Incorrect email or password", "invalid_credentials")
    if admin.mfa_enabled:
        if not body.otp:
            raise unauthorized("Enter the 6-digit code from your authenticator app", "mfa_required")
        secret = decrypt_field(admin.mfa_secret_enc or "")
        if not secret or not pyotp.TOTP(secret).verify(body.otp, valid_window=1):
            sessions.record_failed_login(db, "admin", body.email, admin.id)
            db.commit()
            raise unauthorized("That authenticator code is incorrect", "invalid_mfa")
    tokens = sessions.issue(db, "admin", admin.id)
    admin.last_login_at = utcnow()
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.login", entity_type="admin", entity_id=admin.id,
          severity="notice", metadata={"mfa": admin.mfa_enabled})
    db.commit()
    db.refresh(admin)
    return {**tokens, "admin": admin_out(admin)}


@router.post("/refresh")
def admin_refresh(body: RefreshIn, request: Request, db: Session = Depends(get_db)):
    ratelimit.hit("admin-refresh", client_ip(request) or "unknown", 30, 60)
    tokens, admin_id = sessions.rotate(db, body.refresh_token, "admin")
    admin = db.get(AdminUser, admin_id)
    if admin is None or not admin.is_active:
        db.rollback()
        raise unauthorized("Session expired. Please sign in again.", "session_expired")
    db.commit()
    return tokens


@router.post("/logout")
def admin_logout(principal: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    if principal.type != "admin":
        raise forbidden("Administrator access required", "admin_only")
    sessions.revoke(db, principal.session_id, "logout")
    db.commit()
    return {"ok": True}


@router.get("/me")
def admin_me(admin: AdminUser = Depends(current_admin)):
    return admin_out(admin)


@router.post("/mfa/setup")
def mfa_setup(admin: AdminUser = Depends(current_admin), db: Session = Depends(get_db)):
    if admin.mfa_enabled:
        raise bad_request("mfa_enabled", "Two-factor authentication is already on")
    secret = pyotp.random_base32()
    admin.mfa_secret_enc = encrypt_field(secret)
    db.commit()
    uri = pyotp.TOTP(secret).provisioning_uri(name=admin.email, issuer_name="CampCart Admin")
    return {"secret": secret, "otpauth_url": uri}


@router.post("/mfa/enable")
def mfa_enable(body: CodeIn, principal: Principal = Depends(get_principal), admin: AdminUser = Depends(current_admin),
               db: Session = Depends(get_db)):
    secret = decrypt_field(admin.mfa_secret_enc or "")
    if not secret:
        raise bad_request("mfa_not_setup", "Start setup first")
    if not pyotp.TOTP(secret).verify(body.code, valid_window=1):
        raise bad_request("invalid_mfa", "That code is incorrect")
    admin.mfa_enabled = True
    # Every other session must re-authenticate with the second factor.
    from sqlalchemy import update

    from app.models import UserSession

    db.execute(update(UserSession).where(UserSession.principal_type == "admin", UserSession.principal_id == admin.id,
                                         UserSession.id != principal.session_id, UserSession.revoked_at.is_(None))
               .values(revoked_at=utcnow(), revoked_reason="mfa_enabled"))
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.mfa_enabled", entity_type="admin",
          entity_id=admin.id, severity="notice")
    db.commit()
    return {"ok": True, "mfa_enabled": True}


@router.post("/mfa/disable")
def mfa_disable(body: CodeIn, admin: AdminUser = Depends(current_admin), db: Session = Depends(get_db)):
    secret = decrypt_field(admin.mfa_secret_enc or "")
    if not admin.mfa_enabled or not secret or not pyotp.TOTP(secret).verify(body.code, valid_window=1):
        raise bad_request("invalid_mfa", "That code is incorrect")
    admin.mfa_enabled, admin.mfa_secret_enc = False, None
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.mfa_disabled", entity_type="admin",
          entity_id=admin.id, severity="warning")
    db.commit()
    return {"ok": True, "mfa_enabled": False}
