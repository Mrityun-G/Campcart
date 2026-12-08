"""Listings: search, feed, seller lifecycle, media, wishlist, preferences, matches."""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import desc, func, literal_column, or_, select, union, update
from sqlalchemy.orm import Session

from app.core.deps import buyer_student, seller_student, verified_student
from app.core.errors import bad_request, conflict, not_found
from app.core.security import utcnow
from app.db.session import get_db
from app.models import (
    BlockedUser,
    BuyerPreference,
    Category,
    Conversation,
    Offer,
    OfferHistory,
    Product,
    ProductApproval,
    ProductMedia,
    Review,
    Student,
    Transaction,
    Wishlist,
)
from app.routers.common import Page, page_body, paginate, parse_id, parse_ref
from app.schemas import PreferenceIn, ProductIn, ProductPatch
from app.services import storage
from app.services.audit import audit
from app.services.matching import matches_for_buyer
from app.services.notify import notify_admins, notify_student
from app.services.serializers import money, product_cards, product_detail, public_students
from app.services.system_settings import get_setting

router = APIRouter(tags=["products"])

EDITABLE = {"draft", "submitted", "rejected", "changes_requested", "approved", "expired"}
SUBMITTABLE = {"draft", "rejected", "changes_requested", "expired"}
SEARCH_VECTOR = literal_column("products.search_vector")


# ----------------------------------------------------------------------------- helpers
def blocked_ids(viewer_id):
    return select(BlockedUser.blocked_id).where(BlockedUser.blocker_id == viewer_id).union(
        select(BlockedUser.blocker_id).where(BlockedUser.blocked_id == viewer_id)
    )


def live_listings(viewer: Student):
    """Approved, unexpired listings from verified sellers of the viewer's university."""
    now = utcnow()
    return (
        select(Product)
        .join(Student, Student.id == Product.seller_id)
        .where(
            Product.university_id == viewer.university_id,
            Product.status == "approved",
            Product.deleted_at.is_(None),
            or_(Product.expires_at.is_(None), Product.expires_at > now),
            Student.status == "verified",
            Product.seller_id != viewer.id,
            Product.seller_id.not_in(blocked_ids(viewer.id)),
        )
    )


def get_visible_product(db: Session, product_id: str, viewer: Student) -> Product:
    p = db.get(Product, parse_id(product_id, "Product"))
    if p is None or p.deleted_at is not None:
        raise not_found("Product")
    if p.seller_id == viewer.id:
        return p
    if p.university_id != viewer.university_id or p.status not in ("approved", "reserved", "sold"):
        raise not_found("Product")
    if p.seller.status != "verified":
        involved = db.scalar(
            select(func.count()).select_from(Offer).where(Offer.product_id == p.id, Offer.buyer_id == viewer.id)
        )
        if not involved:
            raise not_found("Product")
    return p


def own_product(db: Session, product_id: str, seller: Student, *, lock: bool = False) -> Product:
    q = select(Product).where(Product.id == parse_id(product_id, "Product"))
    if lock:
        q = q.with_for_update(of=Product)
    p = db.scalars(q).unique().one_or_none()
    if p is None or p.seller_id != seller.id or p.deleted_at is not None:
        raise not_found("Product")
    return p


def _escape_like(s: str) -> str:
    return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _category(db: Session, category_id: str) -> Category:
    c = db.get(Category, parse_ref(category_id, "category_id"))
    if c is None or not c.is_active:
        raise bad_request("invalid_category", "Choose a valid category")
    return c


