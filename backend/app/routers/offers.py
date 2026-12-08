"""Offers & negotiation.

State machine (who must act next is implied by status):
    pending   -> seller acts: accept | reject | counter(amount > offered, <= asking)
    countered -> buyer acts:  accept | reject | counter(amount < counter)
    pending|countered -> buyer may withdraw
Acceptance locks the listing row, creates the transaction at exactly the amount
both sides saw, and reserves the listing. Nothing is ever auto-accepted.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.deps import buyer_student, verified_student
from app.core.errors import ApiError, bad_request, conflict, forbidden, not_found
from app.core.security import utcnow
from app.db.session import get_db
from app.models import (
    Conversation,
    ConversationParticipant,
    Offer,
    OfferHistory,
    Product,
    Student,
    Transaction,
    TransactionEvent,
)
from app.routers.common import Page, page_body, paginate, parse_id, parse_ref
from app.routers.products import get_visible_product
from app.routers.students import blocked_between
from app.schemas import CounterIn, OfferIn, OfferResponseIn
from app.services.audit import audit
from app.services.notify import notify_student
from app.services.serializers import offers_out
from app.services.system_settings import get_setting

router = APIRouter(prefix="/offers", tags=["offers"])
MAX_ROUNDS = 20


def _expiry(db: Session):
    return utcnow() + timedelta(hours=int(get_setting(db, "offers.expiry_hours")))


def _rupees(v) -> str:
    return f"₹{v:,.0f}" if v == int(v) else f"₹{v:,.2f}"


def load_offer(db: Session, offer_id: str, viewer: Student, *, lock: bool = False) -> Offer:
    q = select(Offer).where(Offer.id == parse_id(offer_id, "Offer"))
    if lock:
        q = q.with_for_update(of=Offer)
    o = db.scalars(q).unique().one_or_none()
    if o is None or viewer.id not in (o.buyer_id, o.seller_id):
        raise not_found("Offer")
    return o


def _check_open(db: Session, o: Offer) -> None:
    if o.status not in ("pending", "countered"):
        raise conflict("offer_closed", f"This offer is already {o.status}")
    if o.expires_at < utcnow():
        o.status, o.closed_reason = "expired", "No response before the offer expired"
        db.add(OfferHistory(offer_id=o.id, actor_role="system", action="expired", amount=o.current_amount))
        db.commit()
        raise conflict("offer_expired", "This offer has expired")


def _my_turn(o: Offer, viewer: Student) -> str:
    role = "buyer" if viewer.id == o.buyer_id else "seller"
    expected = "seller" if o.status == "pending" else "buyer"
    if role != expected:
        raise conflict("not_your_turn", f"Waiting for the {expected} to respond")
    if role == "seller" and "seller" not in viewer.role_set:
        raise forbidden("Enable selling on your profile to respond", "seller_role_required")
    return role


def _other(o: Offer, viewer: Student):
    return o.seller_id if viewer.id == o.buyer_id else o.buyer_id


def ensure_conversation(db: Session, product: Product, buyer_id, seller_id) -> Conversation:
    conv = db.scalar(select(Conversation).where(Conversation.product_id == product.id, Conversation.buyer_id == buyer_id))
    if conv is None:
        conv = Conversation(university_id=product.university_id, product_id=product.id, buyer_id=buyer_id,
                            seller_id=seller_id)
        db.add(conv)
        db.flush()
        db.add_all([
            ConversationParticipant(conversation_id=conv.id, student_id=buyer_id, role="buyer"),
            ConversationParticipant(conversation_id=conv.id, student_id=seller_id, role="seller"),
        ])
    return conv


# ----------------------------------------------------------------------------- read
@router.get("")
def list_offers(
    page: Page = Depends(),
    role: Literal["buyer", "seller", "any"] = "any",
    status: Literal["open", "accepted", "closed", "all"] = "all",
    product_id: str | None = None,
    viewer: Student = Depends(verified_student),
    db: Session = Depends(get_db),
):
    stmt = select(Offer)
    if role == "buyer":
        stmt = stmt.where(Offer.buyer_id == viewer.id)
    elif role == "seller":
        stmt = stmt.where(Offer.seller_id == viewer.id)
    else:
        stmt = stmt.where(or_(Offer.buyer_id == viewer.id, Offer.seller_id == viewer.id))
    if status == "open":
        stmt = stmt.where(Offer.status.in_(["pending", "countered"]))
    elif status == "accepted":
        stmt = stmt.where(Offer.status.in_(["accepted", "completed"]))
    elif status == "closed":
        stmt = stmt.where(Offer.status.in_(["rejected", "withdrawn", "expired"]))
    if product_id:
        stmt = stmt.where(Offer.product_id == parse_ref(product_id, "product_id"))
    stmt = stmt.order_by(Offer.updated_at.desc())
    rows, total = paginate(db, stmt, page)
    awaiting = db.scalar(
        select(func.count()).select_from(Offer).where(
            or_((Offer.seller_id == viewer.id) & (Offer.status == "pending"),
                (Offer.buyer_id == viewer.id) & (Offer.status == "countered")),
            Offer.expires_at > utcnow(),
        )
    )
    return {**page_body(offers_out(db, rows, viewer.id), total, page), "awaiting_your_response": awaiting}


@router.get("/{offer_id}")
def get_offer(offer_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    o = load_offer(db, offer_id, viewer)
    return offers_out(db, [o], viewer.id, history=True)[0]


# ----------------------------------------------------------------------------- create
@router.post("", status_code=201)
def create_offer(body: OfferIn, buyer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    recent = db.scalar(select(func.count()).select_from(Offer).where(
        Offer.buyer_id == buyer.id, Offer.created_at > utcnow() - timedelta(hours=1)))
    if recent >= int(get_setting(db, "offers.per_hour")):
        raise ApiError(429, "rate_limited", "You've made a lot of offers recently. Try again later.")
    product = get_visible_product(db, body.product_id, buyer)
    product = db.scalars(select(Product).where(Product.id == product.id).with_for_update(of=Product)).unique().one()
    if product.seller_id == buyer.id:
        raise bad_request("own_listing", "You cannot make an offer on your own listing")
    if product.status != "approved":
        raise conflict("not_available", "This item is not available for offers right now")
    if blocked_between(db, buyer.id, product.seller_id):
        raise forbidden("You can't make offers to this seller", "blocked")
    existing = db.scalar(select(Offer.id).where(Offer.product_id == product.id, Offer.buyer_id == buyer.id,
                                                Offer.status.in_(["pending", "countered"])))
    if existing:
        raise conflict("offer_exists", "You already have an open offer on this item")
    if body.amount > product.selling_price:
        raise bad_request("above_asking", f"Offer at or below the asking price of {_rupees(product.selling_price)}")
    if not product.is_negotiable and body.amount != product.selling_price:
        raise bad_request("fixed_price", f"This item has a fixed price of {_rupees(product.selling_price)}")

    o = Offer(product_id=product.id, buyer_id=buyer.id, seller_id=product.seller_id, asking_price=product.selling_price,
              offered_amount=body.amount, status="pending", message=body.message, expires_at=_expiry(db))
    db.add(o)
    db.flush()
    db.add(OfferHistory(offer_id=o.id, actor_id=buyer.id, actor_role="buyer", action="created",
                        amount=body.amount, note=body.message))
    full = body.amount == product.selling_price
    notify_student(
        db, product.seller_id, "offer.new", "New offer" if not full else "Purchase request",
        f"{buyer.full_name} offered {_rupees(body.amount)} for {product.title} (asking {_rupees(product.selling_price)}).",
        entity_type="offer", entity_id=o.id, email=True,
    )
    audit(db, actor_role="student", actor_id=buyer.id, action="offer.created", entity_type="offer", entity_id=o.id,
          university_id=product.university_id, metadata={"product_id": str(product.id), "amount": str(body.amount)})
    db.commit()
    db.refresh(o)
    return offers_out(db, [o], buyer.id, history=True)[0]


# ----------------------------------------------------------------------------- respond
@router.post("/{offer_id}/accept")
def accept_offer(offer_id: str, body: OfferResponseIn | None = None, viewer: Student = Depends(verified_student),
                 db: Session = Depends(get_db)):
    o = load_offer(db, offer_id, viewer, lock=True)
    _check_open(db, o)
    role = _my_turn(o, viewer)
    product = db.scalars(select(Product).where(Product.id == o.product_id).with_for_update(of=Product)).unique().one()
    if product.status != "approved" or product.deleted_at is not None:
        raise conflict("not_available", "This item is no longer available")
    if blocked_between(db, o.buyer_id, o.seller_id):
        raise forbidden("This deal can't proceed between blocked users", "blocked")

    agreed = o.offered_amount if role == "seller" else o.counter_amount
    now = utcnow()
    o.status, o.agreed_amount, o.responded_at = "accepted", agreed, now
    db.add(OfferHistory(offer_id=o.id, actor_id=viewer.id, actor_role=role, action="accepted", amount=agreed,
                        note=body.message if body else None))
    db.flush()

    tx = Transaction(product_id=product.id, offer_id=o.id, buyer_id=o.buyer_id, seller_id=o.seller_id,
                     university_id=product.university_id, agreed_amount=agreed, status="reserved", accepted_at=now)
    db.add(tx)
    db.flush()
    db.add_all([
        TransactionEvent(transaction_id=tx.id, actor_role="system", event_type="initiated", to_status="initiated",
                         data={"offer_id": str(o.id), "agreed_amount": str(agreed)}),
        TransactionEvent(transaction_id=tx.id, actor_id=viewer.id, actor_role=role, event_type="reserved",
                         from_status="initiated", to_status="reserved",
                         note="Both parties agreed on the price; the listing is reserved."),
    ])
    product.status = "reserved"
    conv = ensure_conversation(db, product, o.buyer_id, o.seller_id)
    db.flush()

    price = _rupees(agreed)
    notify_student(db, o.buyer_id, "offer.accepted", "Deal agreed!",
                   f"{product.title} is reserved for you at {price}. Arrange the exchange with the seller.",
                   entity_type="transaction", entity_id=tx.id, email=True)
    notify_student(db, o.seller_id, "offer.accepted", "Deal agreed!",
                   f"You agreed to sell {product.title} for {price}. Arrange the exchange with the buyer.",
                   entity_type="transaction", entity_id=tx.id, email=True)
    audit(db, actor_role="student", actor_id=viewer.id, action="offer.accepted", entity_type="offer", entity_id=o.id,
          university_id=product.university_id, metadata={"amount": str(agreed), "transaction_id": str(tx.id)})
    audit(db, actor_role="system", action="transaction.created", entity_type="transaction", entity_id=tx.id,
          university_id=product.university_id, metadata={"agreed_amount": str(agreed), "conversation_id": str(conv.id)})
    db.commit()
    db.refresh(o)
    return offers_out(db, [o], viewer.id, history=True)[0]


@router.post("/{offer_id}/reject")
def reject_offer(offer_id: str, body: OfferResponseIn | None = None, viewer: Student = Depends(verified_student),
                 db: Session = Depends(get_db)):
    o = load_offer(db, offer_id, viewer, lock=True)
    _check_open(db, o)
    role = _my_turn(o, viewer)
    o.status, o.responded_at = "rejected", utcnow()
    o.closed_reason = f"Rejected by {role}"
    db.add(OfferHistory(offer_id=o.id, actor_id=viewer.id, actor_role=role, action="rejected",
                        amount=o.current_amount, note=body.message if body else None))
    notify_student(db, _other(o, viewer), "offer.rejected", "Offer declined",
                   f"Your {'offer' if role == 'seller' else 'counteroffer'} on {o.product.title} was declined.",
                   entity_type="offer", entity_id=o.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="offer.rejected", entity_type="offer", entity_id=o.id,
          university_id=o.product.university_id)
    db.commit()
    db.refresh(o)
    return offers_out(db, [o], viewer.id, history=True)[0]


@router.post("/{offer_id}/counter")
def counter_offer(offer_id: str, body: CounterIn, viewer: Student = Depends(verified_student),
                  db: Session = Depends(get_db)):
    o = load_offer(db, offer_id, viewer, lock=True)
    _check_open(db, o)
    role = _my_turn(o, viewer)
    if o.product.status != "approved":
        raise conflict("not_available", "This item is no longer available")
    if not o.product.is_negotiable:
        raise bad_request("fixed_price", "This item has a fixed price")
    if o.round >= MAX_ROUNDS:
        raise conflict("too_many_rounds", "This negotiation has gone on too long. Accept or decline the last offer.")
    if body.amount > o.asking_price:
        raise bad_request("above_asking", f"Counteroffers cannot exceed the asking price of {_rupees(o.asking_price)}")
    if role == "seller":
        if body.amount <= o.offered_amount:
            raise bad_request("counter_too_low", "Your counteroffer must be higher than the buyer's offer — or accept it")
        o.counter_amount, o.status = body.amount, "countered"
    else:
        if o.counter_amount is not None and body.amount >= o.counter_amount:
            raise bad_request("counter_too_high", "Your new offer must be lower than the seller's counteroffer — or accept it")
        o.offered_amount, o.status = body.amount, "pending"
    o.round += 1
    o.responded_at, o.expires_at = utcnow(), _expiry(db)
    o.message = body.message
    db.add(OfferHistory(offer_id=o.id, actor_id=viewer.id, actor_role=role, action="countered", amount=body.amount,
                        note=body.message))
    notify_student(db, _other(o, viewer), "offer.countered", "New counteroffer",
                   f"{viewer.full_name} proposed {_rupees(body.amount)} for {o.product.title}.",
                   entity_type="offer", entity_id=o.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="offer.countered", entity_type="offer", entity_id=o.id,
          university_id=o.product.university_id, metadata={"amount": str(body.amount), "round": o.round})
    db.commit()
    db.refresh(o)
    return offers_out(db, [o], viewer.id, history=True)[0]


@router.post("/{offer_id}/withdraw")
def withdraw_offer(offer_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    o = load_offer(db, offer_id, viewer, lock=True)
    if viewer.id != o.buyer_id:
        raise forbidden("Only the buyer can withdraw an offer", "not_buyer")
    _check_open(db, o)
    o.status, o.closed_reason, o.responded_at = "withdrawn", "Withdrawn by buyer", utcnow()
    db.add(OfferHistory(offer_id=o.id, actor_id=viewer.id, actor_role="buyer", action="withdrawn",
                        amount=o.current_amount))
    notify_student(db, o.seller_id, "offer.withdrawn", "Offer withdrawn",
                   f"{viewer.full_name} withdrew their offer on {o.product.title}.", entity_type="offer", entity_id=o.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="offer.withdrawn", entity_type="offer", entity_id=o.id,
          university_id=o.product.university_id)
    db.commit()
    db.refresh(o)
    return offers_out(db, [o], viewer.id, history=True)[0]
