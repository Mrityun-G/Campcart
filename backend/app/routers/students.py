"""Student profile, verification status, roles, devices and blocking."""
from __future__ import annotations

from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.deps import current_student, verified_student
from app.core.errors import bad_request, conflict, not_found
from app.core.security import utcnow
from app.db.session import get_db
from app.models import BlockedUser, Department, PushToken, Review, Student, StudentVerification, UserRole
from app.routers.common import parse_id, parse_ref
from app.schemas import BlockIn, ProfileUpdateIn, PushTokenIn, RolesIn
from app.services import storage
from app.services.audit import audit
from app.services.notify import notify_admins
from app.services.serializers import public_students, student_private

router = APIRouter(tags=["students"])


@router.get("/students/me")
def me(student: Student = Depends(current_student)):
    return student_private(student)


@router.patch("/students/me")
def update_me(body: ProfileUpdateIn, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    changes = body.model_dump(exclude_unset=True)
    if "department_id" in changes and changes["department_id"] is not None:
        dept = db.get(Department, parse_ref(changes["department_id"], "department_id"))
        if dept is None or dept.university_id != student.university_id or not dept.is_active:
            raise bad_request("invalid_department", "Choose a department from your university")
        changes["department_id"] = dept.id
    if changes.get("academic_year") and changes["academic_year"] > student.university.max_academic_year:
        raise bad_request("invalid_academic_year", "Academic year is out of range for your university")
    changed = {}
    for k, v in changes.items():
        if k == "full_name" and v is None:
            continue
        if getattr(student, k) != v:
            changed[k] = True
            setattr(student, k, v)
    if changed:
        audit(db, actor_role="student", actor_id=student.id, action="student.profile_updated",
              entity_type="student", entity_id=student.id, university_id=student.university_id,
              metadata={"fields": sorted(changed)})
    db.commit()
    db.refresh(student)
    return student_private(student)


@router.post("/students/me/avatar")
async def upload_avatar(file: UploadFile = File(...), student: Student = Depends(current_student),
                        db: Session = Depends(get_db)):
    obj = await storage.store_upload(file, bucket="avatars", prefix=str(student.id), allow=storage.IMAGE_MIMES,
                                     max_bytes=5 * 1024 * 1024, image_max_dim=512)
    old = student.avatar_path
    student.avatar_path = obj.path
    audit(db, actor_role="student", actor_id=student.id, action="student.avatar_updated", entity_type="student",
          entity_id=student.id)
    db.commit()
    storage.delete_object("avatars", old)
    return {"avatar_url": storage.signed_url("avatars", obj.path)}


@router.get("/students/verification-status")
def verification_status(student: Student = Depends(current_student), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(StudentVerification).where(StudentVerification.student_id == student.id)
        .order_by(StudentVerification.created_at.desc())
    ).all()
    return {
        "status": student.status,
        "status_reason": student.status_reason if student.status in ("rejected", "suspended", "blocked") else None,
        "email_verified": student.email_verified_at is not None,
        "instructions": student.university.verification_instructions,
        "steps": [
            {
                "kind": v.kind,
                "status": v.status,
                "method": v.method,
                "has_document": bool(v.evidence_path),
                "notes": v.notes if v.status == "rejected" else None,
                "created_at": v.created_at,
                "reviewed_at": v.reviewed_at,
            }
            for v in rows
        ],
    }


@router.post("/students/me/verification-document")
async def upload_verification_document(file: UploadFile = File(...), student: Student = Depends(current_student),
                                       db: Session = Depends(get_db)):
    """Upload a student ID card / enrollment proof. Visible only to administrators."""
    if student.status not in ("pending_verification", "rejected"):
        raise bad_request("not_needed", "Your account does not need verification documents")
    if student.email_verified_at is None:
        raise bad_request("email_not_verified", "Verify your email first")
    obj = await storage.store_upload(file, bucket="verification-docs", prefix=str(student.id),
                                     allow=storage.IMAGE_MIMES | {storage.PDF_MIME}, max_bytes=10 * 1024 * 1024)
    pending = db.scalar(
        select(StudentVerification).where(
            StudentVerification.student_id == student.id, StudentVerification.kind == "enrollment",
            StudentVerification.status == "pending",
        )
    )
    resubmitted = False
    if pending is None:
        # A rejected student re-applies with a new document.
        pending = StudentVerification(student_id=student.id, kind="enrollment", status="pending", method="admin_review")
        db.add(pending)
        if student.status == "rejected":
            student.status, student.status_reason = "pending_verification", None
            resubmitted = True
    pending.evidence_path = obj.path
    audit(db, actor_role="student", actor_id=student.id, action="student.verification_document_uploaded",
          entity_type="student", entity_id=student.id, university_id=student.university_id,
          metadata={"resubmitted": resubmitted})
    notify_admins(db, "student.verification_pending", "Verification document uploaded",
                  f"{student.full_name} uploaded an enrollment document for review.",
                  university_id=student.university_id, entity_type="student", entity_id=student.id)
    db.commit()
    return {"ok": True, "status": student.status}


@router.put("/students/me/roles")
def set_roles(body: RolesIn, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    wanted = set(body.roles)
    current = student.role_set
    for r in wanted - current:
        db.add(UserRole(student_id=student.id, role=r))
    for r in current - wanted:
        db.execute(delete(UserRole).where(UserRole.student_id == student.id, UserRole.role == r))
    if wanted != current:
        audit(db, actor_role="student", actor_id=student.id, action="student.roles_changed", entity_type="student",
              entity_id=student.id, metadata={"roles": sorted(wanted)})
    db.commit()
    db.refresh(student)
    return student_private(student)


@router.get("/students/{student_id}/profile")
def public_profile(student_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    other = db.get(Student, parse_id(student_id, "Student"))
    if other is None or other.university_id != viewer.university_id or other.deleted_at is not None:
        raise not_found("Student")
    profile = public_students(db, [other])[other.id]
    blocked = db.get(BlockedUser, (viewer.id, other.id)) is not None
    recent = db.scalars(
        select(Review).where(Review.reviewee_id == other.id, Review.is_hidden.is_(False))
        .order_by(Review.created_at.desc()).limit(10)
    ).all()
    return {
        **profile,
        "member_since": other.created_at,
        "blocked_by_me": blocked,
        "recent_reviews": [
            {"id": str(r.id), "rating": r.rating, "comment": r.comment, "created_at": r.created_at,
             "reviewer": r.reviewer.full_name}
            for r in recent
        ],
    }


@router.post("/students/me/push-tokens", status_code=201)
def register_push_token(body: PushTokenIn, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    existing = db.scalar(select(PushToken).where(PushToken.token == body.token))
    if existing:
        existing.student_id = student.id  # device changed hands / re-login
        existing.platform = body.platform
        existing.last_seen_at = utcnow()
    else:
        db.add(PushToken(student_id=student.id, token=body.token, platform=body.platform))
    db.commit()
    return {"ok": True}


@router.delete("/students/me/push-tokens")
def remove_push_token(body: PushTokenIn, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    db.execute(delete(PushToken).where(PushToken.token == body.token, PushToken.student_id == student.id))
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------- blocking
@router.get("/blocks")
def list_blocks(student: Student = Depends(current_student), db: Session = Depends(get_db)):
    rows = db.scalars(select(BlockedUser).where(BlockedUser.blocker_id == student.id)).all()
    others = {s.id: s for s in db.scalars(select(Student).where(Student.id.in_([r.blocked_id for r in rows])))}
    return [
        {"student_id": str(r.blocked_id), "full_name": others[r.blocked_id].full_name, "created_at": r.created_at}
        for r in rows if r.blocked_id in others
    ]


@router.post("/blocks", status_code=201)
def block(body: BlockIn, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    other_id = parse_ref(body.student_id, "student_id")
    other = db.get(Student, other_id)
    if other is None or other.university_id != student.university_id:
        raise not_found("Student")
    if other.id == student.id:
        raise bad_request("invalid_block", "You cannot block yourself")
    if db.get(BlockedUser, (student.id, other.id)):
        raise conflict("already_blocked", "You already blocked this user")
    db.add(BlockedUser(blocker_id=student.id, blocked_id=other.id, reason=body.reason))
    audit(db, actor_role="student", actor_id=student.id, action="student.blocked_user", entity_type="student",
          entity_id=other.id, university_id=student.university_id)
    db.commit()
    return {"ok": True}


@router.delete("/blocks/{student_id}")
def unblock(student_id: str, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    db.execute(delete(BlockedUser).where(BlockedUser.blocker_id == student.id,
                                         BlockedUser.blocked_id == parse_id(student_id, "Student")))
    db.commit()
    return {"ok": True}


def blocked_between(db: Session, a, b) -> bool:
    return db.scalar(
        select(BlockedUser).where(
            ((BlockedUser.blocker_id == a) & (BlockedUser.blocked_id == b))
            | ((BlockedUser.blocker_id == b) & (BlockedUser.blocked_id == a))
        )
    ) is not None
