"""Admin portal operations: configuration, exports and university scoping."""
from __future__ import annotations

import csv
import io

from tests.conftest import ADMIN_PASSWORD, auth, unique


def test_created_category_has_real_id_and_is_audited(client, api):
    admin = api.admin_login()
    slug = unique("cat-")
    r = client.post("/admin/categories", headers=auth(admin), json={"slug": slug, "name": "Lab Coats",
                                                                      "icon": "shield", "sort_order": 200})
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    assert cid not in (None, "None") and len(cid) == 36
    logs = client.get("/admin/audit-logs", headers=auth(admin),
                      params={"action": "admin.category_created", "entity_id": cid}).json()
    assert logs["total"] == 1
    # Editable afterwards (PATCH takes the full object).
    r = client.patch(f"/admin/categories/{cid}", headers=auth(admin),
                     json={"slug": slug, "name": "Lab Coats & Aprons", "icon": "shield", "sort_order": 200,
                           "is_active": False})
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert slug not in [c["slug"] for c in client.get("/categories").json()]  # inactive hidden from students


def test_audit_csv_export_neutralises_formulas(client, api):
    admin = api.admin_login()
    s = api.verified_student("Formula Person")
    payload = "=HYPERLINK(\"http://evil.example\",\"click\")"
    r = client.post(f"/admin/students/{s['id']}/suspend", headers=auth(admin), json={"reason": payload})
    assert r.status_code == 200, r.text
    export = client.get("/admin/audit-logs/export", headers=auth(admin),
                        params={"action": "admin.student_suspended", "entity_id": s["id"]})
    assert export.status_code == 200 and export.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(export.text)))
    assert rows and rows[0]["reason"] == "'" + payload
    assert all((row["reason"] or "")[:1] not in "=+-@" for row in rows)


def test_university_scoped_admin_sees_only_own_university(client, api, unis):
    root = api.admin_login()
    email = f"{unique('xyzmod')}@ops.campcart.in"
    r = client.post("/admin/admins", headers=auth(root), json={
        "email": email, "full_name": "XYZ Moderator", "role": "moderator", "university_id": unis["XYZ"]["id"],
        "password": ADMIN_PASSWORD})
    assert r.status_code == 201, r.text
    scoped_token = client.post("/admin/auth/login", json={"email": email, "password": ADMIN_PASSWORD}).json()["access_token"]

    # Activity at ABC must not show up for the XYZ-scoped moderator.
    seller = api.verified_student("Scope Seller")  # ABC
    reporter = api.verified_student("Scope Reporter")  # ABC
    pid = api.live_listing(seller["token"], title="Scoped Desk Lamp", category="hostel-essentials", price=300,
                           original=900)
    r = client.post("/reports", headers=auth(reporter["token"]), json={
        "target_type": "product", "target_id": pid, "reason": "incorrect_description",
        "description": "Photos are not of this lamp at all."})
    assert r.status_code == 201, r.text

    before = client.get("/admin/dashboard", headers=auth(scoped_token)).json()
    full = client.get("/admin/dashboard", headers=auth(root)).json()
    assert before["scope_university_id"] == unis["XYZ"]["id"]
    assert before["metrics"]["listings_approved_all_time"] < full["metrics"]["listings_approved_all_time"]
    assert sum(p["value"] for p in before["charts"]["reports"]) < sum(p["value"] for p in full["charts"]["reports"])

    # ...and it cannot open ABC records directly.
    assert client.get(f"/admin/products/{pid}", headers=auth(scoped_token)).status_code == 404
    assert client.get(f"/admin/students/{seller['id']}", headers=auth(scoped_token)).status_code == 404
    ids = [s["id"] for s in client.get("/admin/students", headers=auth(scoped_token),
                                       params={"page_size": 100}).json()["items"]]
    assert seller["id"] not in ids
    # Scoped admins cannot create universities.
    r = client.post("/admin/universities", headers=auth(scoped_token),
                    json={"name": "Rogue Campus", "slug": unique("rogue-")})
    assert r.status_code == 403
