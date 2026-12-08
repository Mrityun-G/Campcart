"""Admin: offers, transactions, disputes, complaints, audit log, content moderation."""
from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.deps import require_perm
from app.core.errors import bad_request, conflict, not_found
from app.core.security import utcnow
from app.db.session import act_as_admin, get_db
from app.models import (
    AdminUser,
    AuditLog,
    Complaint,
    ComplaintEvidence,
    ComplaintNote,
    Conversation,
    Message,
    Offer,
    OfferHistory,
    Product,
    Report,
    Review,
    Student,
    Transaction,
    TransactionEvent,
    TransactionEvidence,
)
from app.routers.admin_core import ReasonIn, audit_row, check_scope, scoped
from app.routers.common import Page, page_body, paginate, parse_id, parse_ref
from app.schemas import CleanStr, StrictModel
from app.services import storage
from app.services.audit import audit
from app.services.notify import notify_student
from app.services.safety import FLAG_LABELS
from app.services.serializers import offers_out, transaction_out

router = APIRouter(prefix="/admin", tags=["admin"])


# ----------------------------------------------------------------------------- offers
@router.get("/offers")
def list_offers(page: Page = Depends(), status: str | None = Query(None, pattern=r"^[a-z_,]+$"),
                q: str | None = Query(None, max_length=80),
                admin: AdminUser = Depends(require_perm("offers.read")), db: Session = Depends(get_db)):
    stmt = scoped(select(Offer).join(Product, Product.id == Offer.product_id), Product.university_id, admin)
    if status:
        stmt = stmt.where(Offer.status.in_(status.split(",")))
    if q:
        stmt = stmt.where(Product.title.ilike(f"%{q.strip()}%"))
    rows, total = paginate(db, stmt.order_by(Offer.updated_at.desc()), page)
    return page_body(offers_out(db, rows, None), total, page)


@router.get("/offers/{offer_id}")
def offer_detail(offer_id: str, admin: AdminUser = Depends(require_perm("offers.read")), db: Session = Depends(get_db)):
    o = db.get(Offer, parse_id(offer_id, "Offer"))
    if o is None:
        raise not_found("Offer")
    check_scope(admin, o.product.university_id)
    return offers_out(db, [o], None, history=True)[0]


# ----------------------------------------------------------------------------- transactions
@router.get("/transactions")
def list_transactions(page: Page = Depends(), status: str | None = Query(None, pattern=r"^[a-z_,]+$"),
                      disputed: bool | None = None, q: str | None = Query(None, max_length=80),
                      admin: AdminUser = Depends(require_perm("transactions.read")), db: Session = Depends(get_db)):
    stmt = scoped(select(Transaction), Transaction.university_id, admin)
    if status:
        stmt = stmt.where(Transaction.status.in_(status.split(",")))
    if disputed:
        stmt = stmt.where(Transaction.dispute_status == "open")
    if q:
        stmt = stmt.join(Product, Product.id == Transaction.product_id).where(Product.title.ilike(f"%{q.strip()}%"))
    rows, total = paginate(db, stmt.order_by(Transaction.updated_at.desc()), page)
    return page_body([transaction_out(db, t, None, full=False) for t in rows], total, page)


def _load_tx(db: Session, tx_id: str, admin: AdminUser, lock: bool = False) -> Transaction:
    q = select(Transaction).where(Transaction.id == parse_id(tx_id, "Transaction"))
    if lock:
        q = q.with_for_update(of=Transaction)
    tx = db.scalars(q).unique().one_or_none()
    if tx is None:
        raise not_found("Transaction")
    check_scope(admin, tx.university_id)
    return tx


