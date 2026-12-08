"""Seed configuration data, and (development only) a small demo marketplace.

    # Add / update a real university (safe in any environment, idempotent by slug)
    python scripts/seed.py university --name "ABC University" --short ABC --slug abc-university \
        --domain abc.edu --departments "Computer Science,Information Technology,Mechanical Engineering"

    # DEVELOPMENT ONLY: demo students, listings, offers and a pending review queue,
    # created through the real API (validation, triggers and moderation all apply).
    ADMIN_PASSWORD=... python scripts/seed.py demo --admin-email you@your-org.example

The demo command refuses to run when APP_ENV=production or when SMTP is configured
(so no email is ever sent to the made-up demo addresses).
"""
from __future__ import annotations

import argparse
import io
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

DEMO_DOMAIN = "demo.campcart.in"
DEMO_PASSWORD = "Campus2026!"


def seed_university(name: str, short: str | None, slug: str, domains: list[str], departments: list[str],
                    admin_verification: bool = True) -> str:
    from sqlalchemy import select

    from app.db.session import SessionLocal
    from app.models import Department, University, UniversityDomain
    from app.services.audit import audit

    with SessionLocal() as db:
        uni = db.scalar(select(University).where(University.slug == slug))
        if uni is None:
            uni = University(name=name, short_name=short, slug=slug, requires_admin_verification=admin_verification)
            db.add(uni)
            db.flush()
            audit(db, actor_role="system", action="seed.university_created", entity_type="university",
                  entity_id=uni.id, university_id=uni.id, severity="notice")
            print(f"created university {name}")
        for d in domains:
            d = d.strip().lower()
            existing = db.scalar(select(UniversityDomain).where(UniversityDomain.domain == d))
            if existing and existing.university_id != uni.id:
                raise SystemExit(f"{d} already belongs to another university")
            if not existing:
                db.add(UniversityDomain(university_id=uni.id, domain=d))
        have = set(db.scalars(select(Department.name).where(Department.university_id == uni.id)))
        for dep in departments:
            dep = dep.strip()
            if dep and dep not in have:
                db.add(Department(university_id=uni.id, name=dep))
        db.commit()
        return str(uni.id)


def _photo(label: str, color: tuple[int, int, int]) -> bytes:
    """A plain generated placeholder photo (clearly not a real product photo)."""
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (1200, 900), color)
    d = ImageDraw.Draw(img)
    d.rectangle((80, 80, 1120, 820), outline=(242, 240, 235), width=10)
    d.text((120, 120), f"DEMO PHOTO\n{label}", fill=(242, 240, 235))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    return buf.getvalue()


DEMO_LISTINGS = [
    # title, category, brand, price, original, condition, negotiable, seller
    ("Noise ColorFit Pro 4 Smart Watch", "smart-watches", "Noise", 1800, 3999, "like_new", True, "hari"),
    ("Casio fx-991EX Scientific Calculator", "calculators", "Casio", 900, 1500, "good", True, "hari"),
    ("Engineering Mathematics by B.S. Grewal", "books", "Khanna", 350, 900, "good", False, "meera"),
    ("Hero Sprint 26T Bicycle", "bicycles", "Hero", 4200, 9500, "fair", True, "meera"),
    ("Dell Inspiron 15 (i5, 8 GB, 512 GB SSD)", "laptops", "Dell", 28000, 55000, "good", True, "hari"),
    ("Study Table Lamp with USB Port", "hostel-essentials", "Wipro", 450, 1100, "like_new", True, "meera"),
]


