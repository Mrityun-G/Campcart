"""Admin: dashboard analytics, student management, listing moderation."""
from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy import Date, cast, distinct, func, or_, select
from sqlalchemy.orm import Session

from app.core.deps import admin_scope, require_perm
from app.core.errors import conflict, not_found
from app.core.security import utcnow
from app.db.session import act_as_admin, get_db
from app.models import (
    AdminUser,
    AuditLog,
    Category,
    Complaint,
    Offer,
    Product,
    ProductApproval,
    Report,
    Student,
    StudentVerification,
    Transaction,
)
from app.routers.common import Page, page_body, paginate, parse_id
from app.schemas import CleanStr, OptCleanStr, StrictModel
from app.services import sessions, storage
from app.services.audit import audit
from app.services.matching import notify_matching_buyers
from app.services.notify import notify_student
from app.services.serializers import money, product_cards, product_detail, student_stats
from app.services.system_settings import get_setting

router = APIRouter(prefix="/admin", tags=["admin"])


class ReasonIn(StrictModel):
    reason: CleanStr = Field(min_length=5, max_length=1000)


class NoteIn(StrictModel):
    note: OptCleanStr = Field(default=None, max_length=1000)


def scoped(stmt, column, admin: AdminUser):
    uni = admin_scope(admin)
    return stmt.where(column == uni) if uni else stmt


def check_scope(admin: AdminUser, university_id) -> None:
    uni = admin_scope(admin)
    if uni and university_id != uni:
        raise not_found("Record")


# ----------------------------------------------------------------------------- dashboard
def _series(db: Session, column, days: int, where=(), value=None, scope_col=None, admin=None) -> list[dict]:
    start = date.today() - timedelta(days=days - 1)
    day = cast(func.timezone("UTC", column), Date)
    stmt = select(day, value if value is not None else func.count()).where(column >= start, *where).group_by(day)
    if scope_col is not None and admin is not None:
        stmt = scoped(stmt, scope_col, admin)
    data = {d: v for d, v in db.execute(stmt).all()}
    return [{"date": (start + timedelta(days=i)).isoformat(),
             "value": float(data.get(start + timedelta(days=i), 0) or 0)} for i in range(days)]


