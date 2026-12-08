"""Create (or re-key) an administrator. Admin accounts are never self-registered.

    python scripts/create_admin.py --email ops@campcart.app --name "Ops Lead" --role super_admin
    (password is read from ADMIN_PASSWORD or prompted)
"""
from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402

from app.core.deps import ROLE_DEFAULT_PERMISSIONS  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.models import AdminPermission, AdminUser, Student  # noqa: E402
from app.schemas import validate_password  # noqa: E402
from app.services.audit import audit  # noqa: E402
from app.services.auth_provider import provider  # noqa: E402


def create_admin(email: str, name: str, role: str, password: str, university_id=None) -> AdminUser:
    email = email.strip().lower()
    validate_password(password)
    with SessionLocal() as db:
        if db.scalar(select(Student.id).where(Student.email == email)):
            raise SystemExit("That email belongs to a student account; use a staff email.")
        existing = db.scalar(select(AdminUser).where(AdminUser.email == email))
        if existing:
            provider().set_password(db, "admin", existing.id, email, password)
            audit(db, actor_role="system", action="admin.password_reset_cli", entity_type="admin",
                  entity_id=existing.id, severity="warning")
            db.commit()
            print(f"updated password for {email}")
            return existing
        admin_id = provider().create_identity(db, "admin", email, password)
        admin = AdminUser(id=admin_id, email=email, full_name=name, role=role, university_id=university_id)
        db.add(admin)
        db.flush()
        for p in ROLE_DEFAULT_PERMISSIONS[role]:
            db.add(AdminPermission(admin_id=admin.id, permission=p))
        audit(db, actor_role="system", action="admin.created_cli", entity_type="admin", entity_id=admin.id,
              severity="warning", metadata={"role": role})
        db.commit()
        print(f"created {role} {email}")
        return admin


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--email", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--role", choices=["super_admin", "moderator", "support"], default="super_admin")
    args = ap.parse_args()
    password = os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Admin password: ")
    create_admin(args.email, args.name, args.role, password)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
