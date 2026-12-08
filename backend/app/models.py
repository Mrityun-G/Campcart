"""SQLAlchemy ORM mappings.

The schema itself is owned by the SQL migrations in supabase/migrations;
these classes map onto it (they are never used to emit DDL).
"""
from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    SmallInteger,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, INET, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _fk(target: str, nullable: bool = False) -> Mapped[Any]:
    return mapped_column(UUID(as_uuid=True), ForeignKey(target), nullable=nullable)


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


def _updated() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


Money = Numeric(12, 2)


# ----------------------------------------------------------------------------- universities
class University(Base):
    __tablename__ = "universities"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    short_name: Mapped[str | None] = mapped_column(Text)
    slug: Mapped[str] = mapped_column(Text, unique=True)
    max_academic_year: Mapped[int] = mapped_column(SmallInteger, default=4)
    requires_admin_verification: Mapped[bool] = mapped_column(Boolean, default=True)
    requires_registration_number: Mapped[bool] = mapped_column(Boolean, default=True)
    verification_instructions: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    domains: Mapped[list[UniversityDomain]] = relationship(back_populates="university", order_by="UniversityDomain.domain")
    departments: Mapped[list[Department]] = relationship(back_populates="university", order_by="Department.name")


class UniversityDomain(Base):
    __tablename__ = "university_domains"
    id: Mapped[uuid.UUID] = _pk()
    university_id: Mapped[uuid.UUID] = _fk("universities.id")
    domain: Mapped[str] = mapped_column(Text, unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _created()
    university: Mapped[University] = relationship(back_populates="domains")


class Department(Base):
    __tablename__ = "departments"
    id: Mapped[uuid.UUID] = _pk()
    university_id: Mapped[uuid.UUID] = _fk("universities.id")
    name: Mapped[str] = mapped_column(Text)
    code: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _created()
    university: Mapped[University] = relationship(back_populates="departments")


# ----------------------------------------------------------------------------- admins
class AdminUser(Base):
    __tablename__ = "admin_users"
    id: Mapped[uuid.UUID] = _pk()
    email: Mapped[str] = mapped_column(Text, unique=True)
    full_name: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(Text, default="moderator")
    university_id: Mapped[uuid.UUID | None] = _fk("universities.id", nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    mfa_secret_enc: Mapped[str | None] = mapped_column(Text)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    permissions: Mapped[list[AdminPermission]] = relationship(
        cascade="all, delete-orphan", foreign_keys="AdminPermission.admin_id"
    )

    @property
    def permission_set(self) -> set[str]:
        return {p.permission for p in self.permissions}


class AdminPermission(Base):
    __tablename__ = "admin_permissions"
    admin_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("admin_users.id"), primary_key=True)
    permission: Mapped[str] = mapped_column(Text, primary_key=True)
    granted_by: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    granted_at: Mapped[datetime] = _created()


# ----------------------------------------------------------------------------- students
class Student(Base):
    __tablename__ = "students"
    id: Mapped[uuid.UUID] = _pk()
    university_id: Mapped[uuid.UUID] = _fk("universities.id")
    department_id: Mapped[uuid.UUID | None] = _fk("departments.id", nullable=True)
    full_name: Mapped[str] = mapped_column(Text)
    email: Mapped[str] = mapped_column(Text, unique=True)
    registration_number: Mapped[str] = mapped_column(Text)
    academic_year: Mapped[int] = mapped_column(SmallInteger)
    semester: Mapped[int | None] = mapped_column(SmallInteger)
    phone: Mapped[str | None] = mapped_column(Text)
    avatar_path: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="pending_verification")
    status_reason: Mapped[str | None] = mapped_column(Text)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verified_by: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    university: Mapped[University] = relationship(lazy="joined")
    department: Mapped[Department | None] = relationship(lazy="joined")
    roles: Mapped[list[UserRole]] = relationship(cascade="all, delete-orphan", lazy="selectin")

    @property
    def role_set(self) -> set[str]:
        return {r.role for r in self.roles}


class UserRole(Base):
    __tablename__ = "user_roles"
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("students.id"), primary_key=True)
    role: Mapped[str] = mapped_column(Text, primary_key=True)
    granted_at: Mapped[datetime] = _created()