@router.get("/dashboard")
def dashboard(days: int = Query(30, ge=7, le=180), admin: AdminUser = Depends(require_perm("students.read")),
              db: Session = Depends(get_db)):
    def count(model, *where, col=None):
        stmt = select(func.count()).select_from(model).where(*where)
        if col is not None:
            stmt = scoped(stmt, col, admin)
        return db.scalar(stmt) or 0

    S, P, O, T = Student, Product, Offer, Transaction  # noqa: E741
    students = dict(db.execute(scoped(select(S.status, func.count()).where(S.deleted_at.is_(None)).group_by(S.status),
                                      S.university_id, admin)).all())
    products = dict(db.execute(scoped(select(P.status, func.count()).where(P.deleted_at.is_(None)).group_by(P.status),
                                      P.university_id, admin)).all())
    tx = dict(db.execute(scoped(select(T.status, func.count()).group_by(T.status), T.university_id, admin)).all())
    sellers = db.scalar(scoped(select(func.count(distinct(P.seller_id))), P.university_id, admin)) or 0
    buyers = db.scalar(scoped(select(func.count(distinct(O.buyer_id))).join(P, P.id == O.product_id),
                              P.university_id, admin)) or 0
    offers_open = db.scalar(scoped(select(func.count()).select_from(O).join(P, P.id == O.product_id)
                                   .where(O.status.in_(["pending", "countered"])), P.university_id, admin)) or 0
    negotiating = db.scalar(scoped(select(func.count()).select_from(O).join(P, P.id == O.product_id)
                                   .where(O.status.in_(["pending", "countered"]), O.round > 1), P.university_id, admin)) or 0
    confirmed_value = db.scalar(scoped(select(func.coalesce(func.sum(T.agreed_amount), 0)).where(T.status == "completed"),
                                       T.university_id, admin))
    reported_users = count(Complaint, Complaint.subject_type == "student", col=Complaint.university_id)
    reported_products = count(Complaint, Complaint.subject_type == "product", col=Complaint.university_id)
    pending_complaints = count(Complaint, Complaint.status.in_(["open", "investigating", "awaiting_evidence"]),
                               col=Complaint.university_id)

    categories = db.execute(scoped(
        select(Category.name, func.count()).join(P, P.category_id == Category.id)
        .where(P.status.in_(["approved", "reserved", "sold"]), P.deleted_at.is_(None))
        .group_by(Category.name).order_by(func.count().desc()), P.university_id, admin)).all()

    offers_join = select(O.created_at.label("created_at"), O.buyer_id.label("buyer_id"), P.university_id.label("uni")) \
        .join(P, P.id == O.product_id).subquery()
    reports_join = select(Report.created_at.label("created_at"), S.university_id.label("uni")) \
        .join(S, S.id == Report.reporter_id).subquery()
    return {
        "generated_at": utcnow(),
        "scope_university_id": str(admin.university_id) if admin.university_id else None,
        "metrics": {
            "students_total": sum(students.values()),
            "students_verified": students.get("verified", 0),
            "students_pending": students.get("pending_verification", 0),
            "students_suspended": students.get("suspended", 0),
            "students_blocked": students.get("blocked", 0),
            "sellers_total": sellers,
            "buyers_total": buyers,
            "listings_active": products.get("approved", 0),
            "listings_pending": products.get("submitted", 0) + products.get("under_review", 0),
            "listings_approved_all_time": db.scalar(scoped(
                select(func.count()).select_from(ProductApproval).join(P, P.id == ProductApproval.product_id)
                .where(ProductApproval.action == "approved"), P.university_id, admin)) or 0,
            "listings_rejected": products.get("rejected", 0) + products.get("changes_requested", 0),
            "listings_reserved": products.get("reserved", 0),
            "listings_sold": products.get("sold", 0),
            "offers_active": offers_open,
            "negotiations_active": negotiating,
            "transactions_total": sum(tx.values()),
            "transactions_live": sum(tx.get(s, 0) for s in ("reserved", "awaiting_confirmation",
                                                            "exchange_scheduled", "handover_pending")),
            "transactions_completed": tx.get("completed", 0),
            "transactions_cancelled": tx.get("cancelled", 0),
            "transactions_disputed": tx.get("disputed", 0),
            "confirmed_value": money(confirmed_value),
            "reported_users": reported_users,
            "reported_products": reported_products,
            "complaints_pending": pending_complaints,
        },
        "charts": {
            "registrations": _series(db, S.created_at, days, scope_col=S.university_id, admin=admin),
            "listings": _series(db, P.submitted_at, days, scope_col=P.university_id, admin=admin),
            "buyer_activity": _series(db, offers_join.c.created_at, days, value=func.count(distinct(offers_join.c.buyer_id)),
                                      scope_col=offers_join.c.uni, admin=admin),
            "seller_activity": _series(db, P.submitted_at, days, value=func.count(distinct(P.seller_id)),
                                       scope_col=P.university_id, admin=admin),
            "transaction_volume": _series(db, T.created_at, days, scope_col=T.university_id, admin=admin),
            "completed_sales": _series(db, T.completed_at, days, where=(T.status == "completed",),
                                       value=func.sum(T.agreed_amount), scope_col=T.university_id, admin=admin),
            "reports": _series(db, reports_join.c.created_at, days, scope_col=reports_join.c.uni, admin=admin),
            "categories": [{"name": n, "value": c} for n, c in categories],
        },
    }


