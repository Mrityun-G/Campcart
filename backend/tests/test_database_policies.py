"""Row Level Security and integrity triggers, exercised directly in PostgreSQL —
i.e. what happens if someone bypasses the API (e.g. calls Supabase PostgREST
with the public anon key or with their own user JWT)."""
from __future__ import annotations

import json
import uuid

import psycopg
import pytest

from tests.conftest import DB_URL, auth

PLAIN_URL = DB_URL.replace("postgresql+psycopg://", "postgresql://")


def as_role(role: str, sub: str | None = None):
    conn = psycopg.connect(PLAIN_URL)
    conn.execute(f"set role {role}")
    if sub:
        conn.execute("select set_config('request.jwt.claims', %s, false)", (json.dumps({"sub": sub, "role": role}),))
    return conn


def owner():
    return psycopg.connect(PLAIN_URL)


@pytest.fixture(scope="module")
def data(api, client):
    seller = api.verified_student("Rls Seller")
    buyer = api.verified_student("Rls Buyer")
    xyz = api.verified_student("Rls Xyz", uni="XYZ")
    live = api.live_listing(seller["token"], title="RLS Live Laptop", price=20000, original=45000, category="laptops")
    draft = api.create_listing(seller["token"], title="RLS Draft Phone", category="mobile-phones")
    offer = client.post("/offers", headers=auth(buyer["token"]), json={"product_id": live, "amount": 18000}).json()
    conv = client.post("/conversations", headers=auth(buyer["token"]), json={"product_id": live}).json()["id"]
    client.post(f"/conversations/{conv}/messages", headers=auth(buyer["token"]), json={"body": "Hello from RLS test"})
    with owner() as c:
        admin_id = c.execute("select id from admin_users where email = 'super@ops.campcart.in'").fetchone()[0]
    return {"seller": seller, "buyer": buyer, "xyz": xyz, "live": live, "draft": draft, "offer": offer["id"],
            "conv": conv, "admin_id": str(admin_id)}


# ----------------------------------------------------------------------------- RLS
def test_anon_sees_only_reference_data(data):
    with as_role("anon") as c:
        assert c.execute("select count(*) from universities").fetchone()[0] >= 2
        assert c.execute("select count(*) from categories").fetchone()[0] == 14
        for table in ("students", "products", "offers", "messages", "transactions", "notifications"):
            assert c.execute(f"select count(*) from {table}").fetchone()[0] == 0, table
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("select * from auth_credentials")


def test_student_sees_only_own_university_approved_listings(data):
    with as_role("authenticated", data["buyer"]["id"]) as c:
        ids = {str(r[0]) for r in c.execute("select id from products")}
        assert data["live"] in ids and data["draft"] not in ids
        unis = {r[0] for r in c.execute("select distinct university_id from products where seller_id <> %s",
                                         (data["buyer"]["id"],))}
        assert len(unis) <= 1
        # Own student row only.
        assert c.execute("select count(*) from students").fetchone()[0] == 1
    with as_role("authenticated", data["xyz"]["id"]) as c:
        ids = {str(r[0]) for r in c.execute("select id from products")}
        assert data["live"] not in ids
    with as_role("authenticated", data["seller"]["id"]) as c:
        ids = {str(r[0]) for r in c.execute("select id from products")}
        assert {data["live"], data["draft"]} <= ids  # seller sees own drafts


def test_offers_messages_private_to_participants(data):
    with as_role("authenticated", data["buyer"]["id"]) as c:
        assert c.execute("select count(*) from offers where id = %s", (data["offer"],)).fetchone()[0] == 1
        assert c.execute("select count(*) from messages where conversation_id = %s", (data["conv"],)).fetchone()[0] == 1
    with as_role("authenticated", data["xyz"]["id"]) as c:
        assert c.execute("select count(*) from offers where id = %s", (data["offer"],)).fetchone()[0] == 0
        assert c.execute("select count(*) from messages where conversation_id = %s", (data["conv"],)).fetchone()[0] == 0
        assert c.execute("select count(*) from offer_history").fetchone()[0] == 0


