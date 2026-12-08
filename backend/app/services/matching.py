"""Buyer ↔ listing matching.

A match is a *suggestion*: it never creates offers or transactions.
Hard filters: same university, approved & live listing, not the buyer's own,
category (if the preference names one), condition (if listed), price within
budget (or up to 15% above it for negotiable listings).
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.security import utcnow
from app.models import BuyerPreference, Product, Student
from app.services.notify import notify_student

STRETCH = Decimal("1.15")


@dataclass
class MatchResult:
    product: Product
    preference: BuyerPreference
    score: int
    budget_fit: str           # "within_budget" | "negotiable_stretch"
    price_difference: Decimal  # selling_price - max_budget (negative = under budget)
    condition_match: bool
    keyword_match: bool


def _tokens(s: str | None) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9]+", (s or "").lower()) if len(t) >= 2]


def score(product: Product, pref: BuyerPreference) -> MatchResult | None:
    if pref.category_id and product.category_id != pref.category_id:
        return None
    if pref.conditions and product.condition not in pref.conditions:
        return None
    price = product.selling_price
    if pref.min_budget is not None and price < pref.min_budget * Decimal("0.5"):
        return None  # suspiciously far below what they asked for; not useful
    within = price <= pref.max_budget
    stretch = (not within) and product.is_negotiable and price <= pref.max_budget * STRETCH
    if not (within or stretch):
        return None
    kw = _tokens(pref.keywords)
    haystack = " ".join(filter(None, [product.title, product.brand, product.model, product.description])).lower()
    keyword_match = bool(kw) and any(k in haystack for k in kw)
    if kw and not keyword_match and not pref.category_id:
        return None
    s = 40 if pref.category_id else 20
    s += 30 if within else 15
    s += 15 if keyword_match else 0
    s += 10 if pref.conditions else 5
    if product.seller.status == "verified":
        s += 5
    return MatchResult(
        product=product,
        preference=pref,
        score=min(s, 100),
        budget_fit="within_budget" if within else "negotiable_stretch",
        price_difference=price - pref.max_budget,
        condition_match=not pref.conditions or product.condition in pref.conditions,
        keyword_match=keyword_match,
    )


def _live_listing_filter(university_id):
    now = utcnow()
    return (
        Product.university_id == university_id,
        Product.status == "approved",
        Product.deleted_at.is_(None),
        or_(Product.expires_at.is_(None), Product.expires_at > now),
    )


def matches_for_buyer(db: Session, buyer: Student, limit: int = 40) -> list[MatchResult]:
    prefs = db.scalars(
        select(BuyerPreference).where(BuyerPreference.buyer_id == buyer.id, BuyerPreference.is_active.is_(True))
    ).all()
    best: dict = {}
    for pref in prefs:
        q = (
            select(Product)
            .join(Student, Student.id == Product.seller_id)
            .where(*_live_listing_filter(buyer.university_id), Product.seller_id != buyer.id, Student.status == "verified")
            .where(Product.selling_price <= pref.max_budget * STRETCH)
            .order_by(Product.approved_at.desc())
            .limit(200)
        )
        if pref.category_id:
            q = q.where(Product.category_id == pref.category_id)
        if pref.conditions:
            q = q.where(Product.condition.in_(pref.conditions))
        for p in db.scalars(q).unique():
            m = score(p, pref)
            if m and (p.id not in best or m.score > best[p.id].score):
                best[p.id] = m
    return sorted(best.values(), key=lambda m: (-m.score, m.price_difference))[:limit]


def notify_matching_buyers(db: Session, product: Product, max_notifications: int = 200) -> int:
    """Called when a listing is approved. Notifies buyers whose saved preferences match."""
    q = (
        select(BuyerPreference)
        .join(Student, Student.id == BuyerPreference.buyer_id)
        .where(
            BuyerPreference.is_active.is_(True),
            BuyerPreference.notify.is_(True),
            Student.university_id == product.university_id,
            Student.status == "verified",
            BuyerPreference.buyer_id != product.seller_id,
            BuyerPreference.max_budget * STRETCH >= product.selling_price,
            or_(BuyerPreference.category_id.is_(None), BuyerPreference.category_id == product.category_id),
        )
    )
    notified: set = set()
    for pref in db.scalars(q):
        if pref.buyer_id in notified or len(notified) >= max_notifications:
            continue
        m = score(product, pref)
        if not m:
            continue
        notified.add(pref.buyer_id)
        fit = "within your budget" if m.budget_fit == "within_budget" else "just above your budget (negotiable)"
        notify_student(
            db,
            pref.buyer_id,
            "match.new_listing",
            "New match for you",
            f"{product.title} for ₹{product.selling_price:,.0f} — {fit}.",
            entity_type="product",
            entity_id=product.id,
        )
    return len(notified)