@router.get("/transactions/{tx_id}")
def transaction_detail(tx_id: str, admin: AdminUser = Depends(require_perm("transactions.read")),
                       db: Session = Depends(get_db)):
    tx = _load_tx(db, tx_id, admin)
    out = transaction_out(db, tx, None, for_admin=True)
    evidence = db.scalars(select(TransactionEvidence).where(TransactionEvidence.transaction_id == tx.id)).all()
    urls = storage.signed_urls("transaction-evidence", [e.storage_path for e in evidence])
    offer_hist = db.scalars(select(OfferHistory).where(OfferHistory.offer_id == tx.offer_id)
                            .order_by(OfferHistory.created_at)).all()
    complaints = db.scalars(select(Complaint).where(Complaint.subject_type == "transaction",
                                                    Complaint.subject_id == tx.id)).all()
    conv = db.scalar(select(Conversation).where(Conversation.product_id == tx.product_id,
                                                Conversation.buyer_id == tx.buyer_id))
    out.update({
        "buyer_email": tx.buyer.email,
        "seller_email": tx.seller.email,
        "evidence": [{"id": str(e.id), "url": urls.get(e.storage_path), "mime_type": e.mime_type, "note": e.note,
                      "uploaded_by": "buyer" if e.uploaded_by == tx.buyer_id else "seller", "sha256": e.sha256,
                      "created_at": e.created_at} for e in evidence],
        "negotiation": [{"actor_role": h.actor_role, "action": h.action, "amount": float(h.amount) if h.amount else None,
                         "note": h.note, "created_at": h.created_at} for h in offer_hist],
        "complaints": [{"id": str(c.id), "status": c.status, "category": c.category, "severity": c.severity}
                       for c in complaints],
        "conversation_id": str(conv.id) if conv else None,
        "can_view_conversation": bool(conv) and (tx.dispute_status != "none" or bool(complaints)),
    })
    return out


class ResolveDisputeIn(StrictModel):
    outcome: Literal["resume", "cancel", "close_dispute"]
    relist: bool = True
    reason: CleanStr = Field(min_length=5, max_length=1000)


@router.post("/transactions/{tx_id}/resolve-dispute")
def resolve_dispute(tx_id: str, body: ResolveDisputeIn, admin: AdminUser = Depends(require_perm("transactions.resolve")),
                    db: Session = Depends(get_db)):
    """Admins can end a dispute but can never change the agreed amount or mark a payment as received."""
    tx = _load_tx(db, tx_id, admin, lock=True)
    if tx.dispute_status != "open":
        raise conflict("no_dispute", "This transaction has no open dispute")
    act_as_admin(db)
    prev = tx.status
    now = utcnow()
    if tx.status == "completed":
        if body.outcome != "close_dispute":
            raise bad_request("invalid_outcome", "A completed deal's dispute can only be closed (with your findings)")
    elif body.outcome == "resume":
        tx.status = tx.status_before_dispute or "reserved"
    elif body.outcome == "cancel":
        tx.status, tx.cancelled_at, tx.cancelled_by = "cancelled", now, admin.id
        tx.cancellation_reason = f"Cancelled by administrator after dispute: {body.reason}"
        db.flush()
        tx.offer.status, tx.offer.closed_reason = "withdrawn", "Deal cancelled after dispute"
        db.add(OfferHistory(offer_id=tx.offer_id, actor_role="system", action="cancelled", amount=tx.agreed_amount,
                            note="Cancelled by administrator after dispute"))
        tx.product.status = "approved" if body.relist else "suspended"
    else:
        raise bad_request("invalid_outcome", "Resume or cancel a live disputed deal")
    tx.dispute_status = "resolved"
    db.add(TransactionEvent(transaction_id=tx.id, actor_id=admin.id, actor_role="admin", event_type="dispute_resolved",
                            from_status=prev, to_status=tx.status, note=body.reason,
                            data={"outcome": body.outcome, "relist": body.relist}))
    for c in db.scalars(select(Complaint).where(Complaint.subject_type == "transaction", Complaint.subject_id == tx.id,
                                                Complaint.status.not_in(["resolved", "dismissed"]))):
        resolution = "upheld" if body.outcome == "cancel" else "not_upheld"
        c.status, c.resolution, c.resolution_reason = "resolved", resolution, body.reason
        c.resolved_by, c.resolved_at, c.action_taken = admin.id, now, f"dispute:{body.outcome}"
        for r in db.scalars(select(Report).where(Report.complaint_id == c.id)):
            r.status = "resolved"
    for sid in (tx.buyer_id, tx.seller_id):
        notify_student(db, sid, "transaction.dispute_resolved", "Dispute resolved",
                       f"An administrator resolved the dispute on {tx.product.title}: {body.reason}",
                       entity_type="transaction", entity_id=tx.id, email=True)
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.dispute_resolved", entity_type="transaction",
          entity_id=tx.id, university_id=tx.university_id, severity="warning", reason=body.reason,
          metadata={"outcome": body.outcome, "from": prev, "to": tx.status})
    db.commit()
    return transaction_out(db, tx, None, for_admin=True)