class StudentVerification(Base):
    __tablename__ = "student_verifications"
    id: Mapped[uuid.UUID] = _pk()
    student_id: Mapped[uuid.UUID] = _fk("students.id")
    kind: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="pending")
    method: Mapped[str | None] = mapped_column(Text)
    evidence_path: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    reviewed_by: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()


# ----------------------------------------------------------------------------- catalogue
class Category(Base):
    __tablename__ = "categories"
    id: Mapped[uuid.UUID] = _pk()
    slug: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    icon: Mapped[str | None] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _created()


class Product(Base):
    __tablename__ = "products"
    id: Mapped[uuid.UUID] = _pk()
    seller_id: Mapped[uuid.UUID] = _fk("students.id")
    university_id: Mapped[uuid.UUID] = _fk("universities.id")
    category_id: Mapped[uuid.UUID] = _fk("categories.id")
    title: Mapped[str] = mapped_column(Text)
    brand: Mapped[str | None] = mapped_column(Text)
    model: Mapped[str | None] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text)
    original_price: Mapped[Decimal] = mapped_column(Money)
    selling_price: Mapped[Decimal] = mapped_column(Money)
    is_negotiable: Mapped[bool] = mapped_column(Boolean, default=True)
    condition: Mapped[str] = mapped_column(Text)
    purchase_date: Mapped[date | None] = mapped_column(Date)
    usage_duration: Mapped[str | None] = mapped_column(Text)
    reason_for_selling: Mapped[str | None] = mapped_column(Text)
    known_defects: Mapped[str | None] = mapped_column(Text)
    included_accessories: Mapped[str | None] = mapped_column(Text)
    warranty_info: Mapped[str | None] = mapped_column(Text)
    exchange_location: Mapped[str | None] = mapped_column(Text)
    contact_method: Mapped[str] = mapped_column(Text, default="in_app")
    ownership_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    defects_disclosed: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(Text, default="draft")
    review_note: Mapped[str | None] = mapped_column(Text)
    is_flagged: Mapped[bool] = mapped_column(Boolean, default=False)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    sold_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    view_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    seller: Mapped[Student] = relationship(foreign_keys=[seller_id], lazy="joined")
    category: Mapped[Category] = relationship(lazy="joined")
    media: Mapped[list[ProductMedia]] = relationship(
        primaryjoin="and_(ProductMedia.product_id == Product.id, ProductMedia.deleted_at.is_(None))",
        order_by="(ProductMedia.kind, ProductMedia.sort_order, ProductMedia.created_at)",
        viewonly=True,
        lazy="selectin",
    )


class ProductMedia(Base):
    __tablename__ = "product_media"
    id: Mapped[uuid.UUID] = _pk()
    product_id: Mapped[uuid.UUID] = _fk("products.id")
    kind: Mapped[str] = mapped_column(Text)
    angle: Mapped[str] = mapped_column(Text, default="other")
    storage_path: Mapped[str] = mapped_column(Text, unique=True)
    thumb_path: Mapped[str | None] = mapped_column(Text)
    mime_type: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    uploaded_by: Mapped[uuid.UUID] = _fk("students.id")
    created_at: Mapped[datetime] = _created()
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ProductApproval(Base):
    __tablename__ = "product_approvals"
    id: Mapped[uuid.UUID] = _pk()
    product_id: Mapped[uuid.UUID] = _fk("products.id")
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    actor_role: Mapped[str] = mapped_column(Text)
    action: Mapped[str] = mapped_column(Text)
    from_status: Mapped[str | None] = mapped_column(Text)
    to_status: Mapped[str | None] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()


class Wishlist(Base):
    __tablename__ = "wishlists"
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("students.id"), primary_key=True)
    product_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("products.id"), primary_key=True)
    created_at: Mapped[datetime] = _created()