# ----------------------------------------------------------------------------- students
def _student_row(s: Student, stats: dict) -> dict:
    return {
        "id": str(s.id),
        "full_name": s.full_name,
        "email": s.email,
        "registration_number": s.registration_number,
        "university": s.university.short_name or s.university.name,
        "department": s.department.name if s.department else None,
        "academic_year": s.academic_year,
        "semester": s.semester,
        "roles": sorted(s.role_set),
        "status": s.status,
        "status_reason": s.status_reason,
        "email_verified": s.email_verified_at is not None,
        "created_at": s.created_at,
        "last_login_at": s.last_login_at,
        "rating_avg": stats.get("rating_avg"),
        "completed_count": stats.get("completed_count", 0),
    }


@router.get("/students")
def list_students(page: Page = Depends(), status: str | None = Query(None, pattern=r"^[a-z_,]+$"),
                  q: str | None = Query(None, max_length=80),
                  admin: AdminUser = Depends(require_perm("students.read")), db: Session = Depends(get_db)):
    stmt = scoped(select(Student).where(Student.deleted_at.is_(None)), Student.university_id, admin)
    if status:
        stmt = stmt.where(Student.status.in_(status.split(",")))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Student.full_name.ilike(like), Student.email.ilike(like),
                              Student.registration_number.ilike(like)))
    stmt = stmt.order_by(Student.created_at.desc())
    rows, total = paginate(db, stmt, page)
    stats = student_stats(db, [s.id for s in rows])
    return page_body([_student_row(s, stats.get(s.id, {})) for s in rows], total, page)


def _load_student(db: Session, student_id: str, admin: AdminUser, *, lock: bool = False) -> Student:
    q = select(Student).where(Student.id == parse_id(student_id, "Student"))
    if lock:
        q = q.with_for_update(of=Student)
    s = db.scalars(q).unique().one_or_none()
    if s is None or s.deleted_at is not None:
        raise not_found("Student")
    check_scope(admin, s.university_id)
    return s


@router.get("/students/{student_id}")
def student_detail(student_id: str, admin: AdminUser = Depends(require_perm("students.read")),
                   db: Session = Depends(get_db)):
    s = _load_student(db, student_id, admin)
    stats = student_stats(db, [s.id]).get(s.id, {})
    verifs = db.scalars(select(StudentVerification).where(StudentVerification.student_id == s.id)
                        .order_by(StudentVerification.created_at.desc())).all()
    doc_urls = storage.signed_urls("verification-docs", [v.evidence_path for v in verifs])
    listing_counts = dict(db.execute(select(Product.status, func.count()).where(Product.seller_id == s.id)
                                     .group_by(Product.status)).all())
    purchases = db.scalar(select(func.count()).select_from(Transaction).where(
        Transaction.buyer_id == s.id, Transaction.status == "completed"))
    sales = db.scalar(select(func.count()).select_from(Transaction).where(
        Transaction.seller_id == s.id, Transaction.status == "completed"))
    complaints = db.scalars(select(Complaint).where(
        or_(Complaint.subject_id == s.id,
            Complaint.subject_id.in_(select(Product.id).where(Product.seller_id == s.id))))
        .order_by(Complaint.created_at.desc()).limit(20)).all()
    filed = db.scalar(select(func.count()).select_from(Report).where(Report.reporter_id == s.id))
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.viewed_student", entity_type="student",
          entity_id=s.id, university_id=s.university_id)
    db.commit()
    return {
        **_student_row(s, stats),
        "phone": s.phone,
        "avatar_url": storage.signed_url("avatars", s.avatar_path),
        "verified_at": s.verified_at,
        "verifications": [
            {"id": str(v.id), "kind": v.kind, "status": v.status, "method": v.method, "notes": v.notes,
             "document_url": doc_urls.get(v.evidence_path) if v.evidence_path else None,
             "created_at": v.created_at, "reviewed_at": v.reviewed_at}
            for v in verifs
        ],
        "listing_count": sum(listing_counts.values()),
        "listings_by_status": listing_counts,
        "purchase_count": purchases,
        "sale_count": sales,
        "reports_filed": filed,
        "complaints": [
            {"id": str(c.id), "subject_type": c.subject_type, "category": c.category, "status": c.status,
             "severity": c.severity, "created_at": c.created_at}
            for c in complaints
        ],
    }


