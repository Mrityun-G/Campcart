"""Test harness: a real PostgreSQL 16 (embedded via pgserver), the real migrations
(including RLS and integrity triggers), and the real FastAPI app."""
from __future__ import annotations

import io
import os
import shutil
import tempfile
import uuid

import pytest

_TMP = tempfile.mkdtemp(prefix="campcart-test-")
os.environ.update(
    {
        "APP_ENV": "test",
        "JWT_SECRET": "test-secret-" + "x" * 40,
        "DEV_EXPOSE_OTP": "true",
        "PUSH_ENABLED": "false",
        "RATE_LIMIT_ENABLED": "false",
        "BACKGROUND_JOBS_ENABLED": "false",
        "STORAGE_PROVIDER": "local",
        "AUTH_PROVIDER": "local",
        "LOCAL_STORAGE_DIR": os.path.join(_TMP, "storage"),
        "SMTP_HOST": "",
    }
)


def _start_postgres() -> str:
    import logging

    logging.getLogger("pgserver").setLevel(logging.CRITICAL)
    logging.getLogger("pgserver").propagate = False
    import pgserver
    import psycopg

    data_dir = os.path.join(tempfile.gettempdir(), "campcart-pgtest")
    srv = pgserver.get_server(data_dir, cleanup_mode="stop")
    base = srv.get_uri()
    name = "cc_test_" + uuid.uuid4().hex[:8]
    with psycopg.connect(base, autocommit=True) as conn:
        conn.execute(f'create database "{name}"')
    return base.rsplit("/", 1)[0] + f"/{name}"


DB_URL = os.environ.get("TEST_DATABASE_URL") or _start_postgres()
os.environ["DATABASE_URL"] = DB_URL

from app.config import get_settings  # noqa: E402

get_settings.cache_clear()

from app.db.migrate import apply_migrations  # noqa: E402

apply_migrations(DB_URL, "local", verbose=False)

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app.db.session import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Department, University, UniversityDomain  # noqa: E402
from app.services import delivery  # noqa: E402
from scripts.create_admin import create_admin  # noqa: E402

ADMIN_PASSWORD = "AdminPass123"
STUDENT_PASSWORD = "Campus2026!"


def _seed() -> dict:
    with SessionLocal() as db:
        out = {}
        for slug, name, short, domain in [("abc-university", "ABC University", "ABC", "abc.edu"),
                                          ("xyz-institute", "XYZ Institute of Technology", "XYZ", "xyz.edu")]:
            u = University(name=name, short_name=short, slug=slug, requires_admin_verification=True)
            db.add(u)
            db.flush()
            db.add(UniversityDomain(university_id=u.id, domain=domain))
            depts = {}
            for d in ("Information Technology", "Computer Science", "Mechanical Engineering"):
                dep = Department(university_id=u.id, name=d)
                db.add(dep)
                db.flush()
                depts[d] = str(dep.id)
            out[short] = {"id": str(u.id), "domain": domain, "departments": depts}
        db.commit()
    create_admin("super@ops.campcart.in", "Super Admin", "super_admin", ADMIN_PASSWORD)
    create_admin("moderator@ops.campcart.in", "Mod Erator", "moderator", ADMIN_PASSWORD)
    create_admin("support@ops.campcart.in", "Sup Port", "support", ADMIN_PASSWORD)
    return out


UNIS = _seed()


@pytest.fixture(scope="session")
def unis() -> dict:
    return UNIS


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c
    shutil.rmtree(_TMP, ignore_errors=True)


@pytest.fixture(autouse=True)
def _clear_outbox():
    delivery.sent_log.clear()
    yield


# ----------------------------------------------------------------------------- helpers
def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def unique(prefix: str) -> str:
    return f"{prefix}{uuid.uuid4().hex[:6]}"


def jpeg_bytes(color=(40, 70, 220), size=(800, 600), exif_gps: bool = False) -> bytes:
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    if exif_gps:
        exif = Image.Exif()
        exif[0x010F] = "SpyCam Inc"  # Make
        gps = exif.get_ifd(0x8825)
        gps[1], gps[2] = "N", (12.0, 58.0, 0.0)
        img.save(buf, "JPEG", exif=exif)
    else:
        img.save(buf, "JPEG")
    return buf.getvalue()