class BuyerPreference(Base):
    __tablename__ = "buyer_preferences"
    id: Mapped[uuid.UUID] = _pk()
    buyer_id: Mapped[uuid.UUID] = _fk("students.id")
    category_id: Mapped[uuid.UUID | None] = _fk("categories.id", nullable=True)
    keywords: Mapped[str | None] = mapped_column(Text)
    min_budget: Mapped[Decimal | None] = mapped_column(Money)
    max_budget: Mapped[Decimal] = mapped_column(Money)
    conditions: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list)
    notify: Mapped[bool] = mapped_column(Boolean, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()
    category: Mapped[Category | None] = relationship(lazy="joined")


# ----------------------------------------------------------------------------- offers
class Offer(Base):
    __tablename__ = "offers"
    id: Mapped[uuid.UUID] = _pk()
    product_id: Mapped[uuid.UUID] = _fk("products.id")
    buyer_id: Mapped[uuid.UUID] = _fk("students.id")
    seller_id: Mapped[uuid.UUID] = _fk("students.id")
    asking_price: Mapped[Decimal] = mapped_column(Money)
    offered_amount: Mapped[Decimal] = mapped_column(Money)
    counter_amount: Mapped[Decimal | None] = mapped_column(Money)
    agreed_amount: Mapped[Decimal | None] = mapped_column(Money)
    status: Mapped[str] = mapped_column(Text, default="pending")
    message: Mapped[str | None] = mapped_column(Text)
    round: Mapped[int] = mapped_column(SmallInteger, default=1)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    product: Mapped[Product] = relationship(lazy="joined")
    buyer: Mapped[Student] = relationship(foreign_keys=[buyer_id], lazy="joined")
    seller: Mapped[Student] = relationship(foreign_keys=[seller_id], lazy="joined")
    history: Mapped[list[OfferHistory]] = relationship(order_by="OfferHistory.created_at", viewonly=True)

    @property
    def current_amount(self) -> Decimal:
        if self.agreed_amount is not None:
            return self.agreed_amount
        if self.status == "countered" and self.counter_amount is not None:
            return self.counter_amount
        return self.offered_amount


class OfferHistory(Base):
    __tablename__ = "offer_history"
    id: Mapped[uuid.UUID] = _pk()
    offer_id: Mapped[uuid.UUID] = _fk("offers.id")
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    actor_role: Mapped[str] = mapped_column(Text)
    action: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal | None] = mapped_column(Money)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()


# ----------------------------------------------------------------------------- transactions
class Transaction(Base):
    __tablename__ = "transactions"
    id: Mapped[uuid.UUID] = _pk()
    product_id: Mapped[uuid.UUID] = _fk("products.id")
    offer_id: Mapped[uuid.UUID] = _fk("offers.id")
    buyer_id: Mapped[uuid.UUID] = _fk("students.id")
    seller_id: Mapped[uuid.UUID] = _fk("students.id")
    university_id: Mapped[uuid.UUID] = _fk("universities.id")
    agreed_amount: Mapped[Decimal] = mapped_column(Money)
    currency: Mapped[str] = mapped_column(Text, default="INR")
    payment_method: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="initiated")
    status_before_dispute: Mapped[str | None] = mapped_column(Text)
    exchange_location: Mapped[str | None] = mapped_column(Text)
    exchange_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    exchange_proposed_by: Mapped[uuid.UUID | None] = _fk("students.id", nullable=True)
    exchange_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    seller_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    buyer_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime] = _created()
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    cancellation_reason: Mapped[str | None] = mapped_column(Text)
    dispute_status: Mapped[str] = mapped_column(Text, default="none")
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    product: Mapped[Product] = relationship(lazy="joined")
    offer: Mapped[Offer] = relationship(lazy="joined")
    buyer: Mapped[Student] = relationship(foreign_keys=[buyer_id], lazy="joined")
    seller: Mapped[Student] = relationship(foreign_keys=[seller_id], lazy="joined")
    events: Mapped[list[TransactionEvent]] = relationship(order_by="TransactionEvent.created_at", viewonly=True)
    payments: Mapped[list[PaymentRecord]] = relationship(order_by="PaymentRecord.created_at", viewonly=True)


class TransactionEvent(Base):
    __tablename__ = "transaction_events"
    id: Mapped[uuid.UUID] = _pk()
    transaction_id: Mapped[uuid.UUID] = _fk("transactions.id")
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    actor_role: Mapped[str] = mapped_column(Text)
    event_type: Mapped[str] = mapped_column(Text)
    from_status: Mapped[str | None] = mapped_column(Text)
    to_status: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = _created()