@router.get("/conversations/{conv_id}/messages")
def investigate_conversation(conv_id: str, reason: str = Query(..., min_length=5, max_length=300),
                             admin: AdminUser = Depends(require_perm("complaints.manage")),
                             db: Session = Depends(get_db)):
    """Read a conversation ONLY when it is the subject of a complaint or a disputed deal. Always audited."""
    c = db.get(Conversation, parse_id(conv_id, "Conversation"))
    if c is None:
        raise not_found("Conversation")
    check_scope(admin, c.university_id)
    msg_ids = select(Message.id).where(Message.conversation_id == c.id)
    tx_ids = select(Transaction.id).where(Transaction.product_id == c.product_id, Transaction.buyer_id == c.buyer_id)
    linked = db.scalar(select(Complaint.id).where(or_(
        (Complaint.subject_type == "conversation") & (Complaint.subject_id == c.id),
        (Complaint.subject_type == "message") & Complaint.subject_id.in_(msg_ids),
        (Complaint.subject_type == "transaction") & Complaint.subject_id.in_(tx_ids))).limit(1))
    if linked is None:
        raise conflict("no_investigation", "Conversations can only be opened as part of a complaint or dispute")
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.viewed_conversation", entity_type="conversation",
          entity_id=c.id, university_id=c.university_id, severity="notice", reason=reason,
          metadata={"complaint_id": str(linked)})
    db.commit()
    rows = db.scalars(select(Message).where(Message.conversation_id == c.id).order_by(Message.created_at)).all()
    urls = storage.signed_urls("message-images", [m.image_path for m in rows])
    return {
        "conversation": {"id": str(c.id), "product_id": str(c.product_id), "buyer": c.buyer.full_name,
                         "seller": c.seller.full_name, "is_locked": c.is_locked},
        "messages": [{"id": str(m.id), "sender": "buyer" if m.sender_id == c.buyer_id else "seller", "body": m.body,
                      "image_url": urls.get(m.image_path) if m.image_path else None,
                      "flags": [FLAG_LABELS.get(f, f) for f in m.flag_reasons or []],
                      "deleted": m.deleted_at is not None, "created_at": m.created_at} for m in rows],
    }


@router.post("/conversations/{conv_id}/lock")
def lock_conversation(conv_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("complaints.manage")),
                      db: Session = Depends(get_db)):
    c = db.get(Conversation, parse_id(conv_id, "Conversation"))
    if c is None:
        raise not_found("Conversation")
    check_scope(admin, c.university_id)
    c.is_locked, c.locked_reason = True, body.reason
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.conversation_locked", entity_type="conversation",
          entity_id=c.id, university_id=c.university_id, severity="warning", reason=body.reason)
    db.commit()
    return {"ok": True}


@router.post("/reviews/{review_id}/hide")
def hide_review(review_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("complaints.manage")),
                db: Session = Depends(get_db)):
    r = db.get(Review, parse_id(review_id, "Review"))
    if r is None:
        raise not_found("Review")
    r.is_hidden, r.hidden_reason = True, body.reason
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.review_hidden", entity_type="review",
          entity_id=r.id, severity="notice", reason=body.reason)
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------- complaints
def _complaint_row(c: Complaint, assignees: dict) -> dict:
    return {"id": str(c.id), "subject_type": c.subject_type, "subject_id": str(c.subject_id), "category": c.category,
            "severity": c.severity, "status": c.status, "report_count": c.report_count,
            "assigned_admin": assignees.get(c.assigned_admin_id) if c.assigned_admin_id else None,
            "assigned_admin_id": str(c.assigned_admin_id) if c.assigned_admin_id else None,
            "action_taken": c.action_taken, "resolution": c.resolution, "resolution_reason": c.resolution_reason,
            "created_at": c.created_at, "updated_at": c.updated_at, "resolved_at": c.resolved_at}


