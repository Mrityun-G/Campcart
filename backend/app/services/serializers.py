"""Response shaping. Centralised so every endpoint exposes the same, minimal fields."""
from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select, union_all
from sqlalchemy.orm import Session

from app.models import (
    Offer,
    OfferHistory,
    PaymentRecord,
    Product,
    ProductMedia,
    Review,
    Student,
    Transaction,
    TransactionEvent,
    Wishlist,
)
from app.services import storage


def money(v: Decimal | None) -> float | None:
    return float(v) if v is not None else None


def discount_pct(original: Decimal | None, selling: Decimal) -> int:
    if not original or original <= selling:
        return 0
    return int(round((original - selling) / original * 100))


def product_age_months(d: date | None) -> int | None:
    if not d:
        return None
    today = date.today()
    return max(0, (today.year - d.year) * 12 + today.month - d.month)


# ----------------------------------------------------------------------------- students
def student_stats(db: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, dict]:
    ids = list({i for i in ids if i})
    if not ids:
        return {}
    out = {i: {"rating_avg": None, "rating_count": 0, "completed_count": 0} for i in ids}
    for rid, avg, cnt in db.execute(
        select(Review.reviewee_id, func.avg(Review.rating), func.count())
        .where(Review.reviewee_id.in_(ids), Review.is_hidden.is_(False))
        .group_by(Review.reviewee_id)
    ):
        out[rid]["rating_avg"] = round(float(avg), 2)
        out[rid]["rating_count"] = cnt
    parties = union_all(
        select(Transaction.buyer_id.label("sid")).where(Transaction.status == "completed", Transaction.buyer_id.in_(ids)),
        select(Transaction.seller_id.label("sid")).where(Transaction.status == "completed", Transaction.seller_id.in_(ids)),
    ).subquery()
    for sid, cnt in db.execute(select(parties.c.sid, func.count()).group_by(parties.c.sid)):
        out[sid]["completed_count"] = cnt
    return out


def student_public(s: Student, stats: dict | None = None, avatar_urls: dict | None = None) -> dict:
    stats = stats or {}
    avatar = (avatar_urls or {}).get(s.avatar_path) if s.avatar_path else None
    return {
        "id": str(s.id),
        "full_name": s.full_name,
        "department": s.department.name if s.department else None,
        "academic_year": s.academic_year,
        "university": s.university.short_name or s.university.name,
        "verified": s.status == "verified",
        "avatar_url": avatar,
        "rating_avg": stats.get("rating_avg"),
        "rating_count": stats.get("rating_count", 0),
        "completed_count": stats.get("completed_count", 0),
    }


def public_students(db: Session, students: Iterable[Student]) -> dict[uuid.UUID, dict]:
    students = [s for s in students if s is not None]
    stats = student_stats(db, [s.id for s in students])
    avatars = storage.signed_urls("avatars", [s.avatar_path for s in students])
    return {s.id: student_public(s, stats.get(s.id), avatars) for s in students}


def student_private(s: Student) -> dict:
    return {
        "id": str(s.id),
        "full_name": s.full_name,
        "email": s.email,
        "phone": s.phone,
        "registration_number": s.registration_number,
        "university": {"id": str(s.university_id), "name": s.university.name, "short_name": s.university.short_name},
        "department": {"id": str(s.department_id), "name": s.department.name} if s.department else None,
        "academic_year": s.academic_year,
        "semester": s.semester,
        "roles": sorted(s.role_set),
        "status": s.status,
        "status_reason": s.status_reason if s.status in ("rejected", "suspended", "blocked") else None,
        "email_verified": s.email_verified_at is not None,
        "verified_at": s.verified_at,
        "avatar_url": storage.signed_url("avatars", s.avatar_path),
        "created_at": s.created_at,
    }


# ----------------------------------------------------------------------------- products
def cover(p: Product) -> ProductMedia | None:
    images = [m for m in p.media if m.kind == "image"]
    if not images:
        return None
    front = [m for m in images if m.angle == "front"]
    return (front or images)[0]


def product_cards(db: Session, products: list[Product], viewer: Student | None = None) -> list[dict]:
    if not products:
        return []
    covers = {p.id: cover(p) for p in products}
    urls = storage.signed_urls("product-media", [(c.thumb_path or c.storage_path) for c in covers.values() if c])
    wished: set[uuid.UUID] = set()
    if viewer is not None:
        wished = set(
            db.scalars(
                select(Wishlist.product_id).where(
                    Wishlist.student_id == viewer.id, Wishlist.product_id.in_([p.id for p in products])
                )
            )
        )
    sellers = public_students(db, [p.seller for p in products])
    out = []
    for p in products:
        c = covers[p.id]
        out.append(
            {
                "id": str(p.id),
                "title": p.title,
                "brand": p.brand,
                "category": {"slug": p.category.slug, "name": p.category.name},
                "condition": p.condition,
                "selling_price": money(p.selling_price),
                "original_price": money(p.original_price),
                "discount_pct": discount_pct(p.original_price, p.selling_price),
                "is_negotiable": p.is_negotiable,
                "status": p.status,
                "thumb_url": urls.get(c.thumb_path or c.storage_path) if c else None,
                "listed_at": p.approved_at or p.submitted_at or p.created_at,
                "seller": sellers[p.seller_id],
                "wishlisted": p.id in wished,
            }
        )
    return out


