"""The complete Abi → Hari marketplace scenario (spec §22, test cases 1-10), end to end
through the real API, database, triggers and storage."""
from __future__ import annotations

from datetime import UTC

import pytest
from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import AuditLog, Notification
from tests.conftest import STUDENT_PASSWORD, auth, unique

S: dict = {}  # shared scenario state (tests in this module run in order)


def notifications(student_id: str, type_: str) -> list[Notification]:
    with SessionLocal() as db:
        return db.scalars(select(Notification).where(Notification.student_id == student_id,
                                                     Notification.type == type_)).all()


def test_01_abi_registers_with_university_email(client, api, unis):
    email = f"{unique('abi')}@abc.edu"
    reg = api.register("Abi Kumar", "ABC", "seller", dept="Information Technology", year=2, email=email)
    assert reg["response"]["status"] == "pending_verification"
    # Login before email verification is refused: verification is required.
    r = client.post("/auth/login", json={"email": email, "password": STUDENT_PASSWORD})
    assert r.status_code == 403 and r.json()["error"]["code"] == "email_not_verified"
    data = api.verify_email(email, reg["otp"])
    assert data["student"]["status"] == "pending_verification"  # still awaiting admin enrollment check
    # A pending student cannot sell yet.
    r = client.post("/products", headers=auth(data["access_token"]), json={})
    assert r.status_code == 403 and r.json()["error"]["code"] == "verification_pending"
    admin = api.admin_login()
    r = client.post(f"/admin/students/{data['student']['id']}/verify", json={"note": "Checked ID card"},
                    headers=auth(admin))
    assert r.status_code == 200 and r.json()["status"] == "verified"
    S.update(abi_id=data["student"]["id"], abi=data["access_token"], abi_email=email)


def test_02_abi_uploads_watch_not_public_until_approved(client, api):
    pid = api.create_listing(S["abi"], title="Smart Watch", price=300, original=500)
    r = client.post(f"/products/{pid}/submit", headers=auth(S["abi"]))
    assert r.status_code == 200 and r.json()["status"] == "submitted"
    S["watch"] = pid
    # A verified buyer from the same university cannot see it yet.
    other = api.verified_student("Viewer Before Approval")
    assert client.get(f"/products/{pid}", headers=auth(other["token"])).status_code == 404
    feed = client.get("/products", params={"q": "Smart Watch"}, headers=auth(other["token"])).json()
    assert pid not in [p["id"] for p in feed["items"]]
    # Seller sees it with its review status.
    mine = client.get("/products-mine", headers=auth(S["abi"])).json()
    assert any(p["id"] == pid and p["status"] == "submitted" for p in mine["items"])


def test_03_admin_approves_watch_visible_to_abc_only(client, api):
    admin = api.admin_login()
    queue = client.get("/admin/products/pending", headers=auth(admin)).json()
    assert S["watch"] in [p["id"] for p in queue["items"]]
    detail = client.get(f"/admin/products/{S['watch']}", headers=auth(admin)).json()
    assert len(detail["media"]) == 2 and detail["seller_details"]["status"] == "verified"
    assert client.post(f"/admin/products/{S['watch']}/start-review", headers=auth(admin)).json()["status"] == "under_review"
    r = client.post(f"/admin/products/{S['watch']}/approve", json={"note": "Photos match description"}, headers=auth(admin))
    assert r.status_code == 200 and r.json()["status"] == "approved"
    assert notifications(S["abi_id"], "product.approved")
    # Visible to ABC students, invisible to XYZ students.
    abc = api.verified_student("Abc Browser")
    xyz = api.verified_student("Xyz Browser", uni="XYZ")
    assert client.get(f"/products/{S['watch']}", headers=auth(abc["token"])).status_code == 200
    assert client.get(f"/products/{S['watch']}", headers=auth(xyz["token"])).status_code == 404
    xyz_feed = client.get("/products", headers=auth(xyz["token"])).json()
    assert S["watch"] not in [p["id"] for p in xyz_feed["items"]]