@router.get("/complaints")
def list_complaints(page: Page = Depends(), status: str | None = Query(None, pattern=r"^[a-z_,]+$"),
                    severity: str | None = Query(None, pattern=r"^[a-z,]+$"), mine: bool = False,
                    admin: AdminUser = Depends(require_perm("complaints.manage")), db: Session = Depends(get_db)):
    stmt = scoped(select(Complaint), Complaint.university_id, admin)
    if status:
        stmt = stmt.where(Complaint.status.in_(status.split(",")))
    if severity:
        stmt = stmt.where(Complaint.severity.in_(severity.split(",")))
    if mine:
        stmt = stmt.where(Complaint.assigned_admin_id == admin.id)
    order = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    from sqlalchemy import case

    stmt = stmt.order_by(case(order, value=Complaint.severity), Complaint.created_at.asc())
    rows, total = paginate(db, stmt, page, unique=False)
    names = dict(db.execute(select(AdminUser.id, AdminUser.full_name)).all())
    return page_body([_complaint_row(c, names) for c in rows], total, page)


def _load_complaint(db: Session, cid: str, admin: AdminUser) -> Complaint:
    c = db.get(Complaint, parse_id(cid, "Complaint"))
    if c is None:
        raise not_found("Complaint")
    check_scope(admin, c.university_id)
    return c


def _subject_summary(db: Session, c: Complaint) -> dict:
    t, sid = c.subject_type, c.subject_id
    if t == "product" and (p := db.get(Product, sid)):
        return {"type": t, "id": str(p.id), "title": p.title, "status": p.status, "seller_id": str(p.seller_id),
                "seller": p.seller.full_name}
    if t == "student" and (s := db.get(Student, sid)):
        return {"type": t, "id": str(s.id), "title": s.full_name, "status": s.status, "email": s.email}
    if t == "transaction" and (x := db.get(Transaction, sid)):
        return {"type": t, "id": str(x.id), "title": x.product.title, "status": x.status,
                "amount": float(x.agreed_amount), "buyer": x.buyer.full_name, "seller": x.seller.full_name}
    if t == "conversation" and (cv := db.get(Conversation, sid)):
        return {"type": t, "id": str(cv.id), "title": f"Chat about {cv.product.title}", "conversation_id": str(cv.id)}
    if t == "message" and (m := db.get(Message, sid)):
        return {"type": t, "id": str(m.id), "title": (m.body or "Photo")[:120], "conversation_id": str(m.conversation_id),
                "sender_id": str(m.sender_id)}
    if t == "review" and (r := db.get(Review, sid)):
        return {"type": t, "id": str(r.id), "title": f"{r.rating}★ review", "comment": r.comment, "hidden": r.is_hidden}
    return {"type": t, "id": str(sid), "title": "(unavailable)"}


@router.get("/complaints/{complaint_id}")
def complaint_detail(complaint_id: str, admin: AdminUser = Depends(require_perm("complaints.manage")),
                     db: Session = Depends(get_db)):
    c = _load_complaint(db, complaint_id, admin)
    reports = db.scalars(select(Report).where(Report.complaint_id == c.id).order_by(Report.created_at)).all()
    evidence = db.scalars(select(ComplaintEvidence).where(ComplaintEvidence.complaint_id == c.id)).all()
    urls = storage.signed_urls("complaint-evidence", [e.storage_path for e in evidence])
    notes = db.scalars(select(ComplaintNote).where(ComplaintNote.complaint_id == c.id).order_by(ComplaintNote.created_at)).all()
    names = dict(db.execute(select(AdminUser.id, AdminUser.full_name)).all())
    return {
        **_complaint_row(c, names),
        "subject": _subject_summary(db, c),
        "reports": [{"id": str(r.id), "reason": r.reason, "description": r.description, "status": r.status,
                     "reporter": {"id": str(r.reporter_id), "full_name": r.reporter.full_name, "email": r.reporter.email},
                     "created_at": r.created_at} for r in reports],
        "evidence": [{"id": str(e.id), "url": urls.get(e.storage_path), "mime_type": e.mime_type, "note": e.note,
                      "from": "student" if e.uploaded_by_student else "admin", "sha256": e.sha256,
                      "created_at": e.created_at} for e in evidence],
        "notes": [{"id": str(n.id), "admin": names.get(n.admin_id), "note": n.note, "created_at": n.created_at}
                  for n in notes],
    }


class AssignIn(StrictModel):
    admin_id: str | None = None