class PaymentRecord(Base):
    __tablename__ = "payment_records"
    id: Mapped[uuid.UUID] = _pk()
    transaction_id: Mapped[uuid.UUID] = _fk("transactions.id")
    method: Mapped[str] = mapped_column(Text)
    amount: Mapped[Decimal] = mapped_column(Money)
    status: Mapped[str] = mapped_column(Text, default="pending")
    buyer_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    seller_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    provider: Mapped[str | None] = mapped_column(Text)
    provider_reference: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class TransactionEvidence(Base):
    __tablename__ = "transaction_evidence"
    id: Mapped[uuid.UUID] = _pk()
    transaction_id: Mapped[uuid.UUID] = _fk("transactions.id")
    uploaded_by: Mapped[uuid.UUID] = _fk("students.id")
    storage_path: Mapped[str] = mapped_column(Text, unique=True)
    mime_type: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ----------------------------------------------------------------------------- messaging
class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[uuid.UUID] = _pk()
    university_id: Mapped[uuid.UUID] = _fk("universities.id")
    product_id: Mapped[uuid.UUID] = _fk("products.id")
    buyer_id: Mapped[uuid.UUID] = _fk("students.id")
    seller_id: Mapped[uuid.UUID] = _fk("students.id")
    is_locked: Mapped[bool] = mapped_column(Boolean, default=False)
    locked_reason: Mapped[str | None] = mapped_column(Text)
    last_message_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()

    product: Mapped[Product] = relationship(lazy="joined")
    buyer: Mapped[Student] = relationship(foreign_keys=[buyer_id], lazy="joined")
    seller: Mapped[Student] = relationship(foreign_keys=[seller_id], lazy="joined")


class ConversationParticipant(Base):
    __tablename__ = "conversation_participants"
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conversations.id"), primary_key=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("students.id"), primary_key=True)
    role: Mapped[str] = mapped_column(Text)
    last_read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    joined_at: Mapped[datetime] = _created()


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[uuid.UUID] = _pk()
    conversation_id: Mapped[uuid.UUID] = _fk("conversations.id")
    sender_id: Mapped[uuid.UUID] = _fk("students.id")
    body: Mapped[str | None] = mapped_column(Text)
    image_path: Mapped[str | None] = mapped_column(Text)
    is_flagged: Mapped[bool] = mapped_column(Boolean, default=False)
    flag_reasons: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list)
    created_at: Mapped[datetime] = _created()
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class BlockedUser(Base):
    __tablename__ = "blocked_users"
    blocker_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("students.id"), primary_key=True)
    blocked_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("students.id"), primary_key=True)
    reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()


# ----------------------------------------------------------------------------- reviews / reports
class Review(Base):
    __tablename__ = "reviews"
    id: Mapped[uuid.UUID] = _pk()
    transaction_id: Mapped[uuid.UUID] = _fk("transactions.id")
    reviewer_id: Mapped[uuid.UUID] = _fk("students.id")
    reviewee_id: Mapped[uuid.UUID] = _fk("students.id")
    rating: Mapped[int] = mapped_column(SmallInteger)
    comment: Mapped[str | None] = mapped_column(Text)
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    hidden_reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    reviewer: Mapped[Student] = relationship(foreign_keys=[reviewer_id], lazy="joined")


class Complaint(Base):
    __tablename__ = "complaints"
    id: Mapped[uuid.UUID] = _pk()
    university_id: Mapped[uuid.UUID | None] = _fk("universities.id", nullable=True)
    subject_type: Mapped[str] = mapped_column(Text)
    subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    category: Mapped[str] = mapped_column(Text)
    severity: Mapped[str] = mapped_column(Text, default="medium")
    status: Mapped[str] = mapped_column(Text, default="open")
    assigned_admin_id: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    report_count: Mapped[int] = mapped_column(Integer, default=0)
    action_taken: Mapped[str | None] = mapped_column(Text)
    resolution: Mapped[str | None] = mapped_column(Text)
    resolution_reason: Mapped[str | None] = mapped_column(Text)
    resolved_by: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Report(Base):
    __tablename__ = "reports"
    id: Mapped[uuid.UUID] = _pk()
    reporter_id: Mapped[uuid.UUID] = _fk("students.id")
    complaint_id: Mapped[uuid.UUID | None] = _fk("complaints.id", nullable=True)
    target_type: Mapped[str] = mapped_column(Text)
    target_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    reason: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="submitted")
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()
    reporter: Mapped[Student] = relationship(lazy="joined")


