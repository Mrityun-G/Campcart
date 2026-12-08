"""Out-of-band delivery: Expo push notifications and email.

Notifications are written to the database inside the request transaction and
queued on the session's outbox. Only after a successful COMMIT is the outbox
handed to a worker thread, so a rolled-back request never pushes anything.
"""
from __future__ import annotations

import logging
import smtplib
import ssl
import uuid
from concurrent.futures import ThreadPoolExecutor
from email.message import EmailMessage

import httpx
from sqlalchemy import delete, event, select
from sqlalchemy.orm import Session

from app.config import get_settings

log = logging.getLogger("campcart.delivery")
EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="delivery")

# Tests can inspect what would have been delivered.
sent_log: list[dict] = []


def queue(db: Session, item: dict) -> None:
    db.info.setdefault("outbox", []).append(item)


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    items = session.info.pop("outbox", None)
    if items:
        if get_settings().app_env == "test":
            deliver(items)  # synchronous in tests for determinism
        else:
            _executor.submit(deliver, items)


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop("outbox", None)


def deliver(items: list[dict]) -> None:
    from app.db.session import SessionLocal
    from app.models import PushToken, Student

    settings = get_settings()
    pushes: list[dict] = []
    try:
        with SessionLocal() as db:
            for item in items:
                sid = uuid.UUID(str(item["student_id"]))
                if item["channel"] == "push":
                    tokens = db.scalars(select(PushToken.token).where(PushToken.student_id == sid)).all()
                    for t in tokens:
                        pushes.append(
                            {"to": t, "title": item["title"], "body": item["body"], "data": item.get("data", {}),
                             "sound": "default"}
                        )
                elif item["channel"] == "email":
                    email = db.scalar(select(Student.email).where(Student.id == sid))
                    if email:
                        send_email(email, item["title"], item["body"])
            if pushes:
                dead = send_expo_push(pushes)
                if dead:
                    db.execute(delete(PushToken).where(PushToken.token.in_(dead)))
                    db.commit()
    except Exception:  # pragma: no cover - delivery must never break requests
        log.exception("notification delivery failed")
    if settings.app_env == "test":
        sent_log.extend(items)


def send_expo_push(messages: list[dict]) -> list[str]:
    """Send via Expo's push service. Returns tokens Expo reports as unregistered."""
    settings = get_settings()
    if not settings.push_enabled or settings.app_env == "test":
        return []
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if settings.expo_access_token:
        headers["Authorization"] = f"Bearer {settings.expo_access_token}"
    dead: list[str] = []
    with httpx.Client(timeout=10) as client:
        for i in range(0, len(messages), 100):
            chunk = messages[i : i + 100]
            try:
                r = client.post(EXPO_PUSH_URL, json=chunk, headers=headers)
                r.raise_for_status()
                for msg, ticket in zip(chunk, r.json().get("data", []), strict=False):
                    if ticket.get("status") == "error" and (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
                        dead.append(msg["to"])
            except httpx.HTTPError as exc:
                log.warning("expo push failed: %s", exc)
    return dead


def send_email(to: str, subject: str, body: str) -> bool:
    settings = get_settings()
    if not settings.smtp_host:
        if settings.app_env != "production":
            log.info("[email:dev] to=%s subject=%s\n%s", to, subject, body)
        return False
    msg = EmailMessage()
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
            if settings.smtp_starttls:
                smtp.starttls(context=ssl.create_default_context())
            if settings.smtp_username:
                smtp.login(settings.smtp_username, settings.smtp_password)
            smtp.send_message(msg)
        return True
    except (smtplib.SMTPException, OSError) as exc:
        log.warning("email delivery failed: %s", exc)
        return False