@router.post("/complaints/{complaint_id}/assign")
def assign_complaint(complaint_id: str, body: AssignIn, admin: AdminUser = Depends(require_perm("complaints.manage")),
                     db: Session = Depends(get_db)):
    c = _load_complaint(db, complaint_id, admin)
    assignee = None
    if body.admin_id:
        assignee = db.get(AdminUser, parse_ref(body.admin_id, "admin_id"))
        if assignee is None or not assignee.is_active:
            raise bad_request("invalid_admin", "Choose an active administrator")
    c.assigned_admin_id = assignee.id if assignee else None
    if c.status == "open" and assignee:
        c.status = "investigating"
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.complaint_assigned", entity_type="complaint",
          entity_id=c.id, university_id=c.university_id, metadata={"assignee": body.admin_id})
    db.commit()
    return {"ok": True, "status": c.status}


class NoteBody(StrictModel):
    note: CleanStr = Field(min_length=1, max_length=4000)


@router.post("/complaints/{complaint_id}/notes", status_code=201)
def add_note(complaint_id: str, body: NoteBody, admin: AdminUser = Depends(require_perm("complaints.manage")),
             db: Session = Depends(get_db)):
    c = _load_complaint(db, complaint_id, admin)
    db.add(ComplaintNote(complaint_id=c.id, admin_id=admin.id, note=body.note))
    if c.status == "open":
        c.status = "investigating"
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.complaint_note_added", entity_type="complaint",
          entity_id=c.id, university_id=c.university_id)
    db.commit()
    return {"ok": True}


class EvidenceRequestIn(StrictModel):
    message: CleanStr = Field(min_length=5, max_length=1000)


@router.post("/complaints/{complaint_id}/request-evidence")
def request_evidence(complaint_id: str, body: EvidenceRequestIn,
                     admin: AdminUser = Depends(require_perm("complaints.manage")), db: Session = Depends(get_db)):
    c = _load_complaint(db, complaint_id, admin)
    if c.status in ("resolved", "dismissed"):
        raise conflict("complaint_closed", "This complaint is closed")
    c.status = "awaiting_evidence"
    for r in db.scalars(select(Report).where(Report.complaint_id == c.id)):
        notify_student(db, r.reporter_id, "complaint.evidence_requested", "More information needed",
                       body.message, entity_type="report", entity_id=r.id, email=True)
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.complaint_evidence_requested",
          entity_type="complaint", entity_id=c.id, university_id=c.university_id, reason=body.message)
    db.commit()
    return {"ok": True, "status": c.status}


class ActionIn(StrictModel):
    action_taken: CleanStr = Field(min_length=5, max_length=500)


@router.post("/complaints/{complaint_id}/action")
def record_action(complaint_id: str, body: ActionIn, admin: AdminUser = Depends(require_perm("complaints.manage")),
                  db: Session = Depends(get_db)):
    c = _load_complaint(db, complaint_id, admin)
    if c.status in ("resolved", "dismissed"):
        raise conflict("complaint_closed", "This complaint is closed")
    c.status, c.action_taken = "action_taken", body.action_taken
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.complaint_action", entity_type="complaint",
          entity_id=c.id, university_id=c.university_id, severity="notice", reason=body.action_taken)
    db.commit()
    return {"ok": True, "status": c.status}


class ResolveIn(StrictModel):
    resolution: Literal["upheld", "not_upheld", "duplicate", "insufficient_evidence"]
    reason: CleanStr = Field(min_length=5, max_length=1000)


def _close(db: Session, admin: AdminUser, c: Complaint, status: str, resolution: str, reason: str) -> None:
    if c.status in ("resolved", "dismissed"):
        raise conflict("complaint_closed", "This complaint is already closed")
    c.status, c.resolution, c.resolution_reason = status, resolution, reason
    c.resolved_by, c.resolved_at = admin.id, utcnow()
    for r in db.scalars(select(Report).where(Report.complaint_id == c.id)):
        r.status = "resolved" if status == "resolved" else "dismissed"
        notify_student(db, r.reporter_id, "complaint.updated", "Your report was reviewed",
                       f"Outcome: {resolution.replace('_', ' ')}. {reason}", entity_type="report", entity_id=r.id)
    audit(db, actor_role="admin", actor_id=admin.id, action=f"admin.complaint_{status}", entity_type="complaint",
          entity_id=c.id, university_id=c.university_id, severity="notice", reason=reason,
          metadata={"resolution": resolution})


@router.post("/complaints/{complaint_id}/resolve")
def resolve_complaint(complaint_id: str, body: ResolveIn, admin: AdminUser = Depends(require_perm("complaints.manage")),
                      db: Session = Depends(get_db)):
    c = _load_complaint(db, complaint_id, admin)
    _close(db, admin, c, "resolved", body.resolution, body.reason)
    db.commit()
    return {"ok": True, "status": c.status}