class ComplaintEvidence(Base):
    __tablename__ = "complaint_evidence"
    id: Mapped[uuid.UUID] = _pk()
    complaint_id: Mapped[uuid.UUID] = _fk("complaints.id")
    report_id: Mapped[uuid.UUID | None] = _fk("reports.id", nullable=True)
    uploaded_by_student: Mapped[uuid.UUID | None] = _fk("students.id", nullable=True)
    uploaded_by_admin: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    storage_path: Mapped[str] = mapped_column(Text, unique=True)
    mime_type: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()


class ComplaintNote(Base):
    __tablename__ = "complaint_notes"
    id: Mapped[uuid.UUID] = _pk()
    complaint_id: Mapped[uuid.UUID] = _fk("complaints.id")
    admin_id: Mapped[uuid.UUID] = _fk("admin_users.id")
    note: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()


# ----------------------------------------------------------------------------- notifications
class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = _pk()
    student_id: Mapped[uuid.UUID | None] = _fk("students.id", nullable=True)
    admin_audience: Mapped[bool] = mapped_column(Boolean, default=False)
    university_id: Mapped[uuid.UUID | None] = _fk("universities.id", nullable=True)
    type: Mapped[str] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    entity_type: Mapped[str | None] = mapped_column(Text)
    entity_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()


class PushToken(Base):
    __tablename__ = "push_tokens"
    id: Mapped[uuid.UUID] = _pk()
    student_id: Mapped[uuid.UUID] = _fk("students.id")
    token: Mapped[str] = mapped_column(Text, unique=True)
    platform: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _created()
    last_seen_at: Mapped[datetime] = _created()


# ----------------------------------------------------------------------------- audit & system
class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    actor_role: Mapped[str] = mapped_column(Text)
    action: Mapped[str] = mapped_column(Text)
    entity_type: Mapped[str | None] = mapped_column(Text)
    entity_id: Mapped[str | None] = mapped_column(Text)
    university_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    severity: Mapped[str] = mapped_column(Text, default="info")
    ip_address: Mapped[str | None] = mapped_column(INET)
    reason: Mapped[str | None] = mapped_column(Text)
    metadata_: Mapped[dict] = mapped_column("metadata", JSONB, default=dict)
    created_at: Mapped[datetime] = _created()


class UserSession(Base):
    __tablename__ = "user_sessions"
    id: Mapped[uuid.UUID] = _pk()
    principal_type: Mapped[str] = mapped_column(Text)
    principal_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    refresh_token_hash: Mapped[str] = mapped_column(Text, unique=True)
    ip_address: Mapped[str | None] = mapped_column(INET)
    created_at: Mapped[datetime] = _created()
    last_used_at: Mapped[datetime] = _created()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(Text)


class AuthCredential(Base):
    __tablename__ = "auth_credentials"
    id: Mapped[uuid.UUID] = _pk()
    principal_type: Mapped[str] = mapped_column(Text)
    principal_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    email: Mapped[str] = mapped_column(Text)
    password_hash: Mapped[str] = mapped_column(Text)
    password_changed_at: Mapped[datetime] = _created()
    created_at: Mapped[datetime] = _created()


class OtpCode(Base):
    __tablename__ = "otp_codes"
    id: Mapped[uuid.UUID] = _pk()
    email: Mapped[str] = mapped_column(Text)
    purpose: Mapped[str] = mapped_column(Text)
    code_hash: Mapped[str] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()


class SystemSetting(Base):
    __tablename__ = "system_settings"
    key: Mapped[str] = mapped_column(Text, primary_key=True)
    value: Mapped[Any] = mapped_column(JSONB)
    description: Mapped[str | None] = mapped_column(Text)
    updated_by: Mapped[uuid.UUID | None] = _fk("admin_users.id", nullable=True)
    updated_at: Mapped[datetime] = _updated()