@router.get("/students/{student_id}/activity")
def student_activity(student_id: str, page: Page = Depends(), admin: AdminUser = Depends(require_perm("audit.read")),
                     db: Session = Depends(get_db)):
    s = _load_student(db, student_id, admin)
    stmt = select(AuditLog).where(or_(AuditLog.actor_id == s.id, AuditLog.entity_id == str(s.id))) \
        .order_by(AuditLog.created_at.desc())
    rows, total = paginate(db, stmt, page, unique=False)
    return page_body([audit_row(r) for r in rows], total, page)


def audit_row(r: AuditLog) -> dict:
    return {"id": r.id, "actor_id": str(r.actor_id) if r.actor_id else None, "actor_role": r.actor_role,
            "action": r.action, "entity_type": r.entity_type, "entity_id": r.entity_id, "severity": r.severity,
            "reason": r.reason, "metadata": r.metadata_, "ip_address": str(r.ip_address) if r.ip_address else None,
            "created_at": r.created_at}


def _set_student_status(db: Session, admin: AdminUser, s: Student, status: str, action: str, reason: str | None,
                        title: str, body: str, severity: str = "notice") -> dict:
    previous = s.status
    s.status = status
    s.status_reason = reason if status in ("rejected", "suspended", "blocked") else None
    audit(db, actor_role="admin", actor_id=admin.id, action=f"admin.student_{action}", entity_type="student",
          entity_id=s.id, university_id=s.university_id, severity=severity, reason=reason,
          metadata={"from": previous, "to": status})
    notify_student(db, s.id, f"account.{action}", title, body, entity_type="student", entity_id=s.id, email=True)
    db.commit()
    db.refresh(s)
    return _student_row(s, student_stats(db, [s.id]).get(s.id, {}))


@router.post("/students/{student_id}/verify")
def verify_student(student_id: str, body: NoteIn | None = None,
                   admin: AdminUser = Depends(require_perm("students.verify")), db: Session = Depends(get_db)):
    s = _load_student(db, student_id, admin, lock=True)
    if s.email_verified_at is None:
        raise conflict("email_not_verified", "The student has not verified their university email yet")
    if s.status not in ("pending_verification", "rejected"):
        raise conflict("invalid_state", f"Student is {s.status}")
    now = utcnow()
    for v in db.scalars(select(StudentVerification).where(StudentVerification.student_id == s.id,
                                                          StudentVerification.kind == "enrollment",
                                                          StudentVerification.status == "pending")):
        v.status, v.reviewed_by, v.reviewed_at, v.notes = "approved", admin.id, now, body.note if body else None
    s.verified_at, s.verified_by = now, admin.id
    return _set_student_status(db, admin, s, "verified", "verified", body.note if body else None,
                               "You're verified!", "Your university enrollment was confirmed. Welcome to CampCart.",
                               severity="info")


@router.post("/students/{student_id}/reject")
def reject_student(student_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("students.verify")),
                   db: Session = Depends(get_db)):
    s = _load_student(db, student_id, admin, lock=True)
    if s.status != "pending_verification":
        raise conflict("invalid_state", f"Student is {s.status}")
    for v in db.scalars(select(StudentVerification).where(StudentVerification.student_id == s.id,
                                                          StudentVerification.kind == "enrollment",
                                                          StudentVerification.status == "pending")):
        v.status, v.reviewed_by, v.reviewed_at, v.notes = "rejected", admin.id, utcnow(), body.reason
    return _set_student_status(db, admin, s, "rejected", "rejected", body.reason, "Verification unsuccessful",
                               f"We couldn't confirm your enrollment: {body.reason}. You can upload a document and try again.")