@router.post("/complaints/{complaint_id}/dismiss")
def dismiss_complaint(complaint_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("complaints.manage")),
                      db: Session = Depends(get_db)):
    c = _load_complaint(db, complaint_id, admin)
    _close(db, admin, c, "dismissed", "not_upheld", body.reason)
    db.commit()
    return {"ok": True, "status": c.status}


# ----------------------------------------------------------------------------- audit log
def csv_cell(value) -> str:
    """Flatten a value for CSV and neutralise spreadsheet formula injection (CWE-1236):
    reasons and similar fields are user supplied and must never execute when opened in Excel."""
    v = "" if value is None else str(value).replace("\r", " ").replace("\n", " ")
    return "'" + v if v[:1] in ("=", "+", "-", "@", "\t") else v


def _audit_query(admin: AdminUser, date_from, date_to, actor_id, actor_role, action, entity_type, entity_id, severity):
    stmt = select(AuditLog)
    if admin.university_id:
        stmt = stmt.where(or_(AuditLog.university_id == admin.university_id, AuditLog.actor_id == admin.id))
    if date_from:
        stmt = stmt.where(AuditLog.created_at >= date_from)
    if date_to:
        stmt = stmt.where(AuditLog.created_at <= date_to)
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == parse_ref(actor_id, "actor_id"))
    if actor_role:
        stmt = stmt.where(AuditLog.actor_role == actor_role)
    if action:
        stmt = stmt.where(AuditLog.action.ilike(f"{action.strip()}%"))
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id.strip())
    if severity:
        stmt = stmt.where(AuditLog.severity.in_(severity.split(",")))
    return stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())


@router.get("/audit-logs")
def audit_logs(page: Page = Depends(), date_from: datetime | None = None, date_to: datetime | None = None,
               actor_id: str | None = None,
               actor_role: Literal["student", "admin", "system", "anonymous"] | None = None,
               action: str | None = Query(None, max_length=80), entity_type: str | None = Query(None, max_length=40),
               entity_id: str | None = Query(None, max_length=64),
               severity: str | None = Query(None, pattern=r"^[a-z,]+$"),
               admin: AdminUser = Depends(require_perm("audit.read")), db: Session = Depends(get_db)):
    stmt = _audit_query(admin, date_from, date_to, actor_id, actor_role, action, entity_type, entity_id, severity)
    rows, total = paginate(db, stmt, page, unique=False)
    names = {**dict(db.execute(select(AdminUser.id, AdminUser.full_name)).all())}
    student_ids = {r.actor_id for r in rows if r.actor_role == "student" and r.actor_id}
    if student_ids:
        names.update(dict(db.execute(select(Student.id, Student.full_name).where(Student.id.in_(student_ids))).all()))
    return page_body([{**audit_row(r), "actor_name": names.get(r.actor_id)} for r in rows], total, page)


@router.get("/audit-logs/export")
def export_audit_logs(date_from: datetime | None = None, date_to: datetime | None = None, actor_id: str | None = None,
                      actor_role: Literal["student", "admin", "system", "anonymous"] | None = None,
                      action: str | None = Query(None, max_length=80), entity_type: str | None = None,
                      entity_id: str | None = None, severity: str | None = Query(None, pattern=r"^[a-z,]+$"),
                      admin: AdminUser = Depends(require_perm("audit.read")), db: Session = Depends(get_db)):
    stmt = _audit_query(admin, date_from, date_to, actor_id, actor_role, action, entity_type, entity_id, severity)
    rows = db.scalars(stmt.limit(20_000)).all()
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.audit_exported", entity_type="audit_logs",
          severity="notice", metadata={"rows": len(rows)})
    db.commit()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "created_at", "actor_role", "actor_id", "action", "entity_type", "entity_id", "severity",
                "reason", "ip_address"])
    for r in rows:
        w.writerow([r.id, r.created_at.isoformat(), r.actor_role, csv_cell(r.actor_id), csv_cell(r.action),
                    csv_cell(r.entity_type), csv_cell(r.entity_id), r.severity, csv_cell(r.reason),
                    csv_cell(r.ip_address)])
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=campcart-audit.csv"})
