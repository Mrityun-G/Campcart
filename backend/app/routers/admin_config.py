"""Admin: universities & domains, departments, categories, system settings, admins, notifications."""
from __future__ import annotations

import re
from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import Field, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, selectinload

from app.core.deps import ALL_ADMIN_PERMISSIONS, ROLE_DEFAULT_PERMISSIONS, current_admin, require_perm
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.security import utcnow
from app.db.session import get_db
from app.models import (
    AdminPermission,
    AdminUser,
    Category,
    Department,
    Notification,
    Student,
    SystemSetting,
    University,
    UniversityDomain,
)
from app.routers.admin_auth import admin_out
from app.routers.common import Page, page_body, paginate, parse_id, parse_ref
from app.schemas import CleanStr, LowerEmail, OptCleanStr, Password, StrictModel
from app.services import sessions
from app.services import system_settings as settings_svc
from app.services.audit import audit
from app.services.auth_provider import provider

router = APIRouter(prefix="/admin", tags=["admin"])

DOMAIN_RE = re.compile(r"^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$")
PUBLIC_EMAIL_DOMAINS = {"gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "proton.me",
                        "protonmail.com", "rediffmail.com", "aol.com", "live.com", "yandex.com", "zoho.com"}


# ----------------------------------------------------------------------------- universities
class UniversityIn(StrictModel):
    name: CleanStr = Field(min_length=2, max_length=160)
    short_name: OptCleanStr = Field(default=None, max_length=40)
    slug: str = Field(pattern=r"^[a-z0-9-]{2,64}$")
    max_academic_year: int = Field(default=4, ge=1, le=8)
    requires_admin_verification: bool = True
    requires_registration_number: bool = True
    verification_instructions: OptCleanStr = Field(default=None, max_length=1000)
    is_active: bool = True
    domains: list[str] = Field(default_factory=list, max_length=10)
    departments: list[str] = Field(default_factory=list, max_length=100)


class UniversityPatch(StrictModel):
    name: CleanStr | None = Field(default=None, min_length=2, max_length=160)
    short_name: OptCleanStr = Field(default=None, max_length=40)
    max_academic_year: int | None = Field(default=None, ge=1, le=8)
    requires_admin_verification: bool | None = None
    requires_registration_number: bool | None = None
    verification_instructions: OptCleanStr = Field(default=None, max_length=1000)
    is_active: bool | None = None


class DomainIn(StrictModel):
    domain: str = Field(min_length=4, max_length=120)

    @field_validator("domain")
    @classmethod
    def _domain(cls, v: str) -> str:
        v = v.strip().lower().lstrip("@")
        if not DOMAIN_RE.match(v):
            raise ValueError("is not a valid domain")
        if v in PUBLIC_EMAIL_DOMAINS:
            raise ValueError("public email providers cannot be university domains")
        return v


class DepartmentIn(StrictModel):
    name: CleanStr = Field(min_length=2, max_length=120)
    code: OptCleanStr = Field(default=None, max_length=20)
    is_active: bool = True


def _uni_out(db: Session, u: University) -> dict:
    counts = dict(db.execute(select(Student.status, func.count()).where(Student.university_id == u.id)
                             .group_by(Student.status)).all())
    return {
        "id": str(u.id), "name": u.name, "short_name": u.short_name, "slug": u.slug,
        "max_academic_year": u.max_academic_year, "requires_admin_verification": u.requires_admin_verification,
        "requires_registration_number": u.requires_registration_number,
        "verification_instructions": u.verification_instructions, "is_active": u.is_active,
        "domains": [{"id": str(d.id), "domain": d.domain, "is_active": d.is_active} for d in u.domains],
        "departments": [{"id": str(d.id), "name": d.name, "code": d.code, "is_active": d.is_active}
                        for d in u.departments],
        "student_counts": counts, "created_at": u.created_at,
    }


def _scope_uni(admin: AdminUser, uni_id) -> None:
    if admin.university_id and admin.university_id != uni_id:
        raise not_found("University")


@router.get("/universities")
def list_universities(admin: AdminUser = Depends(require_perm("students.read")), db: Session = Depends(get_db)):
    stmt = select(University).options(selectinload(University.domains), selectinload(University.departments)) \
        .order_by(University.name)
    if admin.university_id:
        stmt = stmt.where(University.id == admin.university_id)
    return [_uni_out(db, u) for u in db.scalars(stmt).all()]


