"""Reviews, reports and notifications."""
from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.deps import current_student, verified_student
from app.core.errors import conflict, not_found
from app.core.security import utcnow
from app.db.session import get_db
from app.models import (
    Complaint,
    ComplaintEvidence,
    Conversation,
    Message,
    Notification,
    Product,
    Report,
    Review,
    Student,
    Transaction,
)
from app.routers.common import Page, page_body, paginate, parse_id, parse_ref
from app.schemas import ReportIn, ReviewIn
from app.services import storage
from app.services.audit import audit
from app.services.notify import notify_admins, notify_student
from app.services.serializers import public_students

router = APIRouter(tags=["community"])

SEVERITY = {
    "harassment": "high", "fraudulent_seller": "high", "fraudulent_buyer": "high", "fake_payment_proof": "high",
    "fake_product": "high", "suspicious_activity": "medium", "damaged_product": "medium",
    "incorrect_description": "low", "policy_violation": "medium", "other": "low",
}


# ----------------------------------------------------------------------------- reviews
@router.post("/reviews", status_code=201)
def create_review(body: ReviewIn, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    tx = db.get(Transaction, parse_ref(body.transaction_id, "transaction_id"))
    if tx is None or viewer.id not in (tx.buyer_id, tx.seller_id):
        raise not_found("Transaction")
    if tx.status != "completed":
        raise conflict("not_completed", "You can review only after the deal is completed")
    if db.scalar(select(Review.id).where(Review.transaction_id == tx.id, Review.reviewer_id == viewer.id)):
        raise conflict("already_reviewed", "You already reviewed this deal")
    reviewee = tx.seller_id if viewer.id == tx.buyer_id else tx.buyer_id
    r = Review(transaction_id=tx.id, reviewer_id=viewer.id, reviewee_id=reviewee, rating=body.rating,
               comment=body.comment)
    db.add(r)
    notify_student(db, reviewee, "review.received", "New rating",
                   f"{viewer.full_name} rated you {body.rating}★ for {tx.product.title}.",
                   entity_type="transaction", entity_id=tx.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="review.created", entity_type="review",
          entity_id=r.id, university_id=tx.university_id, metadata={"rating": body.rating})
    db.commit()
    return {"id": str(r.id), "rating": r.rating, "comment": r.comment}


@router.get("/reviews/{user_id}")
def list_reviews(user_id: str, page: Page = Depends(), viewer: Student = Depends(verified_student),
                 db: Session = Depends(get_db)):
    target = db.get(Student, parse_id(user_id, "Student"))
    if target is None or target.university_id != viewer.university_id:
        raise not_found("Student")
    stmt = select(Review).where(Review.reviewee_id == target.id, Review.is_hidden.is_(False)).order_by(Review.created_at.desc())
    rows, total = paginate(db, stmt, page)
    summary = public_students(db, [target])[target.id]
    dist = dict(db.execute(select(Review.rating, func.count()).where(
        Review.reviewee_id == target.id, Review.is_hidden.is_(False)).group_by(Review.rating)).all())
    items = [{"id": str(r.id), "rating": r.rating, "comment": r.comment, "created_at": r.created_at,
              "reviewer": {"id": str(r.reviewer_id), "full_name": r.reviewer.full_name},
              "as": "buyer" if r.reviewer_id == db.get(Transaction, r.transaction_id).buyer_id else "seller"}
             for r in rows]
    return {**page_body(items, total, page), "summary": summary,
            "distribution": {str(k): dist.get(k, 0) for k in range(1, 6)}}


# ----------------------------------------------------------------------------- reports
def _resolve_target(db: Session, viewer: Student, target_type: str, target_id) -> tuple:
    """Returns (university_id, subject_owner_id). Raises 404 if the viewer can't see the target."""
    if target_type == "product":
        p = db.get(Product, target_id)
        if p and p.university_id == viewer.university_id:
            return p.university_id, p.seller_id
    elif target_type == "student":
        s = db.get(Student, target_id)
        if s and s.university_id == viewer.university_id and s.id != viewer.id:
            return s.university_id, s.id
    elif target_type == "conversation":
        c = db.get(Conversation, target_id)
        if c and viewer.id in (c.buyer_id, c.seller_id):
            return c.university_id, c.seller_id if viewer.id == c.buyer_id else c.buyer_id
    elif target_type == "message":
        m = db.get(Message, target_id)
        if m:
            c = db.get(Conversation, m.conversation_id)
            if c and viewer.id in (c.buyer_id, c.seller_id) and m.sender_id != viewer.id:
                return c.university_id, m.sender_id
    elif target_type == "review":
        r = db.get(Review, target_id)
        if r and r.reviewee_id == viewer.id:
            return viewer.university_id, r.reviewer_id
    elif target_type == "transaction":
        t = db.get(Transaction, target_id)
        if t and viewer.id in (t.buyer_id, t.seller_id):
            return t.university_id, t.seller_id if viewer.id == t.buyer_id else t.buyer_id
    raise not_found("Report target")


@router.post("/reports", status_code=201)
def create_report(body: ReportIn, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    target_id = parse_ref(body.target_id, "target_id")
    university_id, _owner = _resolve_target(db, viewer, body.target_type, target_id)
    if db.scalar(select(Report.id).where(Report.reporter_id == viewer.id, Report.target_type == body.target_type,
                                         Report.target_id == target_id,
                                         Report.status.in_(["submitted", "under_review"]))):
        raise conflict("already_reported", "You already have an open report about this")
    complaint = db.scalar(select(Complaint).where(
        Complaint.subject_type == body.target_type, Complaint.subject_id == target_id,
        Complaint.status.in_(["open", "investigating", "awaiting_evidence", "action_taken"])))
    if complaint is None:
        complaint = Complaint(university_id=university_id, subject_type=body.target_type, subject_id=target_id,
                              category=body.reason, severity=SEVERITY.get(body.reason, "medium"), report_count=0)
        db.add(complaint)
        db.flush()
    complaint.report_count += 1
    if complaint.report_count >= 3 and complaint.severity in ("low", "medium"):
        complaint.severity = "high"  # repeated independent reports escalate
    report = Report(reporter_id=viewer.id, complaint_id=complaint.id, target_type=body.target_type,
                    target_id=target_id, reason=body.reason, description=body.description)
    db.add(report)
    db.flush()
    notify_admins(db, "report.new", "New report",
                  f"{body.target_type.title()} reported for {body.reason.replace('_', ' ')}.",
                  university_id=university_id, entity_type="complaint", entity_id=complaint.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="report.created", entity_type=body.target_type,
          entity_id=target_id, university_id=university_id,
          metadata={"report_id": str(report.id), "complaint_id": str(complaint.id), "reason": body.reason})
    db.commit()
    return {"id": str(report.id), "status": report.status, "complaint_id": str(complaint.id)}


@router.get("/reports/mine")
def my_reports(page: Page = Depends(), viewer: Student = Depends(current_student), db: Session = Depends(get_db)):
    stmt = select(Report).where(Report.reporter_id == viewer.id).order_by(Report.created_at.desc())
    rows, total = paginate(db, stmt, page)
    items = []
    for r in rows:
        c = db.get(Complaint, r.complaint_id) if r.complaint_id else None
        items.append({"id": str(r.id), "target_type": r.target_type, "target_id": str(r.target_id),
                      "reason": r.reason, "description": r.description, "status": r.status,
                      "resolution": c.resolution if c and c.status in ("resolved", "dismissed") else None,
                      "awaiting_evidence": bool(c and c.status == "awaiting_evidence"),
                      "created_at": r.created_at, "updated_at": r.updated_at})
    return page_body(items, total, page)


@router.post("/reports/{report_id}/evidence", status_code=201)
async def add_report_evidence(report_id: str, file: UploadFile = File(...),
                              note: str | None = Form(None, max_length=500),
                              viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    r = db.get(Report, parse_id(report_id, "Report"))
    if r is None or r.reporter_id != viewer.id or r.complaint_id is None:
        raise not_found("Report")
    c = db.get(Complaint, r.complaint_id)
    if c.status in ("resolved", "dismissed"):
        raise conflict("complaint_closed", "This report is already closed")
    obj = await storage.store_upload(file, bucket="complaint-evidence", prefix=str(c.id),
                                     allow=storage.IMAGE_MIMES | {storage.PDF_MIME}, max_bytes=10 * 1024 * 1024)
    db.add(ComplaintEvidence(complaint_id=c.id, report_id=r.id, uploaded_by_student=viewer.id,
                             storage_path=obj.path, mime_type=obj.mime_type, size_bytes=obj.size_bytes,
                             sha256=obj.sha256, note=(note or "").strip()[:500] or None))
    if c.status == "awaiting_evidence":
        c.status = "investigating"
    notify_admins(db, "complaint.evidence", "New evidence uploaded",
                  "A reporter added evidence to an open complaint.", university_id=c.university_id,
                  entity_type="complaint", entity_id=c.id)
    audit(db, actor_role="student", actor_id=viewer.id, action="complaint.evidence_uploaded",
          entity_type="complaint", entity_id=c.id, metadata={"sha256": obj.sha256})
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------- notifications
@router.get("/notifications")
def list_notifications(page: Page = Depends(), unread_only: bool = False,
                       viewer: Student = Depends(current_student), db: Session = Depends(get_db)):
    stmt = select(Notification).where(Notification.student_id == viewer.id)
    if unread_only:
        stmt = stmt.where(Notification.read_at.is_(None))
    rows, total = paginate(db, stmt.order_by(Notification.created_at.desc()), page)
    unread = db.scalar(select(func.count()).select_from(Notification).where(
        Notification.student_id == viewer.id, Notification.read_at.is_(None)))
    items = [{"id": str(n.id), "type": n.type, "title": n.title, "body": n.body, "entity_type": n.entity_type,
              "entity_id": str(n.entity_id) if n.entity_id else None, "read": n.read_at is not None,
              "created_at": n.created_at} for n in rows]
    return {**page_body(items, total, page), "unread": unread}


@router.get("/notifications/unread-count")
def notifications_unread(viewer: Student = Depends(current_student), db: Session = Depends(get_db)):
    return {"unread": db.scalar(select(func.count()).select_from(Notification).where(
        Notification.student_id == viewer.id, Notification.read_at.is_(None)))}


@router.post("/notifications/{notification_id}/read")
def mark_read(notification_id: str, viewer: Student = Depends(current_student), db: Session = Depends(get_db)):
    db.execute(update(Notification).where(Notification.id == parse_id(notification_id, "Notification"),
                                          Notification.student_id == viewer.id, Notification.read_at.is_(None))
               .values(read_at=utcnow()))
    db.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
def mark_all_read(viewer: Student = Depends(current_student), db: Session = Depends(get_db)):
    db.execute(update(Notification).where(Notification.student_id == viewer.id, Notification.read_at.is_(None))
               .values(read_at=utcnow()))
    db.commit()
    return {"ok": True}