def test_04_hari_registers_and_is_verified(client, api):
    email = f"{unique('hari')}@abc.edu"
    reg = api.register("Hari Prasad", "ABC", "buyer", dept="Computer Science", year=2, email=email)
    data = api.verify_email(email, reg["otp"])
    admin = api.admin_login()
    pending = client.get("/admin/students", params={"status": "pending_verification"}, headers=auth(admin)).json()
    assert data["student"]["id"] in [s["id"] for s in pending["items"]]
    client.post(f"/admin/students/{data['student']['id']}/verify", json={}, headers=auth(admin))
    me = client.get("/students/me", headers=auth(data["access_token"])).json()
    assert me["status"] == "verified" and me["university"]["short_name"] == "ABC"
    assert me["roles"] == ["buyer"]
    S.update(hari_id=data["student"]["id"], hari=data["access_token"])


def test_05_hari_finds_watch_under_350(client):
    r = client.get("/products", params={"q": "watch", "max_price": 350, "category": "smart-watches"},
                   headers=auth(S["hari"]))
    assert r.status_code == 200
    hit = next(p for p in r.json()["items"] if p["id"] == S["watch"])
    assert hit["selling_price"] == 300 and hit["original_price"] == 500 and hit["discount_pct"] == 40
    assert hit["seller"]["verified"] is True and hit["thumb_url"]
    # Budget-based matching (spec §9): ₹200-350, Good/Like New.
    cats = {c["slug"]: c["id"] for c in client.get("/categories").json()}
    pref = client.post("/preferences", headers=auth(S["hari"]), json={
        "category_id": cats["smart-watches"], "min_budget": 200, "max_budget": 350,
        "conditions": ["good", "like_new"]})
    assert pref.status_code == 201
    matches = client.get("/matches", headers=auth(S["hari"])).json()
    m = next(x for x in matches if x["id"] == S["watch"])
    assert m["match"]["budget_fit"] == "within_budget" and m["match"]["price_difference"] == -50
    # The thumbnail URL actually serves the (re-encoded) image.
    img = client.get(hit["thumb_url"])
    assert img.status_code == 200 and img.headers["content-type"] == "image/jpeg"


def test_06_hari_offers_250_abi_notified(client):
    r = client.post("/offers", headers=auth(S["hari"]), json={"product_id": S["watch"], "amount": 250,
                                                               "message": "Would you take 250?"})
    assert r.status_code == 201, r.text
    offer = r.json()
    assert offer["status"] == "pending" and offer["awaiting"] == "seller" and offer["asking_price"] == 300
    S["offer"] = offer["id"]
    n = notifications(S["abi_id"], "offer.new")
    assert n and "250" in n[-1].body
    # Submitting an offer never sells or reserves the item.
    assert client.get(f"/products/{S['watch']}", headers=auth(S["hari"])).json()["status"] == "approved"


def test_07_abi_counters_275_hari_notified(client):
    # Hari cannot accept his own offer.
    r = client.post(f"/offers/{S['offer']}/accept", headers=auth(S["hari"]))
    assert r.status_code == 409 and r.json()["error"]["code"] == "not_your_turn"
    r = client.post(f"/offers/{S['offer']}/counter", headers=auth(S["abi"]), json={"amount": 275})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "countered" and r.json()["counter_amount"] == 275
    assert r.json()["awaiting"] == "buyer"
    assert notifications(S["hari_id"], "offer.countered")
    view = client.get(f"/offers/{S['offer']}", headers=auth(S["hari"])).json()
    assert view["can"] == {"accept": True, "reject": True, "counter": True, "withdraw": True}


def test_08_both_agree_275_transaction_created(client):
    r = client.post(f"/offers/{S['offer']}/accept", headers=auth(S["hari"]))
    assert r.status_code == 200, r.text
    offer = r.json()
    assert offer["status"] == "accepted" and offer["agreed_amount"] == 275
    tx_id = offer["transaction_id"]
    tx = client.get(f"/transactions/{tx_id}", headers=auth(S["abi"])).json()
    assert tx["agreed_amount"] == 275 and tx["status"] == "reserved"
    assert [h["action"] for h in offer["history"]] == ["created", "countered", "accepted"]
    product = client.get(f"/products/{S['watch']}", headers=auth(S["hari"])).json()
    assert product["status"] == "reserved"
    assert notifications(S["abi_id"], "offer.accepted") and notifications(S["hari_id"], "offer.accepted")
    S["tx"] = tx_id