class Api:
    """Thin helper around the TestClient for readable scenario tests."""

    def __init__(self, client: TestClient, unis: dict):
        self.c = client
        self.unis = unis

    def register(self, name: str, uni: str = "ABC", role: str = "both", dept: str = "Information Technology",
                 year: int = 2, email: str | None = None, reg: str | None = None) -> dict:
        u = self.unis[uni]
        email = email or f"{unique(name.lower().split()[0])}@{u['domain']}"
        r = self.c.post("/auth/register", json={
            "full_name": name, "email": email, "password": STUDENT_PASSWORD, "confirm_password": STUDENT_PASSWORD,
            "university_id": u["id"], "registration_number": reg or unique("REG"),
            "department_id": u["departments"][dept], "academic_year": year, "semester": year * 2 - 1,
            "phone": "+919876543210", "account_role": role,
        })
        assert r.status_code == 201, r.text
        return {"email": email, "otp": r.json()["dev_otp"], "response": r.json()}

    def verify_email(self, email: str, otp: str) -> dict:
        r = self.c.post("/auth/verify-email", json={"email": email, "code": otp})
        assert r.status_code == 200, r.text
        return r.json()

    def admin_login(self, email: str = "super@ops.campcart.in") -> str:
        r = self.c.post("/admin/auth/login", json={"email": email, "password": ADMIN_PASSWORD})
        assert r.status_code == 200, r.text
        return r.json()["access_token"]

    def verified_student(self, name: str, uni: str = "ABC", role: str = "both", **kw) -> dict:
        reg = self.register(name, uni, role, **kw)
        data = self.verify_email(reg["email"], reg["otp"])
        admin = self.admin_login()
        r = self.c.post(f"/admin/students/{data['student']['id']}/verify", json={"note": "ID card checked"},
                        headers=auth(admin))
        assert r.status_code == 200, r.text
        return {"id": data["student"]["id"], "email": reg["email"], "token": data["access_token"],
                "refresh": data["refresh_token"]}

    def create_listing(self, seller_token: str, title: str = "Smart Watch Series 5", price: float = 300,
                       original: float = 500, category: str = "smart-watches", condition: str = "like_new",
                       negotiable: bool = True, images: int = 2) -> str:
        cats = {c["slug"]: c["id"] for c in self.c.get("/categories").json()}
        r = self.c.post("/products", headers=auth(seller_token), json={
            "title": title, "category_id": cats[category], "brand": "Noise", "model": "ColorFit Pro",
            "description": "Lightly used smart watch with heart-rate tracking, original strap and charger included.",
            "original_price": original, "selling_price": price, "is_negotiable": negotiable, "condition": condition,
            "purchase_date": "2025-06-01", "usage_duration": "6 months", "reason_for_selling": "Need money",
            "known_defects": "Tiny scratch on the bezel", "included_accessories": "Charger, box",
            "exchange_location": "Library entrance", "contact_method": "in_app",
            "ownership_confirmed": True, "defects_disclosed": True,
        })
        assert r.status_code == 201, r.text
        pid = r.json()["id"]
        for i in range(images):
            up = self.c.post(f"/products/{pid}/media", headers=auth(seller_token),
                             files={"file": (f"p{i}.jpg", jpeg_bytes((30 + i * 40, 60, 200)), "image/jpeg")},
                             data={"angle": "front" if i == 0 else "back"})
            assert up.status_code == 201, up.text
        return pid

    def submit_and_approve(self, seller_token: str, pid: str) -> None:
        r = self.c.post(f"/products/{pid}/submit", headers=auth(seller_token))
        assert r.status_code == 200, r.text
        admin = self.admin_login()
        r = self.c.post(f"/admin/products/{pid}/approve", json={}, headers=auth(admin))
        assert r.status_code == 200, r.text

    def live_listing(self, seller_token: str, **kw) -> str:
        pid = self.create_listing(seller_token, **kw)
        self.submit_and_approve(seller_token, pid)
        return pid


@pytest.fixture(scope="session")
def api(client, unis) -> Api:
    return Api(client, unis)
