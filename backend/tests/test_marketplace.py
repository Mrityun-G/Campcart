"""Seller lifecycle, feed, wishlist, expiry, cancellation and admin configuration."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import update

from app.core.security import utcnow
from app.db.session import SessionLocal
from app.models import Offer, Product
from app.services.jobs import expire_stale
from tests.conftest import auth, unique


def test_reject_edit_resubmit_cycle(client, api):
    s = api.verified_student("Cycle Seller")
    pid = api.create_listing(s["token"], title="Blurry Photo Chair", category="furniture")
    client.post(f"/products/{pid}/submit", headers=auth(s["token"]))
    admin = api.admin_login()
    r = client.post(f"/admin/products/{pid}/reject", headers=auth(admin), json={"reason": "Photos are too dark"})
    assert r.json()["status"] == "rejected"
    edit = client.get(f"/products/{pid}/edit", headers=auth(s["token"])).json()
    assert edit["review_note"] == "Photos are too dark"
    assert [h["action"] for h in edit["approval_history"]] == ["submitted", "rejected"]
    r = client.patch(f"/products/{pid}", headers=auth(s["token"]), json={"title": "Wooden Study Chair"})
    assert r.status_code == 200 and r.json()["title"] == "Wooden Study Chair"
    r = client.post(f"/products/{pid}/submit", headers=auth(s["token"]))
    assert r.json()["status"] == "submitted"
    client.post(f"/admin/products/{pid}/request-changes", headers=auth(admin), json={"reason": "Add a side photo"})
    assert client.get(f"/products/{pid}/edit", headers=auth(s["token"])).json()["status"] == "changes_requested"


def test_editing_live_listing_goes_back_to_review_except_price_drop(client, api):
    s = api.verified_student("Edit Seller")
    pid = api.live_listing(s["token"], title="Casio Calculator", category="calculators", price=600, original=1200)
    r = client.patch(f"/products/{pid}", headers=auth(s["token"]), json={"selling_price": 550})
    assert r.json()["status"] == "approved"  # price drop stays live
    r = client.patch(f"/products/{pid}", headers=auth(s["token"]), json={"selling_price": 900})
    assert r.json()["status"] == "submitted"  # price increase needs review


def test_home_feed_wishlist_and_matches(client, api):
    s = api.verified_student("Feed Seller")
    b = api.verified_student("Feed Buyer")
    pid = api.live_listing(s["token"], title="Mountain Bicycle Firefox", category="bicycles", price=4000, original=9000)
    feed = client.get("/feed/home", headers=auth(b["token"])).json()
    assert pid in [p["id"] for p in feed["recent"]]
    assert pid in [p["id"] for p in feed["deals"]]
    assert len(feed["categories"]) == 14
    assert client.put(f"/wishlist/{pid}", headers=auth(b["token"])).json()["wishlisted"] is True
    assert pid in [p["id"] for p in client.get("/wishlist", headers=auth(b["token"])).json()]
    assert client.get(f"/products/{pid}", headers=auth(b["token"])).json()["wishlisted"] is True
    # Stretch match: slightly over budget but negotiable.
    cats = {c["slug"]: c["id"] for c in client.get("/categories").json()}
    client.post("/preferences", headers=auth(b["token"]), json={"category_id": cats["bicycles"], "max_budget": 3600})
    m = next(x for x in client.get("/matches", headers=auth(b["token"])).json() if x["id"] == pid)
    assert m["match"]["budget_fit"] == "negotiable_stretch" and m["match"]["price_difference"] == 400
    # Sorting & filters
    r = client.get("/products", params={"category": "bicycles", "sort": "price_asc", "condition": ["like_new"]},
                   headers=auth(b["token"]))
    assert r.status_code == 200 and all(p["condition"] == "like_new" for p in r.json()["items"])


def test_new_listing_notifies_matching_buyers(client, api):
    from sqlalchemy import select

    from app.models import Notification

    b = api.verified_student("Wishful Buyer")
    cats = {c["slug"]: c["id"] for c in client.get("/categories").json()}
    client.post("/preferences", headers=auth(b["token"]), json={"category_id": cats["laptops"], "max_budget": 30000,
                                                               "keywords": "thinkpad"})
    s = api.verified_student("Laptop Seller")
    api.live_listing(s["token"], title="Lenovo ThinkPad T480", category="laptops", price=28000, original=60000)
    with SessionLocal() as db:
        assert db.scalar(select(Notification).where(Notification.type == "match.new_listing",
                                                    Notification.student_id == b["id"]))


def test_offer_and_listing_expiry_job(client, api):
    s = api.verified_student("Expiry Seller")
    b = api.verified_student("Expiry Buyer")
    pid = api.live_listing(s["token"], title="Old Textbook Physics", category="books", price=150, original=500)
    offer = client.post("/offers", headers=auth(b["token"]), json={"product_id": pid, "amount": 100}).json()
    with SessionLocal() as db:
        db.execute(update(Offer).where(Offer.id == offer["id"]).values(expires_at=utcnow() - timedelta(minutes=1)))
        db.execute(update(Product).where(Product.id == pid).values(expires_at=utcnow() - timedelta(minutes=1)))
        db.commit()
        result = expire_stale(db)
    assert result["offers_expired"] >= 1 and result["listings_expired"] >= 1
    assert client.get(f"/offers/{offer['id']}", headers=auth(b["token"])).json()["status"] == "expired"
    assert client.get(f"/products/{pid}/edit", headers=auth(s["token"])).json()["status"] == "expired"
    # Seller can renew an expired listing by resubmitting.
    assert client.post(f"/products/{pid}/submit", headers=auth(s["token"])).json()["status"] == "submitted"


def test_cancel_before_handover_relists(client, api):
    s = api.verified_student("Cancel Seller")
    b = api.verified_student("Cancel Buyer")
    pid = api.live_listing(s["token"], title="Badminton Racket Yonex", category="sports-equipment", price=700,
                           original=1600, negotiable=False)
    r = client.post("/offers", headers=auth(b["token"]), json={"product_id": pid, "amount": 650})
    assert r.json()["error"]["code"] == "fixed_price"
    offer = client.post("/offers", headers=auth(b["token"]), json={"product_id": pid, "amount": 700}).json()
    assert offer["can"]["counter"] is False
    tx = client.post(f"/offers/{offer['id']}/accept", headers=auth(s["token"])).json()["transaction_id"]
    assert client.post("/transactions", headers=auth(b["token"]), json={"offer_id": offer["id"]}).json()["id"] == tx
    r = client.post(f"/transactions/{tx}/cancel", headers=auth(b["token"]), json={"reason": "Found one in my hostel"})
    assert r.json()["status"] == "cancelled"
    assert client.get(f"/products/{pid}", headers=auth(b["token"])).json()["status"] == "approved"
    # A new deal can be made after cancellation.
    b2 = api.verified_student("Second Buyer")
    o2 = client.post("/offers", headers=auth(b2["token"]), json={"product_id": pid, "amount": 700}).json()
    assert client.post(f"/offers/{o2['id']}/accept", headers=auth(s["token"])).status_code == 200


def test_withdraw_and_reject_offer_paths(client, api):
    s = api.verified_student("Path Seller")
    b = api.verified_student("Path Buyer")
    pid = api.live_listing(s["token"], title="Table Fan Usha", category="hostel-essentials", price=900, original=2000)
    o = client.post("/offers", headers=auth(b["token"]), json={"product_id": pid, "amount": 600}).json()
    assert client.post(f"/offers/{o['id']}/withdraw", headers=auth(s["token"])).status_code == 403
    assert client.post(f"/offers/{o['id']}/withdraw", headers=auth(b["token"])).json()["status"] == "withdrawn"
    o = client.post("/offers", headers=auth(b["token"]), json={"product_id": pid, "amount": 650}).json()
    r = client.post(f"/offers/{o['id']}/counter", headers=auth(s["token"]), json={"amount": 850}).json()
    r = client.post(f"/offers/{o['id']}/counter", headers=auth(b["token"]), json={"amount": 900})
    assert r.json()["error"]["code"] == "counter_too_high"
    r = client.post(f"/offers/{o['id']}/counter", headers=auth(b["token"]), json={"amount": 750}).json()
    assert r["status"] == "pending" and r["round"] == 3
    assert client.post(f"/offers/{o['id']}/reject", headers=auth(s["token"])).json()["status"] == "rejected"
    assert client.post(f"/offers/{o['id']}/accept", headers=auth(s["token"])).status_code == 409


def test_notifications_endpoints(client, api):
    s = api.verified_student("Notif Seller")
    n = client.get("/notifications", headers=auth(s["token"])).json()
    assert n["unread"] >= 1 and n["items"][0]["type"] == "account.verified"
    client.post("/notifications/read-all", headers=auth(s["token"]))
    assert client.get("/notifications/unread-count", headers=auth(s["token"])).json()["unread"] == 0


def test_admin_university_management(client, api):
    admin = api.admin_login()
    slug = unique("uni-")
    r = client.post("/admin/universities", headers=auth(admin), json={
        "name": "New Campus University", "short_name": "NCU", "slug": slug, "domains": [f"{slug}.ac.in"],
        "departments": ["Physics", "Chemistry"], "requires_admin_verification": False})
    assert r.status_code == 201, r.text
    uni = r.json()
    assert client.post(f"/admin/universities/{uni['id']}/domains", headers=auth(admin),
                       json={"domain": "gmail.com"}).status_code == 422
    assert any(u["id"] == uni["id"] for u in client.get("/universities").json())
    # With admin verification off, email verification alone verifies the student.
    reg = client.post("/auth/register", json={
        "full_name": "Auto Verified", "email": f"auto@{slug}.ac.in", "password": "Campus2026!",
        "confirm_password": "Campus2026!", "university_id": uni["id"], "registration_number": "NCU001",
        "department_id": uni["departments"][0]["id"], "academic_year": 1, "account_role": "buyer"}).json()
    v = client.post("/auth/verify-email", json={"email": f"auto@{slug}.ac.in", "code": reg["dev_otp"]}).json()
    assert v["student"]["status"] == "verified"
    client.patch(f"/admin/universities/{uni['id']}", headers=auth(admin), json={"is_active": False})
    assert client.get("/feed/home", headers=auth(v["access_token"])).json()["error"]["code"] == "university_inactive"


def test_dashboard_metrics_are_live(client, api):
    admin = api.admin_login()
    before = client.get("/admin/dashboard", headers=auth(admin)).json()["metrics"]["students_total"]
    api.register("Metric Person")
    after = client.get("/admin/dashboard", headers=auth(admin)).json()
    assert after["metrics"]["students_total"] == before + 1
    assert len(after["charts"]["registrations"]) == 30 and after["charts"]["registrations"][-1]["value"] >= 1
