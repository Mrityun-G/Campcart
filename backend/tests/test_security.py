"""Authorisation, isolation and business-rule abuse cases (spec §22 'additional tests' + §20)."""
from __future__ import annotations

import time
import uuid

import pytest
from sqlalchemy import select

from app.config import get_settings
from app.core import ratelimit
from app.db.session import SessionLocal
from app.models import Notification, UserSession
from tests.conftest import STUDENT_PASSWORD, auth, jpeg_bytes, unique


@pytest.fixture(scope="module")
def world(api):
    """Two ABC students (seller+buyer), one XYZ student, one live ABC listing."""
    seller = api.verified_student("Sel Ler")
    buyer = api.verified_student("Buy Er")
    buyer2 = api.verified_student("Buy Er Two")
    outsider = api.verified_student("Out Sider", uni="XYZ")
    pid = api.live_listing(seller["token"], title="Scientific Calculator fx-991", price=900, original=1500,
                           category="calculators")
    return {"seller": seller, "buyer": buyer, "buyer2": buyer2, "outsider": outsider, "pid": pid}


# ----------------------------------------------------------------------------- authentication
def test_unauthenticated_and_bad_tokens_are_rejected(client):
    assert client.get("/students/me").status_code == 401
    r = client.get("/students/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_token"
    import jwt

    forged = jwt.encode({"sub": str(uuid.uuid4()), "typ": "student", "sid": str(uuid.uuid4()), "aud": "campcart",
                         "iss": "campcart-api", "exp": int(time.time()) + 60}, "wrong-secret", algorithm="HS256")
    assert client.get("/students/me", headers=auth(forged)).status_code == 401


def test_expired_access_token(client, world):
    import jwt

    s = get_settings()
    claims = jwt.decode(world["buyer"]["token"], options={"verify_signature": False})
    claims["exp"] = int(time.time()) - 5
    expired = jwt.encode(claims, s.jwt_secret, algorithm="HS256")
    r = client.get("/students/me", headers=auth(expired))
    assert r.status_code == 401 and r.json()["error"]["code"] == "token_expired"


def test_registration_requires_official_domain(client, unis):
    u = unis["ABC"]
    body = {"full_name": "Fake Student", "password": STUDENT_PASSWORD, "confirm_password": STUDENT_PASSWORD,
            "university_id": u["id"], "registration_number": unique("R"),
            "department_id": u["departments"]["Computer Science"], "academic_year": 1, "account_role": "buyer"}
    r = client.post("/auth/register", json={**body, "email": f"{unique('x')}@gmail.com"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "email_domain_not_allowed"
    # Another university's domain cannot be used to join ABC.
    r = client.post("/auth/register", json={**body, "email": f"{unique('x')}@xyz.edu"})
    assert r.status_code == 400
    # Subdomains of the official domain are accepted.
    r = client.post("/auth/register", json={**body, "email": f"{unique('x')}@students.abc.edu"})
    assert r.status_code == 201
    # Weak passwords and mismatches are rejected.
    r = client.post("/auth/register", json={**body, "email": f"{unique('x')}@abc.edu", "password": "short",
                                            "confirm_password": "short"})
    assert r.status_code == 422


def test_wrong_otp_and_attempt_limit(client, api):
    reg = api.register("Otp Tester")
    for _ in range(5):
        r = client.post("/auth/verify-email", json={"email": reg["email"], "code": "000000"})
        assert r.status_code == 400
    # Even the right code is refused after too many wrong attempts.
    r = client.post("/auth/verify-email", json={"email": reg["email"], "code": reg["otp"]})
    assert r.status_code == 400


def test_logout_revokes_immediately_and_refresh_rotates(client, api):
    s = api.verified_student("Session Person")
    r = client.post("/auth/refresh", json={"refresh_token": s["refresh"]})
    assert r.status_code == 200
    new = r.json()
    # The old refresh token is single-use.
    assert client.post("/auth/refresh", json={"refresh_token": s["refresh"]}).status_code == 401
    assert client.get("/students/me", headers=auth(new["access_token"])).status_code == 200
    client.post("/auth/logout", headers=auth(new["access_token"]))
    r = client.get("/students/me", headers=auth(new["access_token"]))
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_revoked"


def test_refresh_token_reuse_after_grace_revokes_everything(client, api):
    s = api.verified_student("Reuse Victim")
    rotated = client.post("/auth/refresh", json={"refresh_token": s["refresh"]}).json()
    with SessionLocal() as db:  # pretend the rotation happened a while ago
        from datetime import timedelta

        from sqlalchemy import update

        from app.core.security import hash_token, utcnow

        db.execute(update(UserSession).where(UserSession.refresh_token_hash == hash_token(s["refresh"]))
                   .values(revoked_at=utcnow() - timedelta(minutes=5)))
        db.commit()
    assert client.post("/auth/refresh", json={"refresh_token": s["refresh"]}).status_code == 401
    # The attacker's reuse killed the legitimate rotated session too.
    assert client.get("/students/me", headers=auth(rotated["access_token"])).status_code == 401


def test_login_lockout_and_admin_alert(client, api):
    s = api.verified_student("Lock Out")
    for _ in range(5):
        r = client.post("/auth/login", json={"email": s["email"], "password": "WrongPass999"})
        assert r.status_code == 401
    r = client.post("/auth/login", json={"email": s["email"], "password": STUDENT_PASSWORD})
    assert r.status_code == 429
    with SessionLocal() as db:
        assert db.scalar(select(Notification).where(Notification.admin_audience.is_(True),
                                                    Notification.type == "security.lockout",
                                                    Notification.entity_id == uuid.UUID(s["id"])))


def test_ip_rate_limit_on_login(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    ratelimit.reset()
    # Distinct emails so the per-account lockout (5 failures) doesn't fire first.
    codes = [client.post("/auth/login", json={"email": f"{unique('nobody')}@abc.edu", "password": "x"}).status_code
             for _ in range(12)]
    assert 429 in codes and codes.index(429) >= 10
    ratelimit.reset()


def test_password_reset_revokes_sessions(client, api):
    s = api.verified_student("Forgot Ful")
    r = client.post("/auth/forgot-password", json={"email": s["email"]})
    code = r.json()["dev_otp"]
    r = client.post("/auth/reset-password", json={"email": s["email"], "code": code, "new_password": "NewPassw0rd"})
    assert r.status_code == 200
    assert client.get("/students/me", headers=auth(s["token"])).status_code == 401
    assert client.post("/auth/login", json={"email": s["email"], "password": "NewPassw0rd"}).status_code == 200
    # Unknown emails get the same response (no enumeration).
    r = client.post("/auth/forgot-password", json={"email": "ghost@abc.edu"})
    assert r.status_code == 200 and "dev_otp" not in r.json()


# ----------------------------------------------------------------------------- verification & suspension
def test_unverified_users_cannot_list_or_browse(client, api):
    reg = api.register("Not Yet")
    data = api.verify_email(reg["email"], reg["otp"])
    tok = data["access_token"]
    assert client.get("/products", headers=auth(tok)).json()["error"]["code"] == "verification_pending"
    assert client.post("/products", headers=auth(tok), json={}).status_code == 403
    # but can see their own status and upload an ID document
    assert client.get("/students/verification-status", headers=auth(tok)).json()["status"] == "pending_verification"
    r = client.post("/students/me/verification-document", headers=auth(tok),
                    files={"file": ("id.jpg", jpeg_bytes(), "image/jpeg")})
    assert r.status_code == 200


def test_suspended_account_is_restricted_and_hidden(client, api):
    seller = api.verified_student("Sus Pended")
    buyer = api.verified_student("Wit Ness")
    pid = api.live_listing(seller["token"], title="Hostel Kettle 1.5L", price=400, original=900,
                           category="hostel-essentials")
    admin = api.admin_login()
    assert client.post(f"/admin/students/{seller['id']}/suspend", json={"reason": "Multiple scam reports"},
                       headers=auth(admin)).status_code == 200
    r = client.post("/offers", headers=auth(seller["token"]), json={"product_id": pid, "amount": 100})
    assert r.status_code == 403 and r.json()["error"]["code"] == "account_suspended"
    assert client.get("/products/" + pid, headers=auth(buyer["token"])).status_code == 404
    feed = client.get("/products", params={"q": "Kettle"}, headers=auth(buyer["token"])).json()
    assert pid not in [p["id"] for p in feed["items"]]
    # Suspended students can still read their status/notifications.
    assert client.get("/students/me", headers=auth(seller["token"])).json()["status"] == "suspended"
    # Blocking revokes sessions entirely.
    client.post(f"/admin/students/{seller['id']}/block", json={"reason": "Confirmed fraud"}, headers=auth(admin))
    assert client.get("/students/me", headers=auth(seller["token"])).status_code == 401


# ----------------------------------------------------------------------------- listing visibility & ownership
def test_unapproved_listings_never_appear_in_search(client, api, world):
    draft = api.create_listing(world["seller"]["token"], title="Draft Bicycle Hero", category="bicycles")
    submitted = api.create_listing(world["seller"]["token"], title="Submitted Bicycle Atlas", category="bicycles")
    client.post(f"/products/{submitted}/submit", headers=auth(world["seller"]["token"]))
    found = client.get("/products", params={"q": "Bicycle"}, headers=auth(world["buyer"]["token"])).json()["items"]
    assert not {draft, submitted} & {p["id"] for p in found}
    for pid in (draft, submitted):
        assert client.get(f"/products/{pid}", headers=auth(world["buyer"]["token"])).status_code == 404
        assert client.post("/offers", headers=auth(world["buyer"]["token"]),
                           json={"product_id": pid, "amount": 100}).status_code == 404


def test_seller_cannot_self_approve(client, world):
    tok = world["seller"]["token"]
    pid = world["pid"]
    r = client.patch(f"/products/{pid}", headers=auth(tok), json={"status": "approved"})
    assert r.status_code == 422  # unknown fields are rejected outright
    r = client.post(f"/admin/products/{pid}/approve", headers=auth(tok), json={})
    assert r.status_code == 403 and r.json()["error"]["code"] == "admin_only"


def test_cross_university_isolation(client, world):
    out = auth(world["outsider"]["token"])
    pid = world["pid"]
    assert client.get(f"/products/{pid}", headers=out).status_code == 404
    assert client.post("/offers", headers=out, json={"product_id": pid, "amount": 800}).status_code == 404
    assert client.post("/conversations", headers=out, json={"product_id": pid}).status_code == 404
    assert client.get(f"/students/{world['seller']['id']}/profile", headers=out).status_code == 404
    assert client.get(f"/reviews/{world['seller']['id']}", headers=out).status_code == 404
    assert client.put(f"/wishlist/{pid}", headers=out).status_code == 404
    assert client.post("/reports", headers=out, json={"target_type": "product", "target_id": pid,
                                                      "reason": "fake_product",
                                                      "description": "Trying to report across universities"}).status_code == 404


def test_buyers_cannot_edit_or_delete_others_listings(client, world):
    tok = auth(world["buyer"]["token"])
    assert client.patch(f"/products/{world['pid']}", headers=tok, json={"selling_price": 1}).status_code == 404
    assert client.delete(f"/products/{world['pid']}", headers=tok).status_code == 404
    assert client.post(f"/products/{world['pid']}/media", headers=tok,
                       files={"file": ("x.jpg", jpeg_bytes(), "image/jpeg")}).status_code == 404


def test_seller_cannot_offer_on_own_listing(client, world):
    r = client.post("/offers", headers=auth(world["seller"]["token"]), json={"product_id": world["pid"], "amount": 500})
    assert r.status_code == 400 and r.json()["error"]["code"] == "own_listing"


# ----------------------------------------------------------------------------- offers & transactions
def test_offer_rules_and_privacy(client, api, world):
    b, b2, s = auth(world["buyer"]["token"]), auth(world["buyer2"]["token"]), auth(world["seller"]["token"])
    pid = world["pid"]
    assert client.post("/offers", headers=b, json={"product_id": pid, "amount": 901}).json()["error"]["code"] == "above_asking"
    o1 = client.post("/offers", headers=b, json={"product_id": pid, "amount": 700}).json()
    assert client.post("/offers", headers=b, json={"product_id": pid, "amount": 650}).status_code == 409  # one open offer
    o2 = client.post("/offers", headers=b2, json={"product_id": pid, "amount": 750}).json()
    # Another buyer cannot see or act on someone else's offer.
    assert client.get(f"/offers/{o1['id']}", headers=b2).status_code == 404
    assert client.post(f"/offers/{o1['id']}/withdraw", headers=b2).status_code == 404
    # Another seller cannot see this seller's offers.
    other_seller = api.verified_student("Other Seller")
    assert client.get(f"/offers/{o1['id']}", headers=auth(other_seller["token"])).status_code == 404
    listing = client.get("/offers", params={"role": "seller"}, headers=auth(other_seller["token"])).json()
    assert listing["total"] == 0
    # Counter rules: seller must go above the buyer's offer, not above asking.
    assert client.post(f"/offers/{o1['id']}/counter", headers=s, json={"amount": 650}).status_code == 400
    assert client.post(f"/offers/{o1['id']}/counter", headers=s, json={"amount": 1000}).status_code == 400
    world.update(o1=o1["id"], o2=o2["id"])


def test_duplicate_purchase_prevented(client, world):
    s = auth(world["seller"]["token"])
    r = client.post(f"/offers/{world['o2']}/accept", headers=s)
    assert r.status_code == 200 and r.json()["status"] == "accepted"
    # The listing is reserved, so the other offer cannot also be accepted.
    r = client.post(f"/offers/{world['o1']}/accept", headers=s)
    assert r.status_code == 409 and r.json()["error"]["code"] == "not_available"
    # And nobody can open new offers on it.
    assert client.post("/offers", headers=auth(world["outsider"]["token"]),
                       json={"product_id": world["pid"], "amount": 10}).status_code == 404
    world["tx"] = r.json() if False else client.get(f"/offers/{world['o2']}", headers=s).json()["transaction_id"]


def test_fake_completion_and_amount_tampering_blocked(client, world):
    tx = world["tx"]
    b2, b, s = auth(world["buyer2"]["token"]), auth(world["buyer"]["token"]), auth(world["seller"]["token"])
    # Buyer cannot confirm the seller's handover, and vice versa.
    assert client.post(f"/transactions/{tx}/confirm-handover", headers=b2).status_code == 403
    assert client.post(f"/transactions/{tx}/confirm-receipt", headers=s).status_code == 403
    # Outsiders cannot see the transaction at all.
    assert client.get(f"/transactions/{tx}", headers=b).status_code == 404
    # There is no API to set an amount; unknown fields are rejected.
    assert client.post(f"/transactions/{tx}/complete", headers=b2, json={"agreed_amount": 1}).status_code in (200, 422)
    detail = client.get(f"/transactions/{tx}", headers=b2).json()
    assert detail["agreed_amount"] == 750 and detail["status"] == "handover_pending"
    # A single confirmation never completes the deal.
    assert detail["buyer_confirmed_at"] and not detail["seller_confirmed_at"]
    # Review before completion is refused.
    assert client.post("/reviews", headers=b2, json={"transaction_id": tx, "rating": 1}).status_code == 409
    # After one confirmation, cancellation is no longer allowed — only a dispute.
    r = client.post(f"/transactions/{tx}/cancel", headers=s, json={"reason": "Changed my mind"})
    assert r.status_code == 409
    r = client.post(f"/transactions/{tx}/dispute", headers=s,
                    json={"reason": "fraudulent_buyer", "description": "Buyer claims receipt but never paid me"})
    assert r.status_code == 200 and r.json()["status"] == "disputed"


def test_admin_resolves_dispute_without_touching_amount(client, api, world):
    admin = api.admin_login()
    r = client.post(f"/admin/transactions/{world['tx']}/resolve-dispute", headers=auth(admin),
                    json={"outcome": "cancel", "relist": True, "reason": "Payment never happened; relisting"})
    assert r.status_code == 200 and r.json()["status"] == "cancelled" and r.json()["agreed_amount"] == 750
    assert client.get(f"/products/{world['pid']}", headers=auth(world["buyer"]["token"])).json()["status"] == "approved"


# ----------------------------------------------------------------------------- uploads
def test_invalid_uploads_rejected(client, api, world):
    tok = auth(world["seller"]["token"])
    pid = api.create_listing(world["seller"]["token"], title="Upload Test Item", images=0)
    r = client.post(f"/products/{pid}/media", headers=tok,
                    files={"file": ("evil.jpg", b"<?php system($_GET['x']); ?>", "image/jpeg")})
    assert r.status_code == 415
    r = client.post(f"/products/{pid}/media", headers=tok,
                    files={"file": ("doc.pdf", b"%PDF-1.4 fake", "image/jpeg")})
    assert r.status_code == 415  # PDFs are not product media
    r = client.post(f"/products/{pid}/media", headers=tok,
                    files={"file": ("fake.mp4", b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64, "video/mp4")})
    assert r.status_code == 201  # real MP4 signature accepted as video
    big = b"\xff\xd8\xff" + b"\x00" * (11 * 1024 * 1024)
    r = client.post(f"/products/{pid}/media", headers=tok, files={"file": ("big.jpg", big, "image/jpeg")})
    assert r.status_code == 413
    r = client.post(f"/products/{pid}/media", headers=tok,
                    files={"file": ("broken.jpg", b"\xff\xd8\xff\xe0" + b"garbage" * 50, "image/jpeg")})
    assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_image"
    # Submitting without the minimum photos fails with a clear list of problems.
    r = client.post(f"/products/{pid}/submit", headers=tok)
    assert r.status_code == 400 and "photos" in " ".join(r.json()["error"]["details"])


def test_exif_gps_is_stripped_and_urls_are_signed(client, api, world):
    tok = auth(world["seller"]["token"])
    pid = api.create_listing(world["seller"]["token"], title="Exif Test Item", images=0)
    r = client.post(f"/products/{pid}/media", headers=tok,
                    files={"file": ("gps.jpg", jpeg_bytes(exif_gps=True), "image/jpeg")}, data={"angle": "front"})
    assert r.status_code == 201
    url = r.json()["url"]
    import io

    from PIL import Image

    data = client.get(url).content
    assert not Image.open(io.BytesIO(data)).getexif()  # no EXIF (and so no GPS) survives
    # Tampered or expired signatures are refused.
    assert client.get(url.replace("sig=", "sig=0")).status_code == 403
    expired = url.split("?")[0] + "?exp=1&sig=abc"
    assert client.get(expired).status_code == 403


# ----------------------------------------------------------------------------- messaging
def test_messages_private_and_safety(client, api, world):
    seller = api.verified_student("Chat Seller")
    buyer = api.verified_student("Chat Buyer")
    snoop = api.verified_student("Chat Snoop")
    pid = api.live_listing(seller["token"], title="Engineering Graphics Book", price=200, original=600,
                           category="books")
    conv = client.post("/conversations", headers=auth(buyer["token"]), json={"product_id": pid}).json()["id"]
    r = client.post(f"/conversations/{conv}/messages", headers=auth(buyer["token"]), json={"body": "Is it available?"})
    assert r.status_code == 201
    # Non-participants cannot read or post.
    assert client.get(f"/conversations/{conv}/messages", headers=auth(snoop["token"])).status_code == 404
    assert client.post(f"/conversations/{conv}/messages", headers=auth(snoop["token"]), json={"body": "hi"}).status_code == 404
    # OTP/password requests are blocked; risky content is flagged, not silently dropped.
    r = client.post(f"/conversations/{conv}/messages", headers=auth(seller["token"]),
                    json={"body": "Please send me the OTP you received"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "message_blocked"
    r = client.post(f"/conversations/{conv}/messages", headers=auth(seller["token"]),
                    json={"body": "Pay a token amount first via this link bit.ly/abc"})
    flags = {f["code"] for f in r.json()["flags"]}
    assert {"suspicious_link", "payment_diversion"} <= flags
    msgs = client.get(f"/conversations/{conv}/messages", headers=auth(buyer["token"])).json()["items"]
    assert [m["body"] for m in msgs][-1].startswith("Pay a token")
    # Unread counts and read receipts.
    assert client.get("/conversations", headers=auth(seller["token"])).json()[0]["unread"] >= 1
    # Blocking stops messages and offers both ways.
    client.post("/blocks", headers=auth(buyer["token"]), json={"student_id": seller["id"]})
    r = client.post(f"/conversations/{conv}/messages", headers=auth(seller["token"]), json={"body": "hello?"})
    assert r.status_code == 403
    r = client.post("/offers", headers=auth(buyer["token"]), json={"product_id": pid, "amount": 150})
    assert r.status_code == 403 and r.json()["error"]["code"] == "blocked"
    feed = client.get("/products", params={"q": "Engineering Graphics"}, headers=auth(buyer["token"])).json()
    assert pid not in [p["id"] for p in feed["items"]]  # blocked sellers vanish from the blocker's feed


def test_message_rate_limit(client, api):
    seller = api.verified_student("Spam Target")
    spammer = api.verified_student("Spam Mer")
    pid = api.live_listing(seller["token"], title="Football Nivia Size 5", price=300, original=800,
                           category="sports-equipment")
    conv = client.post("/conversations", headers=auth(spammer["token"]), json={"product_id": pid}).json()["id"]
    codes = [client.post(f"/conversations/{conv}/messages", headers=auth(spammer["token"]),
                         json={"body": f"message number {i}"}).status_code for i in range(22)]
    assert codes[:20] == [201] * 20 and codes[-1] == 429
    # Duplicate spam is caught too (fresh sender).
    other = api.verified_student("Dupe Sender")
    conv2 = client.post("/conversations", headers=auth(other["token"]), json={"product_id": pid}).json()["id"]
    codes = [client.post(f"/conversations/{conv2}/messages", headers=auth(other["token"]),
                         json={"body": "BUY NOW"}).status_code for _ in range(4)]
    assert codes[-1] == 429


# ----------------------------------------------------------------------------- admin boundaries
def test_admin_endpoints_reject_student_tokens(client, world):
    tok = auth(world["buyer"]["token"])
    for method, path in [("get", "/admin/dashboard"), ("get", "/admin/students"), ("get", "/admin/audit-logs"),
                         ("get", "/admin/products/pending"), ("get", "/admin/transactions"),
                         ("post", f"/admin/students/{world['buyer']['id']}/verify")]:
        r = getattr(client, method)(path, headers=tok)
        assert r.status_code == 403 and r.json()["error"]["code"] == "admin_only", path


def test_student_endpoints_reject_admin_tokens(client, api):
    admin = api.admin_login()
    r = client.get("/students/me", headers=auth(admin))
    assert r.status_code == 403 and r.json()["error"]["code"] == "student_only"
    # And students can't sign in to the admin portal with student credentials.
    s = api.verified_student("Wannabe Admin")
    r = client.post("/admin/auth/login", json={"email": s["email"], "password": STUDENT_PASSWORD})
    assert r.status_code == 401


def test_admin_permissions_enforced(client, api, world):
    support = api.admin_login("support@ops.campcart.in")
    r = client.post(f"/admin/products/{world['pid']}/suspend", json={"reason": "testing perms"}, headers=auth(support))
    assert r.status_code == 403 and r.json()["error"]["code"] == "permission_denied"
    assert client.get("/admin/audit-logs", headers=auth(support)).status_code == 403
    assert client.post(f"/admin/students/{world['buyer']['id']}/suspend", json={"reason": "testing perms"},
                       headers=auth(support)).status_code == 403
    mod = api.admin_login("moderator@ops.campcart.in")
    assert client.get("/admin/audit-logs", headers=auth(mod)).status_code == 200
    assert client.post("/admin/admins", headers=auth(mod), json={}).status_code in (403, 422)
    # Negative actions require a reason.
    r = client.post(f"/admin/products/{world['pid']}/reject", json={"reason": ""}, headers=auth(mod))
    assert r.status_code == 422


def test_admin_mfa(client, api):
    import pyotp

    super_tok = api.admin_login()
    r = client.post("/admin/admins", headers=auth(super_tok), json={
        "email": f"{unique('mfa')}@ops.campcart.in", "full_name": "Mfa Admin", "role": "moderator",
        "password": "MfaAdmin123"})
    assert r.status_code == 201
    email = r.json()["email"]
    tok = client.post("/admin/auth/login", json={"email": email, "password": "MfaAdmin123"}).json()["access_token"]
    setup = client.post("/admin/auth/mfa/setup", headers=auth(tok)).json()
    totp = pyotp.TOTP(setup["secret"])
    assert client.post("/admin/auth/mfa/enable", headers=auth(tok), json={"code": totp.now()}).status_code == 200
    r = client.post("/admin/auth/login", json={"email": email, "password": "MfaAdmin123"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "mfa_required"
    r = client.post("/admin/auth/login", json={"email": email, "password": "MfaAdmin123", "otp": "123456"})
    assert r.status_code == 401
    r = client.post("/admin/auth/login", json={"email": email, "password": "MfaAdmin123", "otp": totp.now()})
    assert r.status_code == 200


def test_admin_settings_validation_and_audit(client, api):
    admin = api.admin_login()
    r = client.patch("/admin/settings", headers=auth(admin), json={"values": {"audit.retention_days": 30},
                                                                    "reason": "Trying to purge history"})
    assert r.status_code == 400
    r = client.patch("/admin/settings", headers=auth(admin), json={"values": {"offers.expiry_hours": 72},
                                                                    "reason": "Exam week, slower replies"})
    assert r.status_code == 200
    logs = client.get("/admin/audit-logs", params={"action": "admin.setting_changed"}, headers=auth(admin)).json()
    assert logs["items"][0]["reason"] == "Exam week, slower replies"
    client.patch("/admin/settings", headers=auth(admin), json={"values": {"offers.expiry_hours": 48},
                                                                "reason": "Back to normal"})


def test_conversation_access_for_admins_requires_complaint(client, api):
    seller = api.verified_student("Harass Target")
    buyer = api.verified_student("Harass Er")
    pid = api.live_listing(seller["token"], title="Study Lamp LED", price=250, original=700,
                           category="hostel-essentials")
    conv = client.post("/conversations", headers=auth(buyer["token"]), json={"product_id": pid}).json()["id"]
    msg = client.post(f"/conversations/{conv}/messages", headers=auth(buyer["token"]),
                      json={"body": "you are an idiot, give it cheaper"}).json()
    assert {f["code"] for f in msg["flags"]} == {"abusive_language"}
    admin = api.admin_login()
    r = client.get(f"/admin/conversations/{conv}/messages", params={"reason": "curious"}, headers=auth(admin))
    assert r.status_code == 409  # no complaint, no access
    rep = client.post("/reports", headers=auth(seller["token"]), json={
        "target_type": "message", "target_id": msg["id"], "reason": "harassment",
        "description": "Abusive message in chat about the lamp"})
    assert rep.status_code == 201
    r = client.get(f"/admin/conversations/{conv}/messages", params={"reason": "Investigating harassment report"},
                   headers=auth(admin))
    assert r.status_code == 200 and len(r.json()["messages"]) == 1
    logs = client.get("/admin/audit-logs", params={"action": "admin.viewed_conversation", "entity_id": conv},
                      headers=auth(admin)).json()
    assert logs["total"] == 1
    # Complaint workflow: assign, note, request evidence, resolve.
    cid = rep.json()["complaint_id"]
    me = client.get("/admin/auth/me", headers=auth(admin)).json()
    assert client.post(f"/admin/complaints/{cid}/assign", json={"admin_id": me["id"]}, headers=auth(admin)).json()["status"] == "investigating"
    assert client.post(f"/admin/complaints/{cid}/notes", json={"note": "Message is clearly abusive"}, headers=auth(admin)).status_code == 201
    assert client.post(f"/admin/complaints/{cid}/request-evidence", json={"message": "Any other messages?"}, headers=auth(admin)).json()["status"] == "awaiting_evidence"
    r = client.post(f"/admin/complaints/{cid}/resolve", json={"resolution": "upheld", "reason": "Warned the buyer"},
                    headers=auth(admin))
    assert r.json()["status"] == "resolved"
    mine = client.get("/reports/mine", headers=auth(seller["token"])).json()["items"][0]
    assert mine["status"] == "resolved" and mine["resolution"] == "upheld"
