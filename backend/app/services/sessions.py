"""Session issuance, refresh-token rotation and revocation."""
from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.errors import too_many, unauthorized
from app.core.security import create_access_token, hash_token, new_refresh_token, utcnow
from app.models import AuditLog, UserSession
from app.services.audit import _valid_ip, audit, email_fingerprint, request_ip

# A refresh token reused within this window after rotation is treated as a benign
# race (two requests refreshing at once), not as theft.
REUSE_GRACE_SECONDS = 30


def _ttl(principal_type: str) -> timedelta:
    s = get_settings()
    return timedelta(days=s.student_refresh_days) if principal_type == "student" else timedelta(hours=s.admin_refresh_hours)


def issue(db: Session, principal_type: str, principal_id: uuid.UUID) -> dict:
    refresh = new_refresh_token()
    sess = UserSession(
        id=uuid.uuid4(),
        principal_type=principal_type,
        principal_id=principal_id,
        refresh_token_hash=hash_token(refresh),
        ip_address=_valid_ip(request_ip.get()),
        expires_at=utcnow() + _ttl(principal_type),
    )
    db.add(sess)
    db.flush()
    access, ttl = create_access_token(principal_type, principal_id, sess.id)
    return {"access_token": access, "refresh_token": refresh, "token_type": "bearer", "expires_in": ttl}


def rotate(db: Session, refresh_token: str, principal_type: str) -> tuple[dict, uuid.UUID]:
    sess = db.scalar(
        select(UserSession).where(UserSession.refresh_token_hash == hash_token(refresh_token)).with_for_update()
    )
    if sess is None or sess.principal_type != principal_type:
        raise unauthorized("Session expired. Please sign in again.", "session_expired")
    now = utcnow()
    if sess.revoked_at is not None:
        if sess.revoked_reason == "rotated" and (now - sess.revoked_at).total_seconds() > REUSE_GRACE_SECONDS:
            # Refresh-token reuse long after rotation => likely stolen. Kill every session.
            revoke_all(db, principal_type, sess.principal_id, "refresh_token_reuse")
            audit(db, actor_role=principal_type, actor_id=sess.principal_id, action="auth.refresh_reuse_detected",
                  entity_type="session", entity_id=sess.id, severity="warning")
            db.commit()
        raise unauthorized("Session expired. Please sign in again.", "session_expired")
    if sess.expires_at < now:
        raise unauthorized("Session expired. Please sign in again.", "session_expired")
    sess.revoked_at = now
    sess.revoked_reason = "rotated"
    tokens = issue(db, principal_type, sess.principal_id)
    return tokens, sess.principal_id


def revoke(db: Session, session_id: uuid.UUID, reason: str) -> None:
    db.execute(
        update(UserSession)
        .where(UserSession.id == session_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=utcnow(), revoked_reason=reason)
    )


def revoke_all(db: Session, principal_type: str, principal_id: uuid.UUID, reason: str) -> None:
    db.execute(
        update(UserSession)
        .where(
            UserSession.principal_type == principal_type,
            UserSession.principal_id == principal_id,
            UserSession.revoked_at.is_(None),
        )
        .values(revoked_at=utcnow(), revoked_reason=reason)
    )


def check_lockout(db: Session, principal_type: str, email: str) -> None:
    s = get_settings()
    since = utcnow() - timedelta(minutes=s.login_lockout_minutes)
    failures = db.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(
            AuditLog.action == f"auth.{principal_type}_login_failed",
            AuditLog.created_at > since,
            AuditLog.metadata_["email_fp"].astext == email_fingerprint(email),
        )
    )
    if failures >= s.login_max_failures:
        raise too_many(
            f"Too many failed sign-in attempts. Try again in {s.login_lockout_minutes} minutes or reset your password.",
            retry_after=s.login_lockout_minutes * 60,
        )


def record_failed_login(db: Session, principal_type: str, email: str, principal_id: uuid.UUID | None) -> None:
    from app.services.notify import notify_admins

    audit(
        db,
        actor_role="anonymous",
        actor_id=None,
        action=f"auth.{principal_type}_login_failed",
        entity_type=principal_type,
        entity_id=principal_id,
        severity="warning" if principal_type == "admin" else "notice",
        metadata={"email_fp": email_fingerprint(email)},
    )
    db.flush()
    s = get_settings()
    since = utcnow() - timedelta(minutes=s.login_lockout_minutes)
    failures = db.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(
            AuditLog.action == f"auth.{principal_type}_login_failed",
            AuditLog.created_at > since,
            AuditLog.metadata_["email_fp"].astext == email_fingerprint(email),
        )
    )
    if failures == s.login_max_failures and principal_id is not None:
        audit(db, actor_role="system", action="auth.account_locked", entity_type=principal_type,
              entity_id=principal_id, severity="warning",
              metadata={"failures": failures, "window_minutes": s.login_lockout_minutes})
        notify_admins(
            db, "security.lockout", "Repeated failed sign-ins",
            f"A {principal_type} account was temporarily locked after {failures} failed sign-in attempts.",
            entity_type=principal_type, entity_id=principal_id,
        )