def product_detail(db: Session, p: Product, viewer: Student | None, *, for_admin: bool = False) -> dict:
    card = product_cards(db, [p], viewer)[0]
    paths = []
    for m in p.media:
        paths += [m.storage_path, m.thumb_path]
    urls = storage.signed_urls("product-media", paths)
    is_owner = viewer is not None and viewer.id == p.seller_id
    detail = {
        **card,
        "model": p.model,
        "description": p.description,
        "purchase_date": p.purchase_date,
        "age_months": product_age_months(p.purchase_date),
        "usage_duration": p.usage_duration,
        "reason_for_selling": p.reason_for_selling,
        "known_defects": p.known_defects,
        "included_accessories": p.included_accessories,
        "warranty_info": p.warranty_info,
        "exchange_location": p.exchange_location,
        "contact_method": p.contact_method,
        "availability": {"approved": "available", "reserved": "reserved", "sold": "sold"}.get(p.status, p.status),
        "verified_listing": p.approved_at is not None,
        "approved_at": p.approved_at,
        "expires_at": p.expires_at,
        "media": [
            {
                "id": str(m.id),
                "kind": m.kind,
                "angle": m.angle,
                "mime_type": m.mime_type,
                "url": urls.get(m.storage_path),
                "thumb_url": urls.get(m.thumb_path) if m.thumb_path else None,
                "width": m.width,
                "height": m.height,
                "size_bytes": m.size_bytes,
            }
            for m in p.media
        ],
    }
    if is_owner or for_admin:
        detail.update(
            {
                "category_id": str(p.category_id),
                "review_note": p.review_note,
                "view_count": p.view_count,
                "ownership_confirmed": p.ownership_confirmed,
                "defects_disclosed": p.defects_disclosed,
                "submitted_at": p.submitted_at,
                "created_at": p.created_at,
                "updated_at": p.updated_at,
                "is_flagged": p.is_flagged if for_admin else None,
            }
        )
    return detail


# ----------------------------------------------------------------------------- offers
def _mini_product(p: Product, thumb: str | None) -> dict:
    return {
        "id": str(p.id),
        "title": p.title,
        "status": p.status,
        "selling_price": money(p.selling_price),
        "is_negotiable": p.is_negotiable,
        "thumb_url": thumb,
    }


def _thumbs(products: Iterable[Product]) -> dict[uuid.UUID, str | None]:
    products = list({p.id: p for p in products}.values())
    covers = {p.id: cover(p) for p in products}
    urls = storage.signed_urls("product-media", [(c.thumb_path or c.storage_path) for c in covers.values() if c])
    return {pid: (urls.get(c.thumb_path or c.storage_path) if c else None) for pid, c in covers.items()}


def offer_actions(o: Offer, viewer_id: uuid.UUID) -> dict:
    is_buyer = viewer_id == o.buyer_id
    product_open = o.product.status == "approved" and o.product.deleted_at is None
    open_ = o.status in ("pending", "countered")
    my_turn = (o.status == "pending" and not is_buyer) or (o.status == "countered" and is_buyer)
    return {
        "accept": open_ and my_turn and product_open,
        "reject": open_ and my_turn,
        "counter": open_ and my_turn and product_open and o.product.is_negotiable,
        "withdraw": open_ and is_buyer,
    }


def offers_out(db: Session, offers: list[Offer], viewer_id: uuid.UUID | None, *, history: bool = False) -> list[dict]:
    thumbs = _thumbs(o.product for o in offers)
    people = public_students(db, [s for o in offers for s in (o.buyer, o.seller)])
    tx_ids = dict(
        db.execute(select(Transaction.offer_id, Transaction.id).where(Transaction.offer_id.in_([o.id for o in offers]))).all()
    ) if offers else {}
    hist: dict[uuid.UUID, list[OfferHistory]] = {}
    if history and offers:
        for h in db.scalars(
            select(OfferHistory).where(OfferHistory.offer_id.in_([o.id for o in offers])).order_by(OfferHistory.created_at)
        ):
            hist.setdefault(h.offer_id, []).append(h)
    out = []
    for o in offers:
        item = {
            "id": str(o.id),
            "product": _mini_product(o.product, thumbs.get(o.product_id)),
            "buyer": people[o.buyer_id],
            "seller": people[o.seller_id],
            "asking_price": money(o.asking_price),
            "offered_amount": money(o.offered_amount),
            "counter_amount": money(o.counter_amount),
            "agreed_amount": money(o.agreed_amount),
            "current_amount": money(o.current_amount),
            "status": o.status,
            "awaiting": {"pending": "seller", "countered": "buyer"}.get(o.status),
            "round": o.round,
            "message": o.message,
            "expires_at": o.expires_at,
            "closed_reason": o.closed_reason,
            "created_at": o.created_at,
            "updated_at": o.updated_at,
            "transaction_id": str(tx_ids[o.id]) if o.id in tx_ids else None,
        }
        if viewer_id is not None:
            item["viewer_role"] = "buyer" if viewer_id == o.buyer_id else "seller"
            item["can"] = offer_actions(o, viewer_id)
        if history:
            item["history"] = [
                {
                    "id": str(h.id),
                    "actor_role": h.actor_role,
                    "action": h.action,
                    "amount": money(h.amount),
                    "note": h.note,
                    "created_at": h.created_at,
                }
                for h in hist.get(o.id, [])
            ]
        out.append(item)
    return out


