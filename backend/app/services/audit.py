"""Append-only audit trail.

Records *what* happened, *who* did it and *why* — not device fingerprints.
IP addresses are stored for security events only (login, admin actions), as a
legitimate-interest measure; they fall under the audit retention policy.
"""
from __future__ import annotations

import hashlib
import ipaddress
import uuid
from contextvars import ContextVar
from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog

request_ip: ContextVar[str | None] = ContextVar("request_ip", default=None)

# Actions for which we keep the client IP.
_IP_ACTIONS_PREFIXES = ("auth.", "admin.")


def email_fingerprint(email: str) -> str:
    """Stable, non-reversible identifier for an email (used for failed-login tracking)."""
    return hashlib.sha256(("campcart|" + email.strip().lower()).encode()).hexdigest()[:32]


def _valid_ip(ip: str | None) -> str | None:
    if not ip:
        return None
    try:
        return str(ipaddress.ip_address(ip))
    except ValueError:
        return None


def audit(
    db: Session,
    *,
    actor_role: str,
    action: str,
    actor_id: uuid.UUID | None = None,
    entity_type: str | None = None,
    entity_id: Any = None,
    university_id: uuid.UUID | None = None,
    severity: str = "info",
    reason: str | None = None,
    metadata: dict | None = None,
) -> None:
    ip = request_ip.get() if action.startswith(_IP_ACTIONS_PREFIXES) else None
    db.add(
        AuditLog(
            actor_id=actor_id,
            actor_role=actor_role,
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id) if entity_id is not None else None,
            university_id=university_id,
            severity=severity,
            ip_address=_valid_ip(ip),
            reason=reason,
            metadata_=metadata or {},
        )
    )