def seed_demo(admin_email: str, admin_password: str) -> None:
    os.environ["DEV_EXPOSE_OTP"] = "true"
    os.environ["RATE_LIMIT_ENABLED"] = "false"
    os.environ["BACKGROUND_JOBS_ENABLED"] = "false"
    from app.config import get_settings

    get_settings.cache_clear()
    settings = get_settings()
    if settings.is_production:
        raise SystemExit("Refusing to create demo data in production.")
    if settings.smtp_host:
        raise SystemExit("Refusing to seed demo accounts while SMTP is configured (demo emails are not real).")

    from fastapi.testclient import TestClient

    from app.main import app
    from scripts.create_admin import create_admin

    uni_id = seed_university("CampCart Demo University", "DEMO", "campcart-demo-university", [DEMO_DOMAIN],
                             ["Computer Science", "Information Technology", "Mechanical Engineering"])
    create_admin(admin_email, "Demo Super Admin", "super_admin", admin_password)

    with TestClient(app) as c:
        def ok(r, *codes):
            if r.status_code not in (codes or (200, 201)):
                raise SystemExit(f"{r.request.method} {r.request.url.path} -> {r.status_code}: {r.text}")
            return r.json()

        admin = ok(c.post("/admin/auth/login", json={"email": admin_email, "password": admin_password}))
        ah = {"Authorization": f"Bearer {admin['access_token']}"}
        uni = next(u for u in ok(c.get("/universities")) if u["id"] == uni_id)
        depts = {d["name"]: d["id"] for d in uni["departments"]}
        cats = {x["slug"]: x["id"] for x in ok(c.get("/categories"))}

        people = {}
        for key, name, role, year, verify in [("abi", "Abi Kumar", "buyer", 2, True),
                                              ("hari", "Hari Prasad", "seller", 3, True),
                                              ("meera", "Meera Nair", "both", 4, True),
                                              ("ravi", "Ravi Shankar", "buyer", 1, False)]:
            email = f"{key}@{DEMO_DOMAIN}"
            r = c.post("/auth/register", json={
                "full_name": name, "email": email, "password": DEMO_PASSWORD, "confirm_password": DEMO_PASSWORD,
                "university_id": uni_id, "registration_number": f"DEMO{len(people) + 1:03d}",
                "department_id": depts.get("Information Technology") or next(iter(depts.values())),
                "academic_year": year, "account_role": role})
            if r.status_code == 409:
                print(f"{email} already exists — skipping demo seeding (it has run before).")
                return
            reg = ok(r)
            v = ok(c.post("/auth/verify-email", json={"email": email, "code": reg["dev_otp"]}))
            if verify:
                ok(c.post(f"/admin/students/{v['student']['id']}/verify", headers=ah, json={"note": "Demo seed"}))
            people[key] = {"id": v["student"]["id"], "h": {"Authorization": f"Bearer {v['access_token']}"}}

        palette = [(29, 63, 216), (14, 15, 18), (31, 122, 77), (183, 121, 31), (194, 54, 43), (90, 90, 110)]
        product_ids = []
        for i, (title, cat, brand, price, original, cond, nego, seller) in enumerate(DEMO_LISTINGS):
            h = people[seller]["h"]
            p = ok(c.post("/products", headers=h, json={
                "title": title, "category_id": cats[cat], "brand": brand,
                "description": f"Demo listing: {title}. Used carefully on campus and in working condition.",
                "original_price": original, "selling_price": price, "is_negotiable": nego, "condition": cond,
                "purchase_date": "2025-01-15", "usage_duration": "About a year", "reason_for_selling": "Upgrading",
                "known_defects": "Minor signs of use", "included_accessories": "As shown in photos",
                "exchange_location": "Central Library entrance", "contact_method": "in_app",
                "ownership_confirmed": True, "defects_disclosed": True}))
            for j, angle in enumerate(("front", "back")):
                ok(c.post(f"/products/{p['id']}/media", headers=h, data={"angle": angle},
                          files={"file": (f"{angle}.jpg", _photo(f"{title}\n({angle})", palette[(i + j) % 6]),
                                          "image/jpeg")}))
            ok(c.post(f"/products/{p['id']}/submit", headers=h))
            if i < len(DEMO_LISTINGS) - 1:  # leave the last one in the admin review queue
                ok(c.post(f"/admin/products/{p['id']}/approve", headers=ah, json={}))
            product_ids.append(p["id"])

        # Abi's negotiation on the smart watch (the scenario from the spec), left open for the seller.
        ok(c.post("/preferences", headers=people["abi"]["h"],
                  json={"category_id": cats["smart-watches"], "max_budget": 1500}))
        ok(c.post("/offers", headers=people["abi"]["h"],
                  json={"product_id": product_ids[0], "amount": 1500, "message": "Can you do 1500?"}))
        ok(c.put(f"/wishlist/{product_ids[3]}", headers=people["abi"]["h"]))

    print("\nDemo data ready (development only):")
    print(f"  students (password {DEMO_PASSWORD}): abi@, hari@, meera@ (verified), ravi@ (pending) {DEMO_DOMAIN}")
    print(f"  admin: {admin_email}")
    print("  1 listing and 1 student are waiting in the admin review queues.")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    u = sub.add_parser("university", help="create or update a university")
    u.add_argument("--name", required=True)
    u.add_argument("--short")
    u.add_argument("--slug", required=True)
    u.add_argument("--domain", action="append", required=True, help="repeatable, e.g. --domain abc.edu")
    u.add_argument("--departments", default="", help="comma separated")
    u.add_argument("--no-admin-verification", action="store_true",
                   help="verify students on email OTP alone (no manual enrollment check)")
    d = sub.add_parser("demo", help="DEVELOPMENT ONLY demo marketplace")
    d.add_argument("--admin-email", required=True)
    args = ap.parse_args()

    if args.cmd == "university":
        seed_university(args.name, args.short, args.slug, args.domain,
                        [x for x in args.departments.split(",") if x.strip()], not args.no_admin_verification)
        return 0
    password = os.environ.get("ADMIN_PASSWORD")
    if not password:
        raise SystemExit("Set ADMIN_PASSWORD for the demo administrator.")
    seed_demo(args.admin_email, password)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
