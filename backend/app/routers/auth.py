"""Student authentication: registration, email verification, login, sessions, password reset."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core import ratelimit
from app.core.deps import Principal, client_ip, get_principal
from app.core.errors import bad_request, conflict, forbidden, unauthorized
from app.core.security import utcnow
from app.db.session import get_db
from app.models import Department, Student, StudentVerification, University, UniversityDomain, UserRole
from app.routers.common import parse_ref
from app.schemas import EmailCodeIn, EmailIn, LoginIn, RefreshIn, RegisterIn, ResetPasswordIn
from app.services import sessions
from app.services.audit import audit
from app.services.auth_provider import provider
from app.services.notify import notify_admins
from app.services.serializers import student_private

router = APIRouter(prefix="/auth", tags=["auth"])


def _limit(request: Request, bucket: str, limit: int, window: int) -> None:
    ratelimit.hit(bucket, client_ip(request) or "unknown", limit, window)


def domain_allowed(db: Session, university_id, email: str) -> bool:
    domain = email.rsplit("@", 1)[-1]
    rows = db.scalars(
        select(UniversityDomain.domain).where(
            UniversityDomain.university_id == university_id, UniversityDomain.is_active.is_(True)
        )
    ).all()
    return any(domain == d or domain.endswith("." + d) for d in rows)


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, db: Session = Depends(get_db)):
    _limit(request, "register", 5, 600)
    uni = db.get(University, parse_ref(body.university_id, "university_id"))
    if uni is None or not uni.is_active:
        raise bad_request("university_unavailable", "That university is not available on CampCart")
    if not domain_allowed(db, uni.id, body.email):
        raise bad_request(
            "email_domain_not_allowed",
            f"Use your official {uni.short_name or uni.name} email address to register",
        )
    dept = db.get(Department, parse_ref(body.department_id, "department_id"))
    if dept is None or dept.university_id != uni.id or not dept.is_active:
        raise bad_request("invalid_department", "Choose a department from your university")
    if body.academic_year > uni.max_academic_year:
        raise bad_request("invalid_academic_year", f"Academic year must be between 1 and {uni.max_academic_year}")

    clash = db.scalar(
        select(Student).where(
            or_(
                Student.email == body.email,
                (Student.university_id == uni.id) & (Student.registration_number == body.registration_number.upper()),
            )
        )
    )
    if clash is not None:
        if clash.email == body.email:
            raise conflict("email_taken", "An account with this email already exists. Sign in instead.")
        raise conflict("registration_number_taken", "This registration number is already registered")

    auth = provider()
    student_id = auth.create_identity(db, "student", body.email, body.password)
    student = Student(
        id=student_id,
        university_id=uni.id,
        department_id=dept.id,
        full_name=body.full_name,
        email=body.email,
        registration_number=body.registration_number.upper(),
        academic_year=body.academic_year,
        semester=body.semester,
        phone=body.phone,
        status="pending_verification",
    )
    db.add(student)
    roles = ["buyer", "seller"] if body.account_role == "both" else [body.account_role]
    for r in roles:
        db.add(UserRole(student_id=student_id, role=r))
    db.add(StudentVerification(student_id=student_id, kind="email", status="pending", method="otp"))
    db.flush()
    dev_code = None if auth.name == "supabase" else auth.send_verification(db, body.email)
    audit(db, actor_role="student", actor_id=student_id, action="auth.student_registered", entity_type="student",
          entity_id=student_id, university_id=uni.id, metadata={"roles": roles})
    db.commit()
    out = {
        "status": "pending_verification",
        "email": body.email,
        "message": "We sent a 6-digit code to your university email. Enter it to verify your account.",
    }
    if dev_code:
        out["dev_otp"] = dev_code
    return out


@router.post("/resend-verification")
def resend_verification(body: EmailIn, request: Request, db: Session = Depends(get_db)):
    _limit(request, "otp", 6, 600)
    student = db.scalar(select(Student).where(Student.email == body.email))
    out: dict = {"message": "If that account needs verification, a new code is on its way."}
    if student and student.email_verified_at is None:
        code = provider().send_verification(db, body.email)
        db.commit()
        if code:
            out["dev_otp"] = code
    return out


@router.post("/verify-email")
def verify_email(body: EmailCodeIn, request: Request, db: Session = Depends(get_db)):
    _limit(request, "otp-verify", 10, 600)
    student = db.scalar(select(Student).where(Student.email == body.email))
    if student is None:
        raise bad_request("invalid_code", "That code is incorrect or has expired")
    if student.email_verified_at is not None:
        raise bad_request("already_verified", "This email is already verified. Sign in instead.")
    if not provider().verify_email(db, body.email, body.code):
        db.commit()  # persist the failed-attempt counter
        raise bad_request("invalid_code", "That code is incorrect or has expired")

    now = utcnow()
    student.email_verified_at = now
    ev = db.scalar(
        select(StudentVerification).where(
            StudentVerification.student_id == student.id, StudentVerification.kind == "email",
            StudentVerification.status == "pending",
        )
    )
    if ev:
        ev.status, ev.reviewed_at = "approved", now
    audit(db, actor_role="student", actor_id=student.id, action="auth.email_verified", entity_type="student",
          entity_id=student.id, university_id=student.university_id)

    if student.university.requires_admin_verification:
        db.add(StudentVerification(student_id=student.id, kind="enrollment", status="pending", method="admin_review"))
        notify_admins(db, "student.verification_pending", "New student verification",
                      f"{student.full_name} ({student.registration_number}) is waiting for enrollment verification.",
                      university_id=student.university_id, entity_type="student", entity_id=student.id)
    else:
        student.status, student.verified_at = "verified", now
        db.add(StudentVerification(student_id=student.id, kind="enrollment", status="approved",
                                   method="auto_domain", reviewed_at=now))
        audit(db, actor_role="system", action="student.auto_verified", entity_type="student",
              entity_id=student.id, university_id=student.university_id)

    tokens = sessions.issue(db, "student", student.id)
    student.last_login_at = now
    db.commit()
    db.refresh(student)
    return {**tokens, "student": student_private(student)}


@router.post("/login")
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    _limit(request, "login", 10, 60)
    sessions.check_lockout(db, "student", body.email)
    student_id = provider().authenticate(db, "student", body.email, body.password)
    student = db.get(Student, student_id) if student_id else None
    if student is None or student.deleted_at is not None:
        known = db.scalar(select(Student.id).where(Student.email == body.email))
        sessions.record_failed_login(db, "student", body.email, known)
        db.commit()
        raise unauthorized("Incorrect email or password", "invalid_credentials")
    if student.email_verified_at is None:
        raise forbidden("Verify your university email first", "email_not_verified")
    if student.status == "blocked":
        audit(db, actor_role="student", actor_id=student.id, action="auth.blocked_login_attempt",
              entity_type="student", entity_id=student.id, severity="warning")
        db.commit()
        raise forbidden("This account has been blocked. Contact your university's CampCart administrator.",
                        "account_blocked")
    tokens = sessions.issue(db, "student", student.id)
    student.last_login_at = utcnow()
    audit(db, actor_role="student", actor_id=student.id, action="auth.student_login", entity_type="student",
          entity_id=student.id, university_id=student.university_id)
    db.commit()
    db.refresh(student)
    return {**tokens, "student": student_private(student)}


@router.post("/refresh")
def refresh(body: RefreshIn, request: Request, db: Session = Depends(get_db)):
    _limit(request, "refresh", 30, 60)
    tokens, student_id = sessions.rotate(db, body.refresh_token, "student")
    student = db.get(Student, student_id)
    if student is None or student.status == "blocked" or student.deleted_at is not None:
        db.rollback()
        raise unauthorized("Session expired. Please sign in again.", "session_expired")
    db.commit()
    return tokens


@router.post("/logout")
def logout(principal: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    sessions.revoke(db, principal.session_id, "logout")
    db.commit()
    return {"ok": True}


@router.post("/logout-all")
def logout_all(principal: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    sessions.revoke_all(db, principal.type, principal.id, "logout_all")
    audit(db, actor_role=principal.type, actor_id=principal.id, action="auth.logout_all",
          entity_type=principal.type, entity_id=principal.id)
    db.commit()
    return {"ok": True}


@router.post("/forgot-password")
def forgot_password(body: EmailIn, request: Request, db: Session = Depends(get_db)):
    _limit(request, "otp", 6, 600)
    student = db.scalar(select(Student).where(Student.email == body.email))
    out: dict = {"message": "If an account exists for that email, a reset code is on its way."}
    if student and student.deleted_at is None:
        code = provider().start_password_reset(db, body.email)
        db.commit()
        if code:
            out["dev_otp"] = code
    return out


@router.post("/reset-password")
def reset_password(body: ResetPasswordIn, request: Request, db: Session = Depends(get_db)):
    _limit(request, "otp-verify", 10, 600)
    student = db.scalar(select(Student).where(Student.email == body.email))
    if student is None or not provider().complete_password_reset(db, "student", body.email, body.code, body.new_password):
        db.commit()
        raise bad_request("invalid_code", "That code is incorrect or has expired")
    sessions.revoke_all(db, "student", student.id, "password_reset")
    audit(db, actor_role="student", actor_id=student.id, action="auth.password_reset", entity_type="student",
          entity_id=student.id, severity="notice")
    db.commit()
    return {"message": "Password updated. Sign in with your new password."}


@router.get("/config")
def auth_config(db: Session = Depends(get_db)):
    """Public, non-sensitive client configuration (auth mode and marketplace rules the apps display)."""
    from app.services.system_settings import get_setting

    s = get_settings()
    return {
        "provider": s.auth_provider,
        "otp_length": 6,
        "otp_ttl_minutes": s.otp_ttl_minutes,
        "payment_methods": list(get_setting(db, "payments.methods")),
        "offer_expiry_hours": int(get_setting(db, "offers.expiry_hours")),
        "listing_min_images": int(get_setting(db, "listings.min_images")),
        "listing_max_images": int(get_setting(db, "listings.max_images")),
        "listing_max_videos": int(get_setting(db, "listings.max_videos")),
        "max_image_mb": int(get_setting(db, "media.max_image_mb")),
        "max_video_mb": int(get_setting(db, "media.max_video_mb")),
    }