# ----------------------------------------------------------------------------- search & feed
@router.get("/products")
def search_products(
    page: Page = Depends(),
    q: str | None = Query(None, max_length=80),
    category: str | None = Query(None, max_length=48),
    brand: str | None = Query(None, max_length=60),
    min_price: Decimal | None = Query(None, ge=0),
    max_price: Decimal | None = Query(None, gt=0),
    condition: list[Literal["brand_new", "like_new", "good", "fair", "for_parts"]] = Query(default=[]),
    department_id: str | None = None,
    academic_year: int | None = Query(None, ge=1, le=8),
    recent_days: int | None = Query(None, ge=1, le=365),
    min_seller_rating: float | None = Query(None, ge=1, le=5),
    sort: Literal["relevance", "newest", "price_asc", "price_desc", "discount", "rating"] = "newest",
    viewer: Student = Depends(buyer_student),
    db: Session = Depends(get_db),
):
    stmt = live_listings(viewer)
    rank = None
    if q and q.strip():
        term = q.strip()
        ts = func.plainto_tsquery("simple", term)
        like = f"%{_escape_like(term)}%"
        stmt = stmt.where(
            or_(SEARCH_VECTOR.op("@@")(ts), Product.title.ilike(like, escape="\\"),
                Product.brand.ilike(like, escape="\\"), Product.model.ilike(like, escape="\\"))
        )
        rank = func.ts_rank(SEARCH_VECTOR, ts)
    if category:
        stmt = stmt.join(Category, Category.id == Product.category_id).where(Category.slug == category)
    if brand:
        stmt = stmt.where(Product.brand.ilike(_escape_like(brand.strip()), escape="\\"))
    if min_price is not None:
        stmt = stmt.where(Product.selling_price >= min_price)
    if max_price is not None:
        stmt = stmt.where(Product.selling_price <= max_price)
    if condition:
        stmt = stmt.where(Product.condition.in_(condition))
    if department_id:
        stmt = stmt.where(Student.department_id == parse_ref(department_id, "department_id"))
    if academic_year:
        stmt = stmt.where(Student.academic_year == academic_year)
    if recent_days:
        stmt = stmt.where(Product.approved_at >= utcnow() - timedelta(days=recent_days))
    ratings = (
        select(Review.reviewee_id.label("sid"), func.avg(Review.rating).label("avg"))
        .where(Review.is_hidden.is_(False)).group_by(Review.reviewee_id).subquery()
    )
    if min_seller_rating:
        stmt = stmt.where(Product.seller_id.in_(select(ratings.c.sid).where(ratings.c.avg >= min_seller_rating)))

    if sort == "relevance" and rank is not None:
        stmt = stmt.order_by(desc(rank), Product.approved_at.desc())
    elif sort == "price_asc":
        stmt = stmt.order_by(Product.selling_price.asc(), Product.id)
    elif sort == "price_desc":
        stmt = stmt.order_by(Product.selling_price.desc(), Product.id)
    elif sort == "discount":
        stmt = stmt.order_by(desc((Product.original_price - Product.selling_price) / Product.original_price), Product.id)
    elif sort == "rating":
        stmt = stmt.outerjoin(ratings, ratings.c.sid == Product.seller_id).order_by(
            ratings.c.avg.desc().nulls_last(), Product.approved_at.desc())
    else:
        stmt = stmt.order_by(Product.approved_at.desc(), Product.id)

    rows, total = paginate(db, stmt, page)
    return page_body(product_cards(db, rows, viewer), total, page)


