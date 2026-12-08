"""Periodic housekeeping: expire stale offers and listings.

Runs in a background thread inside the API process (BACKGROUND_JOBS_ENABLED).
Safe to run on several instances at once: rows are claimed with
SELECT ... FOR UPDATE SKIP LOCKED.
"""
from __future__ import annotations

import logging
import threading

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import utcnow
from app.db.session import SessionLocal
from app.models import Offer, OfferHistory, Product, ProductApproval
from app.services.notify import notify_student

log = logging.getLogger("campcart.jobs")
INTERVAL_SECONDS = 300


def expire_stale(db: Session) -> dict:
    now = utcnow()
    offers = db.scalars(
        select(Offer)
        .where(Offer.status.in_(["pending", "countered"]), Offer.expires_at < now)
        .with_for_update(skip_locked=True, of=Offer)
        .limit(500)
    ).unique().all()
    for o in offers:
        o.status = "expired"
        o.closed_reason = "No response before the offer expired"
        db.add(OfferHistory(offer_id=o.id, actor_role="system", action="expired", amount=o.current_amount))
        for sid in (o.buyer_id, o.seller_id):
            notify_student(db, sid, "offer.expired", "Offer expired",
                           f"The offer on {o.product.title} expired without a response.",
                           entity_type="offer", entity_id=o.id)

    listings = db.scalars(
        select(Product)
        .where(Product.status == "approved", Product.expires_at.is_not(None), Product.expires_at < now)
        .with_for_update(skip_locked=True, of=Product)
        .limit(500)
    ).unique().all()
    for p in listings:
        p.status = "expired"
        db.add(ProductApproval(product_id=p.id, actor_role="system", action="expired", from_status="approved",
                               to_status="expired"))
        notify_student(db, p.seller_id, "product.expired", "Listing expired",
                       f"{p.title} has expired. Renew it from My Listings to make it visible again.",
                       entity_type="product", entity_id=p.id)
    db.commit()
    return {"offers_expired": len(offers), "listings_expired": len(listings)}


_stop = threading.Event()


def _loop() -> None:
    while not _stop.wait(INTERVAL_SECONDS):
        try:
            with SessionLocal() as db:
                result = expire_stale(db)
                if any(result.values()):
                    log.info("housekeeping: %s", result)
        except Exception:  # pragma: no cover
            log.exception("housekeeping failed")


def start() -> None:
    _stop.clear()
    threading.Thread(target=_loop, name="housekeeping", daemon=True).start()


def stop() -> None:
    _stop.set()