def test_09_both_confirm_handover_completed_and_sold(client):
    from datetime import datetime, timedelta

    when = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    r = client.post(f"/transactions/{S['tx']}/propose-exchange", headers=auth(S["hari"]),
                    json={"location": "Central Library steps", "time": when, "payment_method": "upi"})
    assert r.status_code == 200 and r.json()["status"] == "awaiting_confirmation"
    r = client.post(f"/transactions/{S['tx']}/confirm-exchange", headers=auth(S["abi"]))
    assert r.status_code == 200 and r.json()["status"] == "exchange_scheduled"
    # One confirmation is not enough to complete.
    r = client.post(f"/transactions/{S['tx']}/confirm-handover", headers=auth(S["abi"]))
    assert r.json()["status"] == "handover_pending"
    assert client.get(f"/products/{S['watch']}", headers=auth(S["hari"])).json()["status"] == "reserved"
    r = client.post(f"/transactions/{S['tx']}/confirm-receipt", headers=auth(S["hari"]))
    body = r.json()
    assert r.status_code == 200 and body["status"] == "completed"
    assert body["payments"][0]["status"] == "party_confirmed" and body["payments"][0]["provider_verified"] is False
    assert client.get(f"/products/{S['watch']}", headers=auth(S["hari"])).json()["status"] == "sold"
    # Reviews after completion, once each.
    r = client.post("/reviews", headers=auth(S["hari"]), json={"transaction_id": S["tx"], "rating": 5,
                                                                "comment": "Exactly as described"})
    assert r.status_code == 201
    assert client.post("/reviews", headers=auth(S["hari"]), json={"transaction_id": S["tx"], "rating": 4}).status_code == 409
    assert client.post("/reviews", headers=auth(S["abi"]), json={"transaction_id": S["tx"], "rating": 5}).status_code == 201
    profile = client.get(f"/students/{S['abi_id']}/profile", headers=auth(S["hari"])).json()
    assert profile["rating_avg"] == 5.0 and profile["completed_count"] == 1
    overview = client.get("/seller/overview", headers=auth(S["abi"])).json()
    assert overview["completed_sales"] == 1 and overview["total_sale_value"] == 275


def test_10_admin_reviews_full_history_and_audit(client, api):
    admin = api.admin_login()
    tx = client.get(f"/admin/transactions/{S['tx']}", headers=auth(admin)).json()
    assert tx["agreed_amount"] == 275 and tx["status"] == "completed"
    events = [e["event_type"] for e in tx["events"]]
    assert events == ["initiated", "reserved", "exchange_proposed", "exchange_confirmed",
                      "seller_confirmed_handover", "buyer_confirmed_receipt", "completed"]
    assert [n["action"] for n in tx["negotiation"]] == ["created", "countered", "accepted", "completed"]
    logs = client.get("/admin/audit-logs", params={"entity_id": S["offer"]}, headers=auth(admin)).json()
    assert {"offer.created", "offer.countered", "offer.accepted"} <= {e["action"] for e in logs["items"]}
    with SessionLocal() as db:
        actions = set(db.scalars(select(AuditLog.action).where(
            AuditLog.entity_id.in_([S["watch"], S["tx"], S["abi_id"]]))))
    assert {"product.created", "product.submitted", "admin.product_approved", "transaction.completed",
            "admin.student_verified"} <= actions
    dash = client.get("/admin/dashboard", headers=auth(admin)).json()
    assert dash["metrics"]["transactions_completed"] >= 1 and dash["metrics"]["confirmed_value"] >= 275


@pytest.fixture(autouse=True, scope="module")
def _ordered():
    yield