@router.get("/feed/home")
def home_feed(viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    base = live_listings(viewer)
    week = utcnow() - timedelta(days=7)
    recent = db.scalars(base.order_by(Product.approved_at.desc()).limit(10)).unique().all()

    wish_7d = select(func.count()).select_from(Wishlist).where(
        Wishlist.product_id == Product.id, Wishlist.created_at >= week).scalar_subquery()
    offers_7d = select(func.count()).select_from(Offer).where(
        Offer.product_id == Product.id, Offer.created_at >= week).scalar_subquery()
    trending = db.scalars(
        base.order_by(desc(wish_7d * 2 + offers_7d * 3 + Product.view_count / 10.0), Product.approved_at.desc()).limit(10)
    ).unique().all()

    deals = db.scalars(
        base.where(Product.original_price > Product.selling_price)
        .order_by(desc((Product.original_price - Product.selling_price) / Product.original_price))
        .limit(10)
    ).unique().all()

    # Recommendations: categories the buyer has shown interest in.
    interest = union(
        select(Product.category_id).join(Wishlist, Wishlist.product_id == Product.id).where(Wishlist.student_id == viewer.id),
        select(Product.category_id).join(Offer, Offer.product_id == Product.id).where(Offer.buyer_id == viewer.id),
        select(BuyerPreference.category_id).where(BuyerPreference.buyer_id == viewer.id,
                                                  BuyerPreference.category_id.is_not(None)),
    )
    recommended = db.scalars(
        base.where(Product.category_id.in_(interest)).order_by(Product.approved_at.desc()).limit(10)
    ).unique().all()

    matches = matches_for_buyer(db, viewer, limit=10)

    # Verified sellers with live listings, ranked by completed sales then rating.
    sales = (
        select(Transaction.seller_id.label("sid"), func.count().label("n"))
        .where(Transaction.status == "completed", Transaction.university_id == viewer.university_id)
        .group_by(Transaction.seller_id).subquery()
    )
    live_sellers = select(Product.seller_id).where(
        Product.university_id == viewer.university_id, Product.status == "approved", Product.deleted_at.is_(None))
    sellers = db.scalars(
        select(Student)
        .outerjoin(sales, sales.c.sid == Student.id)
        .where(Student.university_id == viewer.university_id, Student.status == "verified",
               Student.id != viewer.id, Student.id.in_(live_sellers))
        .order_by(func.coalesce(sales.c.n, 0).desc(), Student.verified_at.asc())
        .limit(8)
    ).unique().all()

    everything = {p.id: p for p in [*recent, *trending, *deals, *recommended, *[m.product for m in matches]]}
    cards = {c["id"]: c for c in product_cards(db, list(everything.values()), viewer)}
    pick = lambda items: [cards[str(p.id)] for p in items]  # noqa: E731
    cats = db.scalars(select(Category).where(Category.is_active.is_(True)).order_by(Category.sort_order)).all()
    seller_profiles = public_students(db, sellers)
    return {
        "categories": [{"id": str(c.id), "slug": c.slug, "name": c.name, "icon": c.icon} for c in cats],
        "recent": pick(recent),
        "trending": pick(trending),
        "deals": pick(deals),
        "recommended": pick(recommended),
        "near_budget": [
            {**cards[str(m.product.id)], "match": _match_info(m)} for m in matches
        ],
        "verified_sellers": [seller_profiles[s.id] for s in sellers],
        "has_preferences": db.scalar(select(func.count()).select_from(BuyerPreference).where(
            BuyerPreference.buyer_id == viewer.id, BuyerPreference.is_active.is_(True))) > 0,
    }


def _match_info(m) -> dict:
    return {
        "score": m.score,
        "budget_fit": m.budget_fit,
        "price_difference": money(m.price_difference),
        "condition_match": m.condition_match,
        "keyword_match": m.keyword_match,
        "preference_id": str(m.preference.id),
        "max_budget": money(m.preference.max_budget),
    }


@router.get("/matches")
def my_matches(viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    matches = matches_for_buyer(db, viewer, limit=60)
    cards = {c["id"]: c for c in product_cards(db, [m.product for m in matches], viewer)}
    return [{**cards[str(m.product.id)], "match": _match_info(m)} for m in matches]


# ----------------------------------------------------------------------------- detail
@router.get("/products/{product_id}")
def get_product(product_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    p = get_visible_product(db, product_id, viewer)
    if p.seller_id != viewer.id:
        db.execute(update(Product).where(Product.id == p.id).values(view_count=Product.view_count + 1))
        db.commit()
    detail = product_detail(db, p, viewer)
    open_offer = db.scalar(
        select(Offer.id).where(Offer.product_id == p.id, Offer.buyer_id == viewer.id,
                               Offer.status.in_(["pending", "countered", "accepted"]))
        .order_by(Offer.created_at.desc()).limit(1)
    )
    conv = db.scalar(select(Conversation.id).where(Conversation.product_id == p.id, Conversation.buyer_id == viewer.id))
    detail["viewer"] = {
        "is_owner": p.seller_id == viewer.id,
        "open_offer_id": str(open_offer) if open_offer else None,
        "conversation_id": str(conv) if conv else None,
        "can_offer": p.seller_id != viewer.id and p.status == "approved" and "buyer" in viewer.role_set and not open_offer,
    }
    return detail


@router.get("/products/{product_id}/media")
def get_product_media(product_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    p = get_visible_product(db, product_id, viewer)
    return product_detail(db, p, viewer)["media"]


# ----------------------------------------------------------------------------- seller lifecycle
@router.get("/products-mine")
def my_products(
    page: Page = Depends(),
    status: str | None = Query(None, pattern=r"^[a-z_,]+$"),
    seller: Student = Depends(seller_student),
    db: Session = Depends(get_db),
):
    stmt = select(Product).where(Product.seller_id == seller.id, Product.deleted_at.is_(None))
    if status:
        stmt = stmt.where(Product.status.in_(status.split(",")))
    stmt = stmt.order_by(Product.updated_at.desc())
    rows, total = paginate(db, stmt, page)
    counts = dict(
        db.execute(
            select(Product.status, func.count()).where(Product.seller_id == seller.id, Product.deleted_at.is_(None))
            .group_by(Product.status)
        ).all()
    )
    open_offers = dict(
        db.execute(
            select(Offer.product_id, func.count()).where(
                Offer.seller_id == seller.id, Offer.status.in_(["pending", "countered"]))
            .group_by(Offer.product_id)
        ).all()
    )
    items = []
    for card, p in zip(product_cards(db, rows, seller), rows, strict=True):
        items.append({**card, "review_note": p.review_note, "open_offers": open_offers.get(p.id, 0),
                      "updated_at": p.updated_at, "view_count": p.view_count})
    return {**page_body(items, total, page), "counts": counts}


@router.post("/products", status_code=201)
def create_product(body: ProductIn, seller: Student = Depends(seller_student), db: Session = Depends(get_db)):
    cat = _category(db, body.category_id)
    data = body.model_dump(exclude={"category_id"})
    p = Product(seller_id=seller.id, university_id=seller.university_id, category_id=cat.id, status="draft", **data)
    db.add(p)
    db.flush()
    audit(db, actor_role="student", actor_id=seller.id, action="product.created", entity_type="product",
          entity_id=p.id, university_id=seller.university_id)
    db.commit()
    db.refresh(p)
    return product_detail(db, p, seller)


@router.get("/products/{product_id}/edit")
def get_own_product(product_id: str, seller: Student = Depends(seller_student), db: Session = Depends(get_db)):
    p = own_product(db, product_id, seller)
    detail = product_detail(db, p, seller)
    history = db.scalars(select(ProductApproval).where(ProductApproval.product_id == p.id)
                         .order_by(ProductApproval.created_at)).all()
    detail["approval_history"] = [
        {"action": h.action, "actor_role": h.actor_role, "reason": h.reason, "from_status": h.from_status,
         "to_status": h.to_status, "created_at": h.created_at}
        for h in history
    ]
    return detail


@router.patch("/products/{product_id}")
def update_product(product_id: str, body: ProductPatch, seller: Student = Depends(seller_student),
                   db: Session = Depends(get_db)):
    p = own_product(db, product_id, seller, lock=True)
    if p.status == "under_review":
        raise conflict("under_review", "An administrator is reviewing this listing. Try again after the review.")
    if p.status not in EDITABLE:
        raise conflict("not_editable", f"A {p.status.replace('_', ' ')} listing cannot be edited")
    changes = body.model_dump(exclude_unset=True)
    if "category_id" in changes:
        changes["category_id"] = _category(db, changes["category_id"]).id
    for flag in ("ownership_confirmed", "defects_disclosed"):
        if changes.get(flag) is False and getattr(p, flag):
            raise bad_request("attestation_required", "Attestations cannot be withdrawn once given")
    if changes.get("description") is None:
        changes.pop("description", None)
    if changes.get("title") is None:
        changes.pop("title", None)
    changed = {k for k, v in changes.items() if getattr(p, k) != v}
    if not changed:
        return product_detail(db, p, seller)
    price_drop_only = changed <= {"selling_price", "is_negotiable"} and (
        "selling_price" not in changed or changes["selling_price"] < p.selling_price)
    for k in changed:
        setattr(p, k, changes[k])
    if p.status == "approved" and not price_drop_only:
        # Material change to a live listing: it goes back for review.
        p.status, p.submitted_at, p.review_note = "submitted", utcnow(), None
        db.add(ProductApproval(product_id=p.id, actor_id=seller.id, actor_role="seller", action="resubmitted",
                               from_status="approved", to_status="submitted", reason="Edited after approval"))
        notify_admins(db, "product.submitted", "Edited listing needs review",
                      f"{p.title} was edited and needs re-approval.", university_id=p.university_id,
                      entity_type="product", entity_id=p.id)
    audit(db, actor_role="student", actor_id=seller.id, action="product.edited", entity_type="product",
          entity_id=p.id, university_id=p.university_id, metadata={"fields": sorted(changed)})
    db.commit()
    db.refresh(p)
    return product_detail(db, p, seller)


@router.post("/products/{product_id}/submit")
def submit_product(product_id: str, seller: Student = Depends(seller_student), db: Session = Depends(get_db)):
    p = own_product(db, product_id, seller, lock=True)
    if p.status not in SUBMITTABLE:
        raise conflict("not_submittable", f"A {p.status.replace('_', ' ')} listing cannot be submitted")
    problems = []
    if not p.ownership_confirmed:
        problems.append("Confirm that you own this item or are authorised to sell it")
    if not p.defects_disclosed:
        problems.append("Confirm that you have disclosed all known defects")
    images = sum(1 for m in p.media if m.kind == "image")
    min_images = int(get_setting(db, "listings.min_images"))
    if images < min_images:
        problems.append(f"Add at least {min_images} photos (you have {images})")
    if problems:
        raise bad_request("listing_incomplete", "This listing isn't ready to submit", problems)
    previous = p.status
    p.status, p.submitted_at, p.review_note = "submitted", utcnow(), None
    action = "submitted" if previous == "draft" else "resubmitted"
    db.add(ProductApproval(product_id=p.id, actor_id=seller.id, actor_role="seller", action=action,
                           from_status=previous, to_status="submitted"))
    audit(db, actor_role="student", actor_id=seller.id, action=f"product.{action}", entity_type="product",
          entity_id=p.id, university_id=p.university_id)
    notify_admins(db, "product.submitted", "New listing to review",
                  f"{seller.full_name} submitted “{p.title}” for ₹{p.selling_price:,.0f}.",
                  university_id=p.university_id, entity_type="product", entity_id=p.id)
    db.commit()
    db.refresh(p)
    return product_detail(db, p, seller)


@router.delete("/products/{product_id}")
def archive_product(product_id: str, seller: Student = Depends(seller_student), db: Session = Depends(get_db)):
    p = own_product(db, product_id, seller, lock=True)
    if p.status in ("reserved", "sold"):
        raise conflict("has_transaction", "Listings with a reserved or completed deal cannot be removed")
    open_offers = db.scalars(select(Offer).where(Offer.product_id == p.id,
                                                 Offer.status.in_(["pending", "countered"]))).unique().all()
    for o in open_offers:
        o.status, o.closed_reason = "rejected", "The seller removed this listing"
        db.add(OfferHistory(offer_id=o.id, actor_id=seller.id, actor_role="seller", action="rejected",
                            amount=o.current_amount, note="Listing removed"))
        notify_student(db, o.buyer_id, "offer.rejected", "Listing removed",
                       f"{p.title} was removed by the seller, so your offer was closed.", entity_type="offer",
                       entity_id=o.id)
    p.status, p.deleted_at = "archived", utcnow()
    audit(db, actor_role="student", actor_id=seller.id, action="product.archived", entity_type="product",
          entity_id=p.id, university_id=p.university_id)
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------- media
@router.post("/products/{product_id}/media", status_code=201)
async def upload_media(
    product_id: str,
    file: UploadFile = File(...),
    angle: Literal["front", "back", "side", "closeup", "damage", "accessories", "packaging", "demo", "working",
                   "defects", "testing", "other"] = Form("other"),
    seller: Student = Depends(seller_student),
    db: Session = Depends(get_db),
):
    p = own_product(db, product_id, seller)
    if p.status not in EDITABLE:
        raise conflict("not_editable", f"Media cannot be changed on a {p.status.replace('_', ' ')} listing")
    images = sum(1 for m in p.media if m.kind == "image")
    videos = sum(1 for m in p.media if m.kind == "video")
    max_img_mb, max_vid_mb = int(get_setting(db, "media.max_image_mb")), int(get_setting(db, "media.max_video_mb"))
    max_images, max_videos = int(get_setting(db, "listings.max_images")), int(get_setting(db, "listings.max_videos"))
    # Peek at the declared type only to choose the size limit; the real type is sniffed from bytes.
    is_video_hint = (file.content_type or "").startswith("video/")
    allow = storage.VIDEO_MIMES if is_video_hint else storage.IMAGE_MIMES
    limit_mb = max_vid_mb if is_video_hint else max_img_mb
    if is_video_hint and videos >= max_videos:
        raise conflict("too_many_videos", f"A listing can have at most {max_videos} videos")
    if not is_video_hint and images >= max_images:
        raise conflict("too_many_images", f"A listing can have at most {max_images} photos")
    obj = await storage.store_upload(file, bucket="product-media", prefix=f"{p.university_id}/{p.id}", allow=allow,
                                     max_bytes=limit_mb * 1024 * 1024, thumb_dim=480)
    m = ProductMedia(product_id=p.id, kind=obj.kind, angle=angle, storage_path=obj.path, thumb_path=obj.thumb_path,
                     mime_type=obj.mime_type, size_bytes=obj.size_bytes, width=obj.width, height=obj.height,
                     sha256=obj.sha256, sort_order=images + videos, uploaded_by=seller.id)
    db.add(m)
    if p.status == "approved":
        p.status, p.submitted_at = "submitted", utcnow()
        db.add(ProductApproval(product_id=p.id, actor_id=seller.id, actor_role="seller", action="resubmitted",
                               from_status="approved", to_status="submitted", reason="Media changed after approval"))
    audit(db, actor_role="student", actor_id=seller.id, action="product.media_uploaded", entity_type="product",
          entity_id=p.id, metadata={"kind": obj.kind, "angle": angle, "bytes": obj.size_bytes})
    db.commit()
    urls = storage.signed_urls("product-media", [m.storage_path, m.thumb_path])
    return {"id": str(m.id), "kind": m.kind, "angle": m.angle, "mime_type": m.mime_type,
            "url": urls.get(m.storage_path), "thumb_url": urls.get(m.thumb_path) if m.thumb_path else None,
            "width": m.width, "height": m.height, "size_bytes": m.size_bytes}


@router.delete("/products/{product_id}/media/{media_id}")
def delete_media(product_id: str, media_id: str, seller: Student = Depends(seller_student), db: Session = Depends(get_db)):
    p = own_product(db, product_id, seller)
    if p.status not in EDITABLE - {"approved"}:
        raise conflict("not_editable", "Media can only be removed while the listing is not live")
    m = db.get(ProductMedia, parse_id(media_id, "Media"))
    if m is None or m.product_id != p.id or m.deleted_at is not None:
        raise not_found("Media")
    m.deleted_at = utcnow()  # soft delete: originals are retained for dispute evidence
    audit(db, actor_role="student", actor_id=seller.id, action="product.media_removed", entity_type="product",
          entity_id=p.id, metadata={"media_id": str(m.id)})
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------- wishlist
@router.get("/wishlist")
def wishlist(viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Product).join(Wishlist, Wishlist.product_id == Product.id)
        .where(Wishlist.student_id == viewer.id, Product.deleted_at.is_(None),
               Product.university_id == viewer.university_id)
        .order_by(Wishlist.created_at.desc())
    ).unique().all()
    return product_cards(db, list(rows), viewer)


@router.put("/wishlist/{product_id}")
def add_wishlist(product_id: str, viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    p = get_visible_product(db, product_id, viewer)
    if p.seller_id == viewer.id:
        raise bad_request("own_listing", "You cannot wishlist your own listing")
    if db.get(Wishlist, (viewer.id, p.id)) is None:
        db.add(Wishlist(student_id=viewer.id, product_id=p.id))
        notify_student(db, p.seller_id, "product.interest", "Someone saved your listing",
                       f"A buyer added {p.title} to their wishlist.", entity_type="product", entity_id=p.id)
        db.commit()
    return {"ok": True, "wishlisted": True}


@router.delete("/wishlist/{product_id}")
def remove_wishlist(product_id: str, viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    w = db.get(Wishlist, (viewer.id, parse_id(product_id, "Product")))
    if w:
        db.delete(w)
        db.commit()
    return {"ok": True, "wishlisted": False}


# ----------------------------------------------------------------------------- buyer preferences
def _pref_out(p: BuyerPreference) -> dict:
    return {
        "id": str(p.id),
        "category": {"id": str(p.category.id), "slug": p.category.slug, "name": p.category.name} if p.category else None,
        "keywords": p.keywords,
        "min_budget": money(p.min_budget),
        "max_budget": money(p.max_budget),
        "conditions": p.conditions,
        "notify": p.notify,
        "is_active": p.is_active,
        "created_at": p.created_at,
    }


@router.get("/preferences")
def list_preferences(viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    rows = db.scalars(select(BuyerPreference).where(BuyerPreference.buyer_id == viewer.id, BuyerPreference.is_active.is_(True))
                      .order_by(BuyerPreference.created_at.desc())).all()
    return [_pref_out(p) for p in rows]


@router.post("/preferences", status_code=201)
def create_preference(body: PreferenceIn, viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    count = db.scalar(select(func.count()).select_from(BuyerPreference).where(
        BuyerPreference.buyer_id == viewer.id, BuyerPreference.is_active.is_(True)))
    if count >= 10:
        raise conflict("too_many_preferences", "You can save up to 10 wishes. Remove one first.")
    cat_id = _category(db, body.category_id).id if body.category_id else None
    p = BuyerPreference(buyer_id=viewer.id, category_id=cat_id, keywords=body.keywords, min_budget=body.min_budget,
                        max_budget=body.max_budget, conditions=list(body.conditions), notify=body.notify)
    db.add(p)
    db.commit()
    db.refresh(p)
    return _pref_out(p)


@router.put("/preferences/{pref_id}")
def update_preference(pref_id: str, body: PreferenceIn, viewer: Student = Depends(buyer_student),
                      db: Session = Depends(get_db)):
    p = db.get(BuyerPreference, parse_id(pref_id, "Preference"))
    if p is None or p.buyer_id != viewer.id or not p.is_active:
        raise not_found("Preference")
    p.category_id = _category(db, body.category_id).id if body.category_id else None
    p.keywords, p.min_budget, p.max_budget = body.keywords, body.min_budget, body.max_budget
    p.conditions, p.notify = list(body.conditions), body.notify
    db.commit()
    db.refresh(p)
    return _pref_out(p)


@router.delete("/preferences/{pref_id}")
def delete_preference(pref_id: str, viewer: Student = Depends(buyer_student), db: Session = Depends(get_db)):
    p = db.get(BuyerPreference, parse_id(pref_id, "Preference"))
    if p is None or p.buyer_id != viewer.id:
        raise not_found("Preference")
    p.is_active = False
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------- seller dashboard
@router.get("/seller/overview")
def seller_overview(seller: Student = Depends(seller_student), db: Session = Depends(get_db)):
    by_status = dict(db.execute(
        select(Product.status, func.count()).where(Product.seller_id == seller.id, Product.deleted_at.is_(None))
        .group_by(Product.status)).all())
    offers_total = db.scalar(select(func.count()).select_from(Offer).where(Offer.seller_id == seller.id))
    awaiting_me = db.scalar(select(func.count()).select_from(Offer).where(
        Offer.seller_id == seller.id, Offer.status == "pending"))
    negotiating = db.scalar(select(func.count()).select_from(Offer).where(
        Offer.seller_id == seller.id, Offer.status.in_(["pending", "countered"])))
    tx_counts = dict(db.execute(select(Transaction.status, func.count()).where(Transaction.seller_id == seller.id)
                                .group_by(Transaction.status)).all())
    total_value = db.scalar(select(func.coalesce(func.sum(Transaction.agreed_amount), 0)).where(
        Transaction.seller_id == seller.id, Transaction.status == "completed"))
    live_states = ("reserved", "awaiting_confirmation", "exchange_scheduled", "handover_pending", "disputed")
    return {
        "total_listings": sum(by_status.values()),
        "active": by_status.get("approved", 0),
        "awaiting_approval": by_status.get("submitted", 0) + by_status.get("under_review", 0),
        "rejected": by_status.get("rejected", 0) + by_status.get("changes_requested", 0),
        "drafts": by_status.get("draft", 0),
        "reserved": by_status.get("reserved", 0),
        "sold": by_status.get("sold", 0),
        "by_status": by_status,
        "offers_received": offers_total,
        "offers_awaiting_response": awaiting_me,
        "pending_negotiations": negotiating,
        "confirmed_deals": sum(tx_counts.get(s, 0) for s in live_states),
        "completed_sales": tx_counts.get("completed", 0),
        "total_sale_value": money(total_value),
        "currency": "INR",
    }


@router.get("/seller/sales")
def seller_sales(page: Page = Depends(), seller: Student = Depends(seller_student), db: Session = Depends(get_db)):
    stmt = select(Transaction).where(Transaction.seller_id == seller.id, Transaction.status == "completed") \
        .order_by(Transaction.completed_at.desc())
    rows, total = paginate(db, stmt, page)
    month = func.date_trunc("month", Transaction.completed_at)
    monthly = db.execute(
        select(month, func.count(), func.sum(Transaction.agreed_amount))
        .where(Transaction.seller_id == seller.id, Transaction.status == "completed")
        .group_by(month).order_by(month.desc()).limit(12)
    ).all()
    items = [
        {"transaction_id": str(t.id), "product_title": t.product.title, "amount": money(t.agreed_amount),
         "payment_method": t.payment_method, "buyer": t.buyer.full_name, "completed_at": t.completed_at}
        for t in rows
    ]
    return {
        **page_body(items, total, page),
        "monthly": [{"month": m, "count": c, "total": money(s)} for m, c, s in monthly],
        "note": "Amounts are what buyers and you confirmed were settled offline. CampCart does not process payments.",
    }