@router.post("/universities", status_code=201)
def create_university(body: UniversityIn, admin: AdminUser = Depends(require_perm("universities.manage")),
                      db: Session = Depends(get_db)):
    if admin.university_id:
        raise forbidden("University-scoped administrators cannot create universities", "scope")
    if db.scalar(select(University.id).where(University.slug == body.slug)):
        raise conflict("slug_taken", "A university with that slug already exists")
    u = University(**body.model_dump(exclude={"domains", "departments"}))
    db.add(u)
    db.flush()
    for d in body.domains:
        dom = DomainIn(domain=d).domain
        if db.scalar(select(UniversityDomain.id).where(UniversityDomain.domain == dom)):
            raise conflict("domain_taken", f"{dom} already belongs to a university")
        db.add(UniversityDomain(university_id=u.id, domain=dom))
    for name in dict.fromkeys(body.departments):
        db.add(Department(university_id=u.id, name=name.strip()))
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.university_created", entity_type="university",
          entity_id=u.id, university_id=u.id, severity="notice")
    db.commit()
    db.refresh(u)
    return _uni_out(db, u)


@router.patch("/universities/{uni_id}")
def update_university(uni_id: str, body: UniversityPatch, admin: AdminUser = Depends(require_perm("universities.manage")),
                      db: Session = Depends(get_db)):
    u = db.get(University, parse_id(uni_id, "University"))
    if u is None:
        raise not_found("University")
    _scope_uni(admin, u.id)
    changes = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k in
               ("short_name", "verification_instructions")}
    for k, v in changes.items():
        setattr(u, k, v)
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.university_updated", entity_type="university",
          entity_id=u.id, university_id=u.id, severity="notice", metadata={"fields": sorted(changes)})
    db.commit()
    db.refresh(u)
    return _uni_out(db, u)


@router.post("/universities/{uni_id}/domains", status_code=201)
def add_domain(uni_id: str, body: DomainIn, admin: AdminUser = Depends(require_perm("universities.manage")),
               db: Session = Depends(get_db)):
    u = db.get(University, parse_id(uni_id, "University"))
    if u is None:
        raise not_found("University")
    _scope_uni(admin, u.id)
    existing = db.scalar(select(UniversityDomain).where(UniversityDomain.domain == body.domain))
    if existing and existing.university_id != u.id:
        raise conflict("domain_taken", "That domain belongs to another university")
    if existing:
        existing.is_active = True
    else:
        db.add(UniversityDomain(university_id=u.id, domain=body.domain))
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.domain_added", entity_type="university",
          entity_id=u.id, university_id=u.id, severity="notice", metadata={"domain": body.domain})
    db.commit()
    db.refresh(u)
    return _uni_out(db, u)


@router.delete("/universities/{uni_id}/domains/{domain_id}")
def deactivate_domain(uni_id: str, domain_id: str, admin: AdminUser = Depends(require_perm("universities.manage")),
                      db: Session = Depends(get_db)):
    d = db.get(UniversityDomain, parse_id(domain_id, "Domain"))
    if d is None or str(d.university_id) != uni_id:
        raise not_found("Domain")
    _scope_uni(admin, d.university_id)
    d.is_active = False
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.domain_deactivated", entity_type="university",
          entity_id=d.university_id, university_id=d.university_id, severity="warning", metadata={"domain": d.domain})
    db.commit()
    return {"ok": True}


@router.post("/universities/{uni_id}/departments", status_code=201)
def add_department(uni_id: str, body: DepartmentIn, admin: AdminUser = Depends(require_perm("universities.manage")),
                   db: Session = Depends(get_db)):
    u = db.get(University, parse_id(uni_id, "University"))
    if u is None:
        raise not_found("University")
    _scope_uni(admin, u.id)
    if db.scalar(select(Department.id).where(Department.university_id == u.id, Department.name == body.name)):
        raise conflict("department_exists", "That department already exists")
    d = Department(university_id=u.id, **body.model_dump())
    db.add(d)
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.department_added", entity_type="university",
          entity_id=u.id, university_id=u.id, metadata={"department": body.name})
    db.commit()
    return {"id": str(d.id), "name": d.name, "code": d.code, "is_active": d.is_active}


@router.patch("/departments/{dept_id}")
def update_department(dept_id: str, body: DepartmentIn, admin: AdminUser = Depends(require_perm("universities.manage")),
                      db: Session = Depends(get_db)):
    d = db.get(Department, parse_id(dept_id, "Department"))
    if d is None:
        raise not_found("Department")
    _scope_uni(admin, d.university_id)
    d.name, d.code, d.is_active = body.name, body.code, body.is_active
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.department_updated", entity_type="department",
          entity_id=d.id, university_id=d.university_id)
    db.commit()
    return {"id": str(d.id), "name": d.name, "code": d.code, "is_active": d.is_active}


# ----------------------------------------------------------------------------- categories
class CategoryIn(StrictModel):
    slug: str = Field(pattern=r"^[a-z0-9-]{2,48}$")
    name: CleanStr = Field(min_length=2, max_length=60)
    icon: OptCleanStr = Field(default=None, max_length=40)
    sort_order: int = Field(default=0, ge=0, le=10_000)
    is_active: bool = True


