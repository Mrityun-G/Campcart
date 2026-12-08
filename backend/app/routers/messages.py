"""Product-specific buyer↔seller conversations."""
from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.deps import verified_student
from app.core.errors import ApiError, bad_request, conflict, forbidden, not_found
from app.core.security import utcnow
from app.db.session import get_db
from app.models import Conversation, ConversationParticipant, Message, Student
from app.routers.common import parse_id
from app.routers.offers import ensure_conversation
from app.routers.products import get_visible_product
from app.routers.students import blocked_between
from app.schemas import MessageIn, StartConversationIn
from app.services import storage
from app.services.audit import audit
from app.services.notify import notify_student
from app.services.safety import FLAG_LABELS, sanitize_text, screen_message
from app.services.serializers import _thumbs, public_students
from app.services.system_settings import get_setting

router = APIRouter(prefix="/conversations", tags=["messages"])


def load_conversation(db: Session, conv_id: str, viewer: Student) -> Conversation:
    conv = db.get(Conversation, parse_id(conv_id, "Conversation"))
    if conv is None or viewer.id not in (conv.buyer_id, conv.seller_id):
        raise not_found("Conversation")
    return conv


def _message_out(m: Message, viewer_id, urls: dict) -> dict:
    return {
        "id": str(m.id),
        "sender_id": str(m.sender_id),
        "mine": m.sender_id == viewer_id,
        "body": m.body,
        "image_url": urls.get(m.image_path) if m.image_path else None,
        "flags": [{"code": f, "label": FLAG_LABELS.get(f, f)} for f in (m.flag_reasons or [])],
        "created_at": m.created_at,
    }


def _check_rate(db: Session, sender: Student, body: str | None) -> None:
    now = utcnow()
    per_min = int(get_setting(db, "messages.per_minute"))
    per_day = int(get_setting(db, "messages.per_day"))
    last_min = db.scalar(select(func.count()).select_from(Message).where(
        Message.sender_id == sender.id, Message.created_at > now - timedelta(minutes=1)))
    if last_min >= per_min:
        raise ApiError(429, "rate_limited", "You're sending messages too quickly. Wait a moment.")
    last_day = db.scalar(select(func.count()).select_from(Message).where(
        Message.sender_id == sender.id, Message.created_at > now - timedelta(days=1)))
    if last_day >= per_day:
        raise ApiError(429, "rate_limited", "Daily message limit reached. Try again tomorrow.")
    if body:
        dupes = db.scalar(select(func.count()).select_from(Message).where(
            Message.sender_id == sender.id, Message.body == body, Message.created_at > now - timedelta(minutes=10)))
        if dupes >= 3:
            raise ApiError(429, "duplicate_message", "Please don't send the same message repeatedly.")