def test_clients_cannot_write_or_read_audit(data):
    with as_role("authenticated", data["seller"]["id"]) as c:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("update products set status = 'approved' where id = %s", (data["draft"],))
    with as_role("authenticated", data["buyer"]["id"]) as c:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("insert into offers (product_id, buyer_id, seller_id, asking_price, offered_amount, expires_at) "
                      "values (%s, %s, %s, 1, 1, now())", (data["live"], data["buyer"]["id"], data["seller"]["id"]))
    with as_role("authenticated", data["buyer"]["id"]) as c:
        assert c.execute("select count(*) from audit_logs").fetchone()[0] == 0
    with as_role("authenticated", data["admin_id"]) as c:
        assert c.execute("select count(*) from audit_logs").fetchone()[0] > 0


# ----------------------------------------------------------------------------- integrity triggers (even as owner)
def test_listing_approval_requires_admin_context(data):
    with owner() as c:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("update products set status = 'approved' where id = %s", (data["draft"],))
        c.rollback()
        with pytest.raises(psycopg.errors.CheckViolation):
            c.execute("update products set status = 'sold' where id = %s", (data["live"],))
        c.rollback()
        with pytest.raises(psycopg.errors.CheckViolation):
            c.execute("insert into products (seller_id, university_id, category_id, title, description, original_price,"
                      " selling_price, condition, status, ownership_confirmed, defects_disclosed) "
                      "select seller_id, university_id, category_id, 'Sneaky', description, 1, 1, 'good', 'approved', true, true "
                      "from products where id = %s", (data["live"],))


def test_audit_log_is_append_only():
    with owner() as c:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("update audit_logs set action = 'nothing' where id = (select min(id) from audit_logs)")
        c.rollback()
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("delete from audit_logs")
        c.rollback()
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("truncate audit_logs")
        c.rollback()
        with pytest.raises(psycopg.errors.RaiseException):
            c.execute("select purge_audit_logs(30)")  # retention floor is 365 days


def test_transaction_invariants(client, api, data):
    s, b = data["seller"], data["buyer"]
    tx_id = client.post(f"/offers/{data['offer']}/accept", headers=auth(s["token"])).json()["transaction_id"]
    with owner() as c:
        c.execute("select set_config('app.actor_role', 'admin', false)")  # even an admin context can't...
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("update transactions set agreed_amount = 1 where id = %s", (tx_id,))
        c.rollback()
        with pytest.raises(psycopg.errors.CheckViolation):
            c.execute("update transactions set status = 'completed', completed_at = now() where id = %s", (tx_id,))
        c.rollback()
        with pytest.raises(psycopg.errors.CheckViolation):
            c.execute("insert into payment_records (transaction_id, method, amount, status) "
                      "values (%s, 'upi', 18000, 'provider_verified')", (tx_id,))
        c.rollback()
        with pytest.raises(psycopg.errors.CheckViolation):
            c.execute("insert into reviews (transaction_id, reviewer_id, reviewee_id, rating) values (%s, %s, %s, 1)",
                      (tx_id, b["id"], s["id"]))
        c.rollback()
        # A second live transaction for the same product is impossible (double sale).
        offer_id = c.execute("select id from offers where id = %s", (data["offer"],)).fetchone()[0]
        with pytest.raises((psycopg.errors.UniqueViolation, psycopg.errors.CheckViolation)):
            c.execute("insert into transactions (product_id, offer_id, buyer_id, seller_id, university_id, agreed_amount,"
                      " status) select product_id, %s, buyer_id, seller_id, university_id, agreed_amount, 'reserved' "
                      "from transactions where id = %s", (uuid.uuid4(), tx_id))
        c.rollback()
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("delete from offer_history where offer_id = %s", (offer_id,))