# ----------------------------------------------------------------------------- transactions
def transaction_actions(tx: Transaction, viewer_id: uuid.UUID, reviewed: bool) -> dict:
    is_buyer = viewer_id == tx.buyer_id
    live = tx.status in ("reserved", "awaiting_confirmation", "exchange_scheduled", "handover_pending")
    pre_handover = tx.status in ("reserved", "awaiting_confirmation", "exchange_scheduled")
    awaiting_me = (tx.status == "awaiting_confirmation" and tx.exchange_proposed_by is not None
                   and tx.exchange_proposed_by != viewer_id)
    return {
        "propose_exchange": pre_handover,
        "confirm_exchange": awaiting_me,
        "confirm_handover": (not is_buyer) and live and tx.seller_confirmed_at is None,
        "confirm_receipt": is_buyer and live and tx.buyer_confirmed_at is None,
        "cancel": pre_handover,
        "dispute": live or tx.status == "completed" and tx.dispute_status == "none",
        "review": tx.status == "completed" and not reviewed,
    }


def transaction_out(db: Session, tx: Transaction, viewer_id: uuid.UUID | None, *, full: bool = True,
                    reviewed: bool = False, for_admin: bool = False) -> dict:
    thumbs = _thumbs([tx.product])
    people = public_students(db, [tx.buyer, tx.seller])
    item = {
        "id": str(tx.id),
        "status": tx.status,
        "agreed_amount": money(tx.agreed_amount),
        "currency": tx.currency,
        "payment_method": tx.payment_method,
        "product": _mini_product(tx.product, thumbs.get(tx.product_id)),
        "offer_id": str(tx.offer_id),
        "buyer": people[tx.buyer_id],
        "seller": people[tx.seller_id],
        "exchange": {
            "location": tx.exchange_location,
            "time": tx.exchange_time,
            "proposed_by": str(tx.exchange_proposed_by) if tx.exchange_proposed_by else None,
            "confirmed_at": tx.exchange_confirmed_at,
        },
        "seller_confirmed_at": tx.seller_confirmed_at,
        "buyer_confirmed_at": tx.buyer_confirmed_at,
        "accepted_at": tx.accepted_at,
        "completed_at": tx.completed_at,
        "cancelled_at": tx.cancelled_at,
        "cancellation_reason": tx.cancellation_reason,
        "dispute_status": tx.dispute_status,
        "created_at": tx.created_at,
        "updated_at": tx.updated_at,
    }
    if viewer_id is not None:
        is_buyer = viewer_id == tx.buyer_id
        item["viewer_role"] = "buyer" if is_buyer else "seller"
        item["can"] = transaction_actions(tx, viewer_id, reviewed)
        # Contact details are shared only with the counterpart of an agreed deal, and only
        # when the seller opted in on the listing (contact_method). Buyers' details are never shared.
        contact = None
        if is_buyer and tx.status not in ("cancelled",):
            if tx.product.contact_method == "phone" and tx.seller.phone:
                contact = {"phone": tx.seller.phone}
            elif tx.product.contact_method == "email":
                contact = {"email": tx.seller.email}
        item["counterpart_contact"] = contact
    if full:
        events = db.scalars(
            select(TransactionEvent).where(TransactionEvent.transaction_id == tx.id).order_by(TransactionEvent.created_at)
        ).all()
        item["events"] = [
            {
                "id": str(e.id),
                "actor_role": e.actor_role,
                "event_type": e.event_type,
                "from_status": e.from_status,
                "to_status": e.to_status,
                "note": e.note,
                "data": e.data,
                "created_at": e.created_at,
            }
            for e in events
        ]
        payments = db.scalars(select(PaymentRecord).where(PaymentRecord.transaction_id == tx.id)).all()
        item["payments"] = [
            {
                "id": str(p.id),
                "method": p.method,
                "amount": money(p.amount),
                "status": p.status,
                "provider_verified": p.status == "provider_verified",
                "buyer_confirmed_at": p.buyer_confirmed_at,
                "seller_confirmed_at": p.seller_confirmed_at,
                "note": None if p.status == "provider_verified"
                else "Settled offline between students. CampCart did not process or verify this payment.",
            }
            for p in payments
        ]
    return item
