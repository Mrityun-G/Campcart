"""Transaction lifecycle (student-to-student, offline settlement).

reserved ──propose exchange──▶ awaiting_confirmation ──other party confirms──▶ exchange_scheduled
   │                                                                               │
   └───────────── seller confirms handover / buyer confirms receipt ◀──────────────┘
                              │ (first confirmation)            │ (second confirmation)
                              ▼                                 ▼
                        handover_pending ───────────────▶ completed  (listing → sold)
Cancellation is possible until someone confirms the handover; after that only a
dispute (reviewed by an administrator) can change the outcome.
CampCart never moves money: payment records only capture that BOTH students
confirmed an offline settlement.
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.deps import verified_student
from app.core.errors import conflict, forbidden, not_found
from app.core.security import utcnow
from app.db.session import get_db
from app.models import (
    Complaint,
    Offer,
    OfferHistory,
    PaymentRecord,
    Report,
    Review,
    Student,
    Transaction,
    TransactionEvent,
    TransactionEvidence,
)
from app.routers.common import Page, page_body, paginate, parse_id, parse_ref
from app.schemas import DisputeIn, EnsureTransactionIn, ExchangeIn, ReasonIn
from app.services import storage
from app.services.audit import audit
from app.services.notify import notify_admins, notify_student
from app.services.serializers import transaction_out

router = APIRouter(prefix="/transactions", tags=["transactions"])

LIVE = ("reserved", "awaiting_confirmation", "exchange_scheduled", "handover_pending")
PRE_HANDOVER = ("reserved", "awaiting_confirmation", "exchange_scheduled")


def load_tx(db: Session, tx_id: str, viewer: Student, *, lock: bool = False) -> Transaction:
    q = select(Transaction).where(Transaction.id == parse_id(tx_id, "Transaction"))
    if lock:
        q = q.with_for_update(of=Transaction)
    tx = db.scalars(q).unique().one_or_none()
    if tx is None or viewer.id not in (tx.buyer_id, tx.seller_id):
        raise not_found("Transaction")
    return tx


def _role(tx: Transaction, viewer: Student) -> str:
    return "buyer" if viewer.id == tx.buyer_id else "seller"


def _other(tx: Transaction, viewer: Student):
    return tx.seller_id if viewer.id == tx.buyer_id else tx.buyer_id


def _event(db: Session, tx: Transaction, viewer: Student | None, event_type: str, from_status: str | None,
           note: str | None = None, data: dict | None = None) -> None:
    db.add(TransactionEvent(transaction_id=tx.id, actor_id=viewer.id if viewer else None,
                            actor_role=_role(tx, viewer) if viewer else "system", event_type=event_type,
                            from_status=from_status, to_status=tx.status, note=note, data=data or {}))


def _out(db: Session, tx: Transaction, viewer: Student) -> dict:
    reviewed = db.scalar(select(Review.id).where(Review.transaction_id == tx.id, Review.reviewer_id == viewer.id)) is not None
    return transaction_out(db, tx, viewer.id, reviewed=reviewed)


# ----------------------------------------------------------------------------- read
@router.get("")
def list_transactions(
    page: Page = Depends(),
    role: Literal["buyer", "seller", "any"] = "any",
    status: Literal["live", "completed", "cancelled", "disputed", "all"] = "all",
    viewer: Student = Depends(verified_student),
    db: Session = Depends(get_db),
):
    stmt = select(Transaction)
    if role == "buyer":
        stmt = stmt.where(Transaction.buyer_id == viewer.id)
    elif role == "seller":
        stmt = stmt.where(Transaction.seller_id == viewer.id)
    else:
        stmt = stmt.where(or_(Transaction.buyer_id == viewer.id, Transaction.seller_id == viewer.id))
    if status == "live":
        stmt = stmt.where(Transaction.status.in_(LIVE))
    elif status in ("completed", "cancelled", "disputed"):
        stmt = stmt.where(Transaction.status == status)
    stmt = stmt.order_by(Transaction.updated_at.desc())
    rows, total = paginate(db, stmt, page)
    return page_body([transaction_out(db, t, viewer.id, full=False) for t in rows], total, page)


@router.get("/{tx_id}")
def get_transaction(tx_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    return _out(db, load_tx(db, tx_id, viewer), viewer)


@router.post("", status_code=200)
def ensure_transaction(body: EnsureTransactionIn, viewer: Student = Depends(verified_student),
                       db: Session = Depends(get_db)):
    """Idempotent: returns the transaction created when the offer was accepted."""
    offer = db.get(Offer, parse_ref(body.offer_id, "offer_id"))
    if offer is None or viewer.id not in (offer.buyer_id, offer.seller_id):
        raise not_found("Offer")
    tx = db.scalar(select(Transaction).where(Transaction.offer_id == offer.id))
    if tx is None:
        raise conflict("offer_not_accepted", "A transaction starts only when both sides accept the same price")
    return _out(db, tx, viewer)


# ----------------------------------------------------------------------------- exchange planning
@router.post("/{tx_id}/propose-exchange")
def propose_exchange(tx_id: str, body: ExchangeIn, viewer: Student = Depends(verified_student),
                     db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer, lock=True)
    if tx.status not in PRE_HANDOVER:
        raise conflict("invalid_state", "The exchange can no longer be rescheduled")
    from app.services.system_settings import get_setting

    if body.payment_method not in get_setting(db, "payments.methods"):
        raise conflict("method_unavailable", "That payment method is not enabled")
    prev = tx.status
    tx.exchange_location, tx.exchange_time, tx.payment_method = body.location, body.time, body.payment_method
    tx.exchange_proposed_by, tx.exchange_confirmed_at = viewer.id, None
    tx.status = "awaiting_confirmation"
    _event(db, tx, viewer, "exchange_proposed", prev,
           data={"location": body.location, "time": body.time.isoformat(), "payment_method": body.payment_method})
    notify_student(db, _other(tx, viewer), "transaction.exchange_proposed", "Exchange proposed",
                   f"{viewer.full_name} proposed meeting at {body.location}. Confirm or suggest another time.",
                   entity_type="transaction", entity_id=tx.id)
    db.commit()
    return _out(db, tx, viewer)


@router.post("/{tx_id}/confirm-exchange")
def confirm_exchange(tx_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer, lock=True)
    if tx.status != "awaiting_confirmation":
        raise conflict("invalid_state", "There is no exchange plan waiting for confirmation")
    if tx.exchange_proposed_by == viewer.id:
        raise conflict("not_your_turn", "Waiting for the other student to confirm your plan")
    prev = tx.status
    tx.exchange_confirmed_at, tx.status = utcnow(), "exchange_scheduled"
    _event(db, tx, viewer, "exchange_confirmed", prev)
    notify_student(db, _other(tx, viewer), "transaction.exchange_confirmed", "Exchange confirmed",
                   f"{viewer.full_name} confirmed the meet-up at {tx.exchange_location}.",
                   entity_type="transaction", entity_id=tx.id)
    db.commit()
    return _out(db, tx, viewer)


# ----------------------------------------------------------------------------- handover & completion
def _complete(db: Session, tx: Transaction, viewer: Student) -> None:
    now = utcnow()
    prev = tx.status
    tx.status, tx.completed_at = "completed", now
    db.flush()
    db.add(PaymentRecord(transaction_id=tx.id, method=tx.payment_method or "other_offline", amount=tx.agreed_amount,
                         status="party_confirmed", buyer_confirmed_at=tx.buyer_confirmed_at,
                         seller_confirmed_at=tx.seller_confirmed_at))
    offer = tx.offer
    offer.status = "completed"
    db.add(OfferHistory(offer_id=offer.id, actor_role="system", action="completed", amount=tx.agreed_amount))
    db.flush()
    product = tx.product
    product.status, product.sold_at = "sold", now
    for other in db.scalars(select(Offer).where(Offer.product_id == product.id, Offer.id != offer.id,
                                                Offer.status.in_(["pending", "countered"]))).unique():
        other.status, other.closed_reason = "rejected", "Item sold to another buyer"
        db.add(OfferHistory(offer_id=other.id, actor_role="system", action="rejected", amount=other.current_amount,
                            note="Item sold"))
        notify_student(db, other.buyer_id, "offer.rejected", "Item sold",
                       f"{product.title} was sold to another buyer.", entity_type="offer", entity_id=other.id)
    _event(db, tx, viewer, "completed", prev, note="Both parties confirmed the exchange.")
    for sid in (tx.buyer_id, tx.seller_id):
        notify_student(db, sid, "transaction.completed", "Deal complete",
                       f"{product.title} — ₹{tx.agreed_amount:,.0f}. Leave a rating for the other student.",
                       entity_type="transaction", entity_id=tx.id)
    audit(db, actor_role="system", action="transaction.completed", entity_type="transaction", entity_id=tx.id,
          university_id=tx.university_id, metadata={"agreed_amount": str(tx.agreed_amount)})


def _confirm(db: Session, tx: Transaction, viewer: Student) -> None:
    role = _role(tx, viewer)
    if tx.status not in LIVE:
        raise conflict("invalid_state", f"This deal is {tx.status.replace('_', ' ')}")
    prev = tx.status
    if role == "seller":
        if tx.seller_confirmed_at is not None:
            raise conflict("already_confirmed", "You already confirmed the handover")
        tx.seller_confirmed_at = utcnow()
        event = "seller_confirmed_handover"
        msg = f"{viewer.full_name} confirmed handing over {tx.product.title}. Confirm you received it."
    else:
        if tx.buyer_confirmed_at is not None:
            raise conflict("already_confirmed", "You already confirmed receipt")
        tx.buyer_confirmed_at = utcnow()
        event, msg = "buyer_confirmed_receipt", f"{viewer.full_name} confirmed receiving {tx.product.title}. Confirm the handover."
    audit(db, actor_role="student", actor_id=viewer.id, action=f"transaction.{event}", entity_type="transaction",
          entity_id=tx.id, university_id=tx.university_id)
    if tx.seller_confirmed_at and tx.buyer_confirmed_at:
        _event(db, tx, viewer, event, prev)
        _complete(db, tx, viewer)
    else:
        tx.status = "handover_pending"
        _event(db, tx, viewer, event, prev)
        notify_student(db, _other(tx, viewer), "transaction.confirmation_needed", "Confirm the exchange", msg,
                       entity_type="transaction", entity_id=tx.id)


@router.post("/{tx_id}/confirm-handover")
def confirm_handover(tx_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer, lock=True)
    if viewer.id != tx.seller_id:
        raise forbidden("Only the seller confirms the handover", "not_seller")
    _confirm(db, tx, viewer)
    db.commit()
    return _out(db, tx, viewer)


@router.post("/{tx_id}/confirm-receipt")
def confirm_receipt(tx_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer, lock=True)
    if viewer.id != tx.buyer_id:
        raise forbidden("Only the buyer confirms receipt", "not_buyer")
    _confirm(db, tx, viewer)
    db.commit()
    return _out(db, tx, viewer)


@router.post("/{tx_id}/complete")
def complete(tx_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    """Record the caller's side of the exchange (handover for sellers, receipt for buyers).
    The deal completes only once both sides have confirmed."""
    tx = load_tx(db, tx_id, viewer, lock=True)
    _confirm(db, tx, viewer)
    db.commit()
    return _out(db, tx, viewer)


# ----------------------------------------------------------------------------- cancel & dispute
@router.post("/{tx_id}/cancel")
def cancel(tx_id: str, body: ReasonIn, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer, lock=True)
    if tx.status not in PRE_HANDOVER or tx.seller_confirmed_at or tx.buyer_confirmed_at:
        raise conflict("cannot_cancel", "After a handover is confirmed, open a dispute instead of cancelling")
    prev = tx.status
    now = utcnow()
    tx.status, tx.cancelled_at, tx.cancelled_by, tx.cancellation_reason = "cancelled", now, viewer.id, body.reason
    db.flush()
    offer = tx.offer
    offer.status, offer.closed_reason = "withdrawn", f"Deal cancelled by {_role(tx, viewer)}"
    db.add(OfferHistory(offer_id=offer.id, actor_id=viewer.id, actor_role=_role(tx, viewer), action="cancelled",
                        amount=tx.agreed_amount, note=body.reason))
    product = tx.product
    product.status = "expired" if (product.expires_at and product.expires_at < now) else "approved"
    _event(db, tx, viewer, "cancelled", prev, note=body.reason)
    notify_student(db, _other(tx, viewer), "transaction.cancelled", "Deal cancelled",
                   f"{viewer.full_name} cancelled the deal for {product.title}: {body.reason}",
                   entity_type="transaction", entity_id=tx.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="transaction.cancelled", entity_type="transaction",
          entity_id=tx.id, university_id=tx.university_id, reason=body.reason)
    db.commit()
    return _out(db, tx, viewer)


@router.post("/{tx_id}/dispute")
def dispute(tx_id: str, body: DisputeIn, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer, lock=True)
    if tx.dispute_status == "open":
        raise conflict("dispute_open", "A dispute is already open for this deal")
    if tx.status not in LIVE and tx.status != "completed":
        raise conflict("invalid_state", f"A {tx.status} deal cannot be disputed")
    prev = tx.status
    if tx.status in LIVE:
        tx.status_before_dispute, tx.status = tx.status, "disputed"
    tx.dispute_status = "open"
    complaint = db.scalar(select(Complaint).where(
        Complaint.subject_type == "transaction", Complaint.subject_id == tx.id,
        Complaint.status.in_(["open", "investigating", "awaiting_evidence", "action_taken"])))
    if complaint is None:
        complaint = Complaint(university_id=tx.university_id, subject_type="transaction", subject_id=tx.id,
                              category="dispute", severity="high", report_count=0)
        db.add(complaint)
        db.flush()
    complaint.report_count += 1
    db.add(Report(reporter_id=viewer.id, complaint_id=complaint.id, target_type="transaction", target_id=tx.id,
                  reason="dispute" if body.reason == "other" else body.reason, description=body.description,
                  status="under_review"))
    _event(db, tx, viewer, "dispute_opened", prev, note=body.description, data={"reason": body.reason})
    notify_student(db, _other(tx, viewer), "transaction.disputed", "Deal disputed",
                   f"{viewer.full_name} opened a dispute on {tx.product.title}. An administrator will review it.",
                   entity_type="transaction", entity_id=tx.id)
    notify_admins(db, "transaction.disputed", "Disputed transaction",
                  f"Dispute on {tx.product.title} (₹{tx.agreed_amount:,.0f}): {body.reason.replace('_', ' ')}",
                  university_id=tx.university_id, entity_type="complaint", entity_id=complaint.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="transaction.disputed", entity_type="transaction",
          entity_id=tx.id, university_id=tx.university_id, severity="warning", reason=body.description,
          metadata={"complaint_id": str(complaint.id), "reason": body.reason})
    db.commit()
    return _out(db, tx, viewer)


# ----------------------------------------------------------------------------- evidence
@router.post("/{tx_id}/evidence", status_code=201)
async def upload_evidence(tx_id: str, file: UploadFile = File(...), note: str | None = Form(None, max_length=500),
                          viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer)
    obj = await storage.store_upload(file, bucket="transaction-evidence", prefix=str(tx.id),
                                     allow=storage.IMAGE_MIMES | {storage.PDF_MIME}, max_bytes=10 * 1024 * 1024)
    ev = TransactionEvidence(transaction_id=tx.id, uploaded_by=viewer.id, storage_path=obj.path,
                             mime_type=obj.mime_type, size_bytes=obj.size_bytes, sha256=obj.sha256,
                             note=(note or "").strip()[:500] or None)
    db.add(ev)
    _event(db, tx, viewer, "evidence_added", tx.status, data={"sha256": obj.sha256})
    audit(db, actor_role="student", actor_id=viewer.id, action="transaction.evidence_uploaded",
          entity_type="transaction", entity_id=tx.id, metadata={"sha256": obj.sha256})
    db.commit()
    return {"id": str(ev.id), "url": storage.signed_url("transaction-evidence", ev.storage_path)}


@router.get("/{tx_id}/evidence")
def list_evidence(tx_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = load_tx(db, tx_id, viewer)
    rows = db.scalars(select(TransactionEvidence).where(TransactionEvidence.transaction_id == tx.id,
                                                        TransactionEvidence.deleted_at.is_(None))).all()
    urls = storage.signed_urls("transaction-evidence", [r.storage_path for r in rows])
    return [{"id": str(r.id), "url": urls.get(r.storage_path), "mime_type": r.mime_type, "note": r.note,
             "mine": r.uploaded_by == viewer.id, "created_at": r.created_at} for r in rows]