@router.get("/categories")
def admin_categories(admin: AdminUser = Depends(current_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(Category).order_by(Category.sort_order)).all()
    return [{"id": str(c.id), "slug": c.slug, "name": c.name, "icon": c.icon, "sort_order": c.sort_order,
             "is_active": c.is_active} for c in rows]


@router.post("/categories", status_code=201)
def create_category(body: CategoryIn, admin: AdminUser = Depends(require_perm("settings.manage")),
                    db: Session = Depends(get_db)):
    if db.scalar(select(Category.id).where(Category.slug == body.slug)):
        raise conflict("slug_taken", "That category already exists")
    c = Category(**body.model_dump())
    db.add(c)
    db.flush()  # assigns the primary key before it is audited / returned
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.category_created", entity_type="category",
          entity_id=c.id, metadata={"slug": body.slug})
    db.commit()
    return {"id": str(c.id), **body.model_dump()}


@router.patch("/categories/{category_id}")
def update_category(category_id: str, body: CategoryIn, admin: AdminUser = Depends(require_perm("settings.manage")),
                    db: Session = Depends(get_db)):
    c = db.get(Category, parse_id(category_id, "Category"))
    if c is None:
        raise not_found("Category")
    for k, v in body.model_dump().items():
        setattr(c, k, v)
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.category_updated", entity_type="category",
          entity_id=c.id)
    db.commit()
    return {"id": str(c.id), **body.model_dump()}


# ----------------------------------------------------------------------------- settings
SETTING_RULES: dict[str, tuple[type, Any, Any]] = {
    "offers.expiry_hours": (int, 1, 336),
    "listings.expiry_days": (int, 7, 365),
    "listings.min_images": (int, 1, 10),
    "listings.max_images": (int, 1, 20),
    "listings.max_videos": (int, 0, 5),
    "media.max_image_mb": (int, 1, 20),
    "media.max_video_mb": (int, 5, 200),
    "messages.per_minute": (int, 1, 120),
    "messages.per_day": (int, 10, 5000),
    "offers.per_hour": (int, 1, 200),
    "audit.retention_days": (int, 365, 3650),
}
PAYMENT_METHODS = {"cash", "upi", "other_offline"}


class SettingsPatch(StrictModel):
    values: dict[str, Any] = Field(min_length=1, max_length=20)
    reason: CleanStr = Field(min_length=5, max_length=300)


@router.get("/settings")
def get_settings_(admin: AdminUser = Depends(require_perm("settings.manage")), db: Session = Depends(get_db)):
    rows = {s.key: s for s in db.scalars(select(SystemSetting)).all()}
    return [{"key": k, "value": settings_svc.all_settings(db).get(k),
             "description": rows[k].description if k in rows else None,
             "updated_at": rows[k].updated_at if k in rows else None}
            for k in sorted(settings_svc.DEFAULTS)]


@router.patch("/settings")
def patch_settings(body: SettingsPatch, admin: AdminUser = Depends(require_perm("settings.manage")),
                   db: Session = Depends(get_db)):
    for key, value in body.values.items():
        if key == "payments.methods":
            if not isinstance(value, list) or not value or not set(value) <= PAYMENT_METHODS:
                raise bad_request("invalid_setting", f"payments.methods must be a non-empty subset of {sorted(PAYMENT_METHODS)}")
        elif key in SETTING_RULES:
            typ, lo, hi = SETTING_RULES[key]
            if not isinstance(value, typ) or isinstance(value, bool) or not (lo <= value <= hi):
                raise bad_request("invalid_setting", f"{key} must be an integer between {lo} and {hi}")
        else:
            raise bad_request("unknown_setting", f"Unknown setting {key}")
    for key, value in body.values.items():
        row = db.get(SystemSetting, key)
        old = row.value if row else None
        if row:
            row.value, row.updated_by = value, admin.id
        else:
            db.add(SystemSetting(key=key, value=value, updated_by=admin.id))
        audit(db, actor_role="admin", actor_id=admin.id, action="admin.setting_changed", entity_type="setting",
              entity_id=key, severity="notice", reason=body.reason, metadata={"old": old, "new": value})
    db.commit()
    settings_svc.invalidate()
    return get_settings_(admin, db)


# ----------------------------------------------------------------------------- administrators
class AdminCreateIn(StrictModel):
    email: LowerEmail
    full_name: CleanStr = Field(min_length=2, max_length=120)
    role: Literal["super_admin", "moderator", "support"] = "moderator"
    university_id: str | None = None
    password: Password
    permissions: list[str] | None = None


class AdminPatch(StrictModel):
    is_active: bool | None = None
    role: Literal["super_admin", "moderator", "support"] | None = None
    permissions: list[str] | None = None
    reason: CleanStr = Field(min_length=5, max_length=300)