@router.get("")
def list_conversations(viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    convs = db.scalars(
        select(Conversation).where(or_(Conversation.buyer_id == viewer.id, Conversation.seller_id == viewer.id))
        .order_by(func.coalesce(Conversation.last_message_at, Conversation.created_at).desc()).limit(100)
    ).unique().all()
    if not convs:
        return []
    ids = [c.id for c in convs]
    reads = dict(db.execute(select(ConversationParticipant.conversation_id, ConversationParticipant.last_read_at)
                            .where(ConversationParticipant.student_id == viewer.id,
                                   ConversationParticipant.conversation_id.in_(ids))).all())
    last_msgs = {}
    for m in db.scalars(
        select(Message).distinct(Message.conversation_id)
        .where(Message.conversation_id.in_(ids), Message.deleted_at.is_(None))
        .order_by(Message.conversation_id, Message.created_at.desc())
    ):
        last_msgs[m.conversation_id] = m
    unread = dict(db.execute(
        select(Message.conversation_id, func.count())
        .join(ConversationParticipant, and_(ConversationParticipant.conversation_id == Message.conversation_id,
                                            ConversationParticipant.student_id == viewer.id))
        .where(Message.conversation_id.in_(ids), Message.sender_id != viewer.id, Message.deleted_at.is_(None),
               or_(ConversationParticipant.last_read_at.is_(None), Message.created_at > ConversationParticipant.last_read_at))
        .group_by(Message.conversation_id)
    ).all())
    thumbs = _thumbs(c.product for c in convs)
    people = public_students(db, [s for c in convs for s in (c.buyer, c.seller)])
    out = []
    for c in convs:
        other = c.seller_id if viewer.id == c.buyer_id else c.buyer_id
        lm = last_msgs.get(c.id)
        out.append({
            "id": str(c.id),
            "product": {"id": str(c.product_id), "title": c.product.title, "status": c.product.status,
                        "thumb_url": thumbs.get(c.product_id), "selling_price": float(c.product.selling_price)},
            "other": people[other],
            "my_role": "buyer" if viewer.id == c.buyer_id else "seller",
            "last_message": {"body": lm.body if lm.body else "📷 Photo", "mine": lm.sender_id == viewer.id,
                             "created_at": lm.created_at} if lm else None,
            "unread": unread.get(c.id, 0),
            "is_locked": c.is_locked,
            "last_read_at": reads.get(c.id),
        })
    return out


@router.get("/unread-count")
def unread_count(viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    n = db.scalar(
        select(func.count()).select_from(Message)
        .join(ConversationParticipant, and_(ConversationParticipant.conversation_id == Message.conversation_id,
                                            ConversationParticipant.student_id == viewer.id))
        .where(Message.sender_id != viewer.id, Message.deleted_at.is_(None),
               or_(ConversationParticipant.last_read_at.is_(None), Message.created_at > ConversationParticipant.last_read_at))
    )
    return {"unread": n}


@router.post("", status_code=201)
def start_conversation(body: StartConversationIn, viewer: Student = Depends(verified_student),
                       db: Session = Depends(get_db)):
    product = get_visible_product(db, body.product_id, viewer)
    if product.seller_id == viewer.id:
        raise bad_request("own_listing", "This is your own listing")
    if blocked_between(db, viewer.id, product.seller_id):
        raise forbidden("You can't message this user", "blocked")
    conv = ensure_conversation(db, product, viewer.id, product.seller_id)
    db.commit()
    return {"id": str(conv.id)}


@router.get("/{conv_id}")
def get_conversation(conv_id: str, viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    c = load_conversation(db, conv_id, viewer)
    other = c.seller if viewer.id == c.buyer_id else c.buyer
    thumbs = _thumbs([c.product])
    return {
        "id": str(c.id),
        "product": {"id": str(c.product_id), "title": c.product.title, "status": c.product.status,
                    "thumb_url": thumbs.get(c.product_id), "selling_price": float(c.product.selling_price)},
        "other": public_students(db, [other])[other.id],
        "my_role": "buyer" if viewer.id == c.buyer_id else "seller",
        "is_locked": c.is_locked,
        "blocked": blocked_between(db, c.buyer_id, c.seller_id),
        "safety_tips": [
            "Meet in a busy, public spot on campus.",
            "Inspect the item before paying.",
            "Never share OTPs, PINs or passwords.",
            "Check payments in your own bank/UPI app — not screenshots.",
        ],
    }


@router.get("/{conv_id}/messages")
def list_messages(conv_id: str, before: datetime | None = None, after: datetime | None = None,
                  limit: int = Query(40, ge=1, le=100), viewer: Student = Depends(verified_student),
                  db: Session = Depends(get_db)):
    c = load_conversation(db, conv_id, viewer)
    q = select(Message).where(Message.conversation_id == c.id, Message.deleted_at.is_(None))
    if before:
        q = q.where(Message.created_at < before)
    if after:
        q = q.where(Message.created_at > after)
    rows = list(reversed(db.scalars(q.order_by(Message.created_at.desc()).limit(limit)).all()))
    urls = storage.signed_urls("message-images", [m.image_path for m in rows])
    db.execute(update(ConversationParticipant)
               .where(ConversationParticipant.conversation_id == c.id, ConversationParticipant.student_id == viewer.id)
               .values(last_read_at=utcnow()))
    db.commit()
    return {"items": [_message_out(m, viewer.id, urls) for m in rows], "has_more": len(rows) == limit}


def _guard_send(db: Session, c: Conversation, viewer: Student) -> None:
    if c.is_locked:
        raise conflict("conversation_locked", "This conversation has been locked by an administrator")
    if blocked_between(db, c.buyer_id, c.seller_id):
        raise forbidden("You can't message this user", "blocked")


def _deliver(db: Session, c: Conversation, viewer: Student, m: Message) -> None:
    other = c.seller_id if viewer.id == c.buyer_id else c.buyer_id
    preview = (m.body or "📷 Photo")[:90]
    notify_student(db, other, "message.new", f"Message from {viewer.full_name}", preview,
                   entity_type="conversation", entity_id=c.id)
    if m.is_flagged:
        audit(db, actor_role="system", action="message.flagged", entity_type="message", entity_id=m.id,
              university_id=c.university_id, severity="notice", metadata={"flags": m.flag_reasons})


@router.post("/{conv_id}/messages", status_code=201)
def send_message(conv_id: str, body: MessageIn, viewer: Student = Depends(verified_student),
                 db: Session = Depends(get_db)):
    c = load_conversation(db, conv_id, viewer)
    _guard_send(db, c, viewer)
    text = sanitize_text(body.body, 2000)
    if not text:
        raise bad_request("empty_message", "Write a message first")
    _check_rate(db, viewer, text)
    screening = screen_message(text)
    if screening.blocked:
        audit(db, actor_role="student", actor_id=viewer.id, action="message.blocked_sensitive_request",
              entity_type="conversation", entity_id=c.id, university_id=c.university_id, severity="warning")
        db.commit()
        raise bad_request("message_blocked", screening.block_reason)
    m = Message(conversation_id=c.id, sender_id=viewer.id, body=text, is_flagged=bool(screening.flags),
                flag_reasons=screening.flags)
    db.add(m)
    db.flush()
    _deliver(db, c, viewer, m)
    db.commit()
    return _message_out(m, viewer.id, {})


@router.post("/{conv_id}/images", status_code=201)
async def send_image(conv_id: str, file: UploadFile = File(...), caption: str | None = Form(None, max_length=500),
                     viewer: Student = Depends(verified_student), db: Session = Depends(get_db)):
    c = load_conversation(db, conv_id, viewer)
    _guard_send(db, c, viewer)
    _check_rate(db, viewer, None)
    text = sanitize_text(caption, 500)
    screening = screen_message(text, has_image=True)
    if screening.blocked:
        raise bad_request("message_blocked", screening.block_reason)
    obj = await storage.store_upload(file, bucket="message-images", prefix=str(c.id), allow=storage.IMAGE_MIMES,
                                     max_bytes=10 * 1024 * 1024, image_max_dim=1280)
    m = Message(conversation_id=c.id, sender_id=viewer.id, body=text, image_path=obj.path,
                is_flagged=bool(screening.flags), flag_reasons=screening.flags)
    db.add(m)
    db.flush()
    _deliver(db, c, viewer, m)
    db.commit()
    return _message_out(m, viewer.id, storage.signed_urls("message-images", [obj.path]))