@router.post("/students/{student_id}/suspend")
def suspend_student(student_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("students.moderate")),
                    db: Session = Depends(get_db)):
    s = _load_student(db, student_id, admin, lock=True)
    if s.status not in ("verified", "pending_verification"):
        raise conflict("invalid_state", f"Student is {s.status}")
    return _set_student_status(db, admin, s, "suspended", "suspended", body.reason, "Account suspended",
                               f"Your CampCart account is suspended: {body.reason}", severity="warning")


@router.post("/students/{student_id}/reactivate")
def reactivate_student(student_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("students.moderate")),
                       db: Session = Depends(get_db)):
    s = _load_student(db, student_id, admin, lock=True)
    if s.status not in ("suspended", "blocked"):
        raise conflict("invalid_state", f"Student is {s.status}")
    target = "verified" if s.verified_at else "pending_verification"
    return _set_student_status(db, admin, s, target, "reactivated", body.reason, "Account reactivated",
                               "Your CampCart account is active again.")


@router.post("/students/{student_id}/block")
def block_student(student_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("students.moderate")),
                  db: Session = Depends(get_db)):
    s = _load_student(db, student_id, admin, lock=True)
    if s.status == "blocked":
        raise conflict("invalid_state", "Student is already blocked")
    sessions.revoke_all(db, "student", s.id, "blocked_by_admin")
    return _set_student_status(db, admin, s, "blocked", "blocked", body.reason, "Account blocked",
                               f"Your CampCart account has been blocked: {body.reason}", severity="critical")


# ----------------------------------------------------------------------------- products
@router.get("/products")
def list_products(page: Page = Depends(), status: str | None = Query(None, pattern=r"^[a-z_,]+$"),
                  q: str | None = Query(None, max_length=80), flagged: bool | None = None,
                  admin: AdminUser = Depends(require_perm("products.review")), db: Session = Depends(get_db)):
    stmt = scoped(select(Product), Product.university_id, admin)
    if status:
        stmt = stmt.where(Product.status.in_(status.split(",")))
    if flagged is not None:
        stmt = stmt.where(Product.is_flagged.is_(flagged))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Product.title.ilike(like), Product.brand.ilike(like)))
    queue = status and set(status.split(",")) <= {"submitted", "under_review"}
    stmt = stmt.order_by(Product.submitted_at.asc() if queue else Product.updated_at.desc())
    rows, total = paginate(db, stmt, page)
    items = []
    for card, p in zip(product_cards(db, rows), rows, strict=True):
        items.append({**card, "submitted_at": p.submitted_at, "is_flagged": p.is_flagged,
                      "seller_email": p.seller.email, "media_count": len(p.media),
                      "video_count": sum(1 for m in p.media if m.kind == "video")})
    return page_body(items, total, page)


@router.get("/products/pending")
def pending_products(page: Page = Depends(), admin: AdminUser = Depends(require_perm("products.review")),
                     db: Session = Depends(get_db)):
    return list_products(page=page, status="submitted,under_review", q=None, flagged=None, admin=admin, db=db)


def _load_product(db: Session, product_id: str, admin: AdminUser, *, lock: bool = False) -> Product:
    q = select(Product).where(Product.id == parse_id(product_id, "Product"))
    if lock:
        q = q.with_for_update(of=Product)
    p = db.scalars(q).unique().one_or_none()
    if p is None:
        raise not_found("Product")
    check_scope(admin, p.university_id)
    return p


