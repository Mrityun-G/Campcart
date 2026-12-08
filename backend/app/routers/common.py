from __future__ import annotations

import uuid

from fastapi import Query
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.core.errors import bad_request, not_found


def parse_id(value: str | None, what: str = "Resource") -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError):
        raise not_found(what) from None


def parse_ref(value: str | None, field: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError):
        raise bad_request("invalid_reference", f"{field} is not a valid id") from None


class Page:
    def __init__(self, page: int = Query(1, ge=1, le=10_000), page_size: int = Query(20, ge=1, le=100)):
        self.page = page
        self.page_size = page_size

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def paginate(db: Session, stmt: Select, page: Page, *, unique: bool = True) -> tuple[list, int]:
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    result = db.scalars(stmt.limit(page.page_size).offset(page.offset))
    rows = list(result.unique() if unique else result)
    return rows, int(total or 0)


def page_body(items: list, total: int, page: Page) -> dict:
    return {
        "items": items,
        "total": total,
        "page": page.page,
        "page_size": page.page_size,
        "has_more": page.offset + len(items) < total,
    }