def _set_permissions(db: Session, target: AdminUser, perms: list[str], granted_by) -> None:
    bad = set(perms) - set(ALL_ADMIN_PERMISSIONS)
    if bad:
        raise bad_request("invalid_permission", f"Unknown permissions: {', '.join(sorted(bad))}")
    target.permissions.clear()
    db.flush()
    for p in dict.fromkeys(perms):
        target.permissions.append(AdminPermission(admin_id=target.id, permission=p, granted_by=granted_by))


@router.get("/admins")
def list_admins(admin: AdminUser = Depends(require_perm("admins.manage")), db: Session = Depends(get_db)):
    return [admin_out(a) | {"is_active": a.is_active, "created_at": a.created_at}
            for a in db.scalars(select(AdminUser).order_by(AdminUser.created_at)).unique().all()]


@router.post("/admins", status_code=201)
def create_admin(body: AdminCreateIn, admin: AdminUser = Depends(require_perm("admins.manage")),
                 db: Session = Depends(get_db)):
    if body.role == "super_admin" and admin.role != "super_admin":
        raise forbidden("Only a super admin can create another super admin", "permission_denied")
    if db.scalar(select(AdminUser.id).where(AdminUser.email == body.email)):
        raise conflict("email_taken", "An administrator with that email exists")
    if db.scalar(select(Student.id).where(Student.email == body.email)):
        raise conflict("email_is_student", "Student accounts cannot be administrators. Use a staff email.")
    uni_id = parse_ref(body.university_id, "university_id") if body.university_id else None
    new_id = provider().create_identity(db, "admin", body.email, body.password)
    target = AdminUser(id=new_id, email=body.email, full_name=body.full_name, role=body.role,
                       university_id=uni_id, created_by=admin.id)
    db.add(target)
    db.flush()
    _set_permissions(db, target, body.permissions if body.permissions is not None
                     else list(ROLE_DEFAULT_PERMISSIONS[body.role]), admin.id)
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.admin_created", entity_type="admin",
          entity_id=target.id, severity="warning", metadata={"role": body.role, "email": body.email})
    db.commit()
    db.refresh(target)
    return admin_out(target)


@router.patch("/admins/{admin_id}")
def update_admin(admin_id: str, body: AdminPatch, admin: AdminUser = Depends(require_perm("admins.manage")),
                 db: Session = Depends(get_db)):
    target = db.get(AdminUser, parse_id(admin_id, "Administrator"))
    if target is None:
        raise not_found("Administrator")
    if target.id == admin.id and body.is_active is False:
        raise bad_request("self_deactivate", "You cannot deactivate yourself")
    if (target.role == "super_admin" or body.role == "super_admin") and admin.role != "super_admin":
        raise forbidden("Only a super admin can change super admins", "permission_denied")
    if body.role:
        target.role = body.role
    if body.permissions is not None:
        _set_permissions(db, target, body.permissions, admin.id)
    if body.is_active is not None:
        target.is_active = body.is_active
        if not body.is_active:
            sessions.revoke_all(db, "admin", target.id, "deactivated")
    audit(db, actor_role="admin", actor_id=admin.id, action="admin.admin_updated", entity_type="admin",
          entity_id=target.id, severity="warning", reason=body.reason,
          metadata=body.model_dump(exclude={"reason"}, exclude_none=True))
    db.commit()
    db.refresh(target)
    return admin_out(target) | {"is_active": target.is_active}


# ----------------------------------------------------------------------------- notifications
@router.get("/notifications")
def admin_notifications(page: Page = Depends(), admin: AdminUser = Depends(current_admin), db: Session = Depends(get_db)):
    stmt = select(Notification).where(Notification.admin_audience.is_(True))
    if admin.university_id:
        stmt = stmt.where((Notification.university_id == admin.university_id) | Notification.university_id.is_(None))
    rows, total = paginate(db, stmt.order_by(Notification.created_at.desc()), page, unique=False)
    unread = db.scalar(select(func.count()).select_from(stmt.where(Notification.read_at.is_(None)).subquery()))
    return {**page_body([{"id": str(n.id), "type": n.type, "title": n.title, "body": n.body,
                          "entity_type": n.entity_type, "entity_id": str(n.entity_id) if n.entity_id else None,
                          "read": n.read_at is not None, "created_at": n.created_at} for n in rows], total, page),
            "unread": unread}


@router.post("/notifications/read-all")
def admin_notifications_read(admin: AdminUser = Depends(current_admin), db: Session = Depends(get_db)):
    stmt = update(Notification).where(Notification.admin_audience.is_(True), Notification.read_at.is_(None))
    if admin.university_id:
        stmt = stmt.where((Notification.university_id == admin.university_id) | Notification.university_id.is_(None))
    db.execute(stmt.values(read_at=utcnow()))
    db.commit()
    return {"ok": True}