@router.get("/products/{product_id}")
def product_review_detail(product_id: str, admin: AdminUser = Depends(require_perm("products.review")),
                          db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin)
    detail = product_detail(db, p, None, for_admin=True)
    s = p.seller
    history = db.scalars(select(ProductApproval).where(ProductApproval.product_id == p.id)
                         .order_by(ProductApproval.created_at)).all()
    admins = {a.id: a.full_name for a in db.scalars(select(AdminUser).where(
        AdminUser.id.in_([h.actor_id for h in history if h.actor_role == "admin"])))}
    complaints = db.scalars(select(Complaint).where(or_(
        (Complaint.subject_type == "product") & (Complaint.subject_id == p.id),
        (Complaint.subject_type == "student") & (Complaint.subject_id == s.id))).order_by(Complaint.created_at.desc())).all()
    seller_counts = dict(db.execute(select(Product.status, func.count()).where(Product.seller_id == s.id)
                                    .group_by(Product.status)).all())
    flagged_other = db.scalar(select(func.count()).select_from(Product).where(
        Product.seller_id == s.id, Product.is_flagged.is_(True), Product.id != p.id))
    stats = student_stats(db, [s.id]).get(s.id, {})
    return {
        **detail,
        "seller_details": {
            "id": str(s.id), "full_name": s.full_name, "email": s.email, "registration_number": s.registration_number,
            "department": s.department.name if s.department else None, "academic_year": s.academic_year,
            "status": s.status, "verified_at": s.verified_at, "rating_avg": stats.get("rating_avg"),
            "completed_count": stats.get("completed_count", 0), "listings_by_status": seller_counts,
            "other_flagged_listings": flagged_other,
        },
        "approval_history": [
            {"action": h.action, "actor_role": h.actor_role,
             "actor_name": admins.get(h.actor_id) if h.actor_role == "admin" else None,
             "reason": h.reason, "from_status": h.from_status, "to_status": h.to_status, "created_at": h.created_at}
            for h in history
        ],
        "complaints": [{"id": str(c.id), "subject_type": c.subject_type, "category": c.category,
                        "status": c.status, "severity": c.severity, "report_count": c.report_count,
                        "created_at": c.created_at} for c in complaints],
    }


def _moderate(db: Session, admin: AdminUser, p: Product, *, to_status: str | None, action: str,
              reason: str | None, allowed_from: set[str]) -> None:
    if p.status not in allowed_from:
        raise conflict("invalid_state", f"Cannot {action.replace('_', ' ')} a {p.status.replace('_', ' ')} listing")
    act_as_admin(db)
    previous = p.status
    if to_status:
        p.status = to_status
    db.add(ProductApproval(product_id=p.id, actor_id=admin.id, actor_role="admin", action=action,
                           from_status=previous, to_status=p.status, reason=reason))
    audit(db, actor_role="admin", actor_id=admin.id, action=f"admin.product_{action}", entity_type="product",
          entity_id=p.id, university_id=p.university_id, reason=reason,
          severity="warning" if action in ("suspended", "flagged") else "notice",
          metadata={"from": previous, "to": p.status})


REVIEWABLE = {"submitted", "under_review"}


