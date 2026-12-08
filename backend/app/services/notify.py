"""In-app notifications (+ push/email fan-out after commit)."""
from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from app.models import Notification
from app.services import delivery


def notify_student(
    db: Session,
    student_id: uuid.UUID,
    type: str,
    title: str,
    body: str,
    *,
    entity_type: str | None = None,
    entity_id: uuid.UUID | None = None,
    data: dict | None = None,
    email: bool = False,
) -> None:
    payload = {**(data or {}), "type": type}
    if entity_type and entity_id:
        payload.update({"entity_type": entity_type, "entity_id": str(entity_id)})
    db.add(
        Notification(
            student_id=student_id,
            type=type,
            title=title,
            body=body,
            entity_type=entity_type,
            entity_id=entity_id,
            data=payload,
        )
    )
    delivery.queue(db, {"channel": "push", "student_id": str(student_id), "title": title, "body": body, "data": payload})
    if email:
        delivery.queue(db, {"channel": "email", "student_id": str(student_id), "title": title, "body": body})


def notify_admins(
    db: Session,
    type: str,
    title: str,
    body: str,
    *,
    university_id: uuid.UUID | None = None,
    entity_type: str | None = None,
    entity_id: uuid.UUID | None = None,
    data: dict | None = None,
) -> None:
    db.add(
        Notification(
            admin_audience=True,
            university_id=university_id,
            type=type,
            title=title,
            body=body,
            entity_type=entity_type,
            entity_id=entity_id,
            data=data or {},
        )
    )
