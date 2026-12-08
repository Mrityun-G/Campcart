"""Unauthenticated reference data needed before sign-in."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.db.session import get_db
from app.models import Category, University

router = APIRouter(tags=["public"])


@router.get("/health")
def health(db: Session = Depends(get_db)):
    db.execute(select(1))
    return {"status": "ok"}


@router.get("/universities")
def list_universities(db: Session = Depends(get_db)):
    unis = db.scalars(
        select(University)
        .where(University.is_active.is_(True))
        .options(selectinload(University.domains), selectinload(University.departments))
        .order_by(University.name)
    ).all()
    return [
        {
            "id": str(u.id),
            "name": u.name,
            "short_name": u.short_name,
            "max_academic_year": u.max_academic_year,
            "requires_registration_number": u.requires_registration_number,
            "verification_instructions": u.verification_instructions,
            "email_domains": [d.domain for d in u.domains if d.is_active],
            "departments": [{"id": str(d.id), "name": d.name, "code": d.code} for d in u.departments if d.is_active],
        }
        for u in unis
    ]


@router.get("/categories")
def list_categories(db: Session = Depends(get_db)):
    cats = db.scalars(select(Category).where(Category.is_active.is_(True)).order_by(Category.sort_order)).all()
    return [{"id": str(c.id), "slug": c.slug, "name": c.name, "icon": c.icon} for c in cats]