@router.post("/products/{product_id}/start-review")
def start_review(product_id: str, admin: AdminUser = Depends(require_perm("products.review")),
                 db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    if p.status == "under_review":
        return {"status": p.status}
    _moderate(db, admin, p, to_status="under_review", action="review_started", reason=None, allowed_from={"submitted"})
    db.commit()
    return {"status": p.status}


@router.post("/products/{product_id}/approve")
def approve_product(product_id: str, body: NoteIn | None = None,
                    admin: AdminUser = Depends(require_perm("products.review")), db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    if p.seller.status != "verified":
        raise conflict("seller_not_verified", "The seller's account is not verified")
    now = utcnow()
    _moderate(db, admin, p, to_status="approved", action="approved", reason=body.note if body else None,
              allowed_from=REVIEWABLE)
    p.approved_at, p.approved_by, p.review_note = now, admin.id, None
    p.expires_at = now + timedelta(days=int(get_setting(db, "listings.expiry_days")))
    notify_student(db, p.seller_id, "product.approved", "Listing approved",
                   f"{p.title} is now live for verified students at your university.",
                   entity_type="product", entity_id=p.id, email=True)
    matched = notify_matching_buyers(db, p)
    db.commit()
    return {"status": p.status, "matched_buyers_notified": matched}


@router.post("/products/{product_id}/reject")
def reject_product(product_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("products.review")),
                   db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    _moderate(db, admin, p, to_status="rejected", action="rejected", reason=body.reason, allowed_from=REVIEWABLE)
    p.review_note = body.reason
    notify_student(db, p.seller_id, "product.rejected", "Listing not approved",
                   f"{p.title}: {body.reason}. Edit and resubmit from My Listings.",
                   entity_type="product", entity_id=p.id, email=True)
    db.commit()
    return {"status": p.status}


@router.post("/products/{product_id}/request-changes")
def request_changes(product_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("products.review")),
                    db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    _moderate(db, admin, p, to_status="changes_requested", action="changes_requested", reason=body.reason,
              allowed_from=REVIEWABLE)
    p.review_note = body.reason
    notify_student(db, p.seller_id, "product.changes_requested", "Changes requested",
                   f"{p.title}: {body.reason}", entity_type="product", entity_id=p.id, email=True)
    db.commit()
    return {"status": p.status}


@router.post("/products/{product_id}/suspend")
def suspend_product(product_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("products.review")),
                    db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    _moderate(db, admin, p, to_status="suspended", action="suspended", reason=body.reason,
              allowed_from={"submitted", "under_review", "approved", "expired"})
    p.review_note = body.reason
    for o in db.scalars(select(Offer).where(Offer.product_id == p.id, Offer.status.in_(["pending", "countered"]))).unique():
        from app.models import OfferHistory

        o.status, o.closed_reason = "rejected", "Listing suspended by an administrator"
        db.add(OfferHistory(offer_id=o.id, actor_role="system", action="rejected", amount=o.current_amount,
                            note="Listing suspended"))
        notify_student(db, o.buyer_id, "offer.rejected", "Listing unavailable",
                       f"{p.title} is no longer available, so your offer was closed.", entity_type="offer", entity_id=o.id)
    notify_student(db, p.seller_id, "product.suspended", "Listing suspended", f"{p.title}: {body.reason}",
                   entity_type="product", entity_id=p.id, email=True)
    db.commit()
    return {"status": p.status}


@router.post("/products/{product_id}/reinstate")
def reinstate_product(product_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("products.review")),
                      db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    _moderate(db, admin, p, to_status="approved", action="reinstated", reason=body.reason, allowed_from={"suspended"})
    now = utcnow()
    p.approved_at, p.approved_by, p.review_note = p.approved_at or now, admin.id, None
    p.expires_at = now + timedelta(days=int(get_setting(db, "listings.expiry_days")))
    notify_student(db, p.seller_id, "product.approved", "Listing reinstated", f"{p.title} is live again.",
                   entity_type="product", entity_id=p.id)
    db.commit()
    return {"status": p.status}


@router.post("/products/{product_id}/flag")
def flag_product(product_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("products.review")),
                 db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    if p.is_flagged:
        raise conflict("already_flagged", "Listing is already flagged")
    _moderate(db, admin, p, to_status=None, action="flagged", reason=body.reason, allowed_from=set(Product_STATUSES))
    p.is_flagged = True
    db.commit()
    return {"is_flagged": True, "status": p.status}


@router.post("/products/{product_id}/unflag")
def unflag_product(product_id: str, body: ReasonIn, admin: AdminUser = Depends(require_perm("products.review")),
                   db: Session = Depends(get_db)):
    p = _load_product(db, product_id, admin, lock=True)
    if not p.is_flagged:
        raise conflict("not_flagged", "Listing is not flagged")
    _moderate(db, admin, p, to_status=None, action="unflagged", reason=body.reason, allowed_from=set(Product_STATUSES))
    p.is_flagged = False
    db.commit()
    return {"is_flagged": False, "status": p.status}


Product_STATUSES = ("draft", "submitted", "under_review", "approved", "rejected", "changes_requested", "suspended",
                    "reserved", "sold", "expired", "archived")
