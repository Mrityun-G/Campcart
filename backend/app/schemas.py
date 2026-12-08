"""Shared request models & validators."""
from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

Condition = Literal["brand_new", "like_new", "good", "fair", "for_parts"]
ReportReason = Literal[
    "fake_product", "incorrect_description", "damaged_product", "fraudulent_seller", "fraudulent_buyer",
    "harassment", "fake_payment_proof", "suspicious_activity", "policy_violation", "other",
]
TargetType = Literal["product", "student", "conversation", "message", "review", "transaction"]


def _clean_text(v: str | None) -> str | None:
    if v is None:
        return None
    v = "".join(ch for ch in v if ch in "\n\t" or (ord(ch) >= 32 and ord(ch) != 127)).strip()
    return v or None


CleanStr = Annotated[str, AfterValidator(lambda v: _clean_text(v) or "")]
OptCleanStr = Annotated[str | None, AfterValidator(_clean_text)]


def _money(v: Decimal) -> Decimal:
    if v <= 0:
        raise ValueError("must be greater than zero")
    if v > Decimal("10000000"):
        raise ValueError("is unrealistically large")
    if v.as_tuple().exponent < -2:
        raise ValueError("can have at most 2 decimal places")
    return v


Money = Annotated[Decimal, AfterValidator(_money)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def validate_password(v: str) -> str:
    if len(v) < 8:
        raise ValueError("must be at least 8 characters")
    if len(v) > 128:
        raise ValueError("must be at most 128 characters")
    if not re.search(r"[A-Za-z]", v) or not re.search(r"\d", v):
        raise ValueError("must contain at least one letter and one number")
    return v


Password = Annotated[str, AfterValidator(validate_password)]
LowerEmail = Annotated[EmailStr, AfterValidator(lambda v: v.strip().lower())]
def _phone(v: str | None) -> str | None:
    if not v:
        return None
    v = re.sub(r"[\s()-]", "", v)
    if not re.fullmatch(r"\+?[0-9]{8,15}", v):
        raise ValueError("must be a valid phone number")
    return v


Phone = Annotated[str | None, AfterValidator(_phone)]


# ----------------------------------------------------------------------------- auth
class RegisterIn(StrictModel):
    full_name: CleanStr = Field(min_length=2, max_length=120)
    email: LowerEmail
    password: Password
    confirm_password: str
    university_id: str
    registration_number: CleanStr = Field(min_length=2, max_length=40)
    department_id: str
    academic_year: int = Field(ge=1, le=8)
    semester: int | None = Field(default=None, ge=1, le=16)
    phone: Phone = None
    account_role: Literal["buyer", "seller", "both"]


    @model_validator(mode="after")
    def _match(self):
        if self.password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


class EmailCodeIn(StrictModel):
    email: LowerEmail
    code: str = Field(pattern=r"^\d{6}$")


class EmailIn(StrictModel):
    email: LowerEmail


class LoginIn(StrictModel):
    email: LowerEmail
    password: str = Field(min_length=1, max_length=128)


class RefreshIn(StrictModel):
    refresh_token: str = Field(min_length=20, max_length=200)


class ResetPasswordIn(StrictModel):
    email: LowerEmail
    code: str = Field(pattern=r"^\d{6}$")
    new_password: Password


class AdminLoginIn(StrictModel):
    email: LowerEmail
    password: str = Field(min_length=1, max_length=128)
    otp: str | None = Field(default=None, pattern=r"^\d{6}$")


# ----------------------------------------------------------------------------- students
class ProfileUpdateIn(StrictModel):
    full_name: CleanStr | None = Field(default=None, min_length=2, max_length=120)
    phone: Phone = None
    department_id: str | None = None
    academic_year: int | None = Field(default=None, ge=1, le=8)
    semester: int | None = Field(default=None, ge=1, le=16)



class RolesIn(StrictModel):
    roles: list[Literal["buyer", "seller"]] = Field(min_length=1, max_length=2)


class PushTokenIn(StrictModel):
    token: str = Field(pattern=r"^(ExponentPushToken|ExpoPushToken)\[.+\]$", max_length=200)
    platform: Literal["ios", "android", "web"] | None = None


class BlockIn(StrictModel):
    student_id: str
    reason: OptCleanStr = Field(default=None, max_length=300)


# ----------------------------------------------------------------------------- products
class ProductIn(StrictModel):
    title: CleanStr = Field(min_length=3, max_length=120)
    category_id: str
    brand: OptCleanStr = Field(default=None, max_length=60)
    model: OptCleanStr = Field(default=None, max_length=80)
    description: CleanStr = Field(min_length=20, max_length=4000)
    original_price: Money
    selling_price: Money
    is_negotiable: bool = True
    condition: Condition
    purchase_date: date | None = None
    usage_duration: OptCleanStr = Field(default=None, max_length=80)
    reason_for_selling: OptCleanStr = Field(default=None, max_length=300)
    known_defects: OptCleanStr = Field(default=None, max_length=1000)
    included_accessories: OptCleanStr = Field(default=None, max_length=500)
    warranty_info: OptCleanStr = Field(default=None, max_length=300)
    exchange_location: OptCleanStr = Field(default=None, max_length=200)
    contact_method: Literal["in_app", "phone", "email"] = "in_app"
    ownership_confirmed: bool = False
    defects_disclosed: bool = False

    @field_validator("description")
    @classmethod
    def _meaningful(cls, v: str) -> str:
        words = re.findall(r"[A-Za-z]{2,}", v)
        if len(words) < 4 or len(set(w.lower() for w in words)) < 3:
            raise ValueError("should describe the item in a few real words")
        return v

    @field_validator("purchase_date")
    @classmethod
    def _past(cls, v: date | None) -> date | None:
        if v and v > date.today():
            raise ValueError("cannot be in the future")
        return v


class ProductPatch(StrictModel):
    title: CleanStr | None = Field(default=None, min_length=3, max_length=120)
    category_id: str | None = None
    brand: OptCleanStr = Field(default=None, max_length=60)
    model: OptCleanStr = Field(default=None, max_length=80)
    description: CleanStr | None = Field(default=None, min_length=20, max_length=4000)
    original_price: Money | None = None
    selling_price: Money | None = None
    is_negotiable: bool | None = None
    condition: Condition | None = None
    purchase_date: date | None = None
    usage_duration: OptCleanStr = Field(default=None, max_length=80)
    reason_for_selling: OptCleanStr = Field(default=None, max_length=300)
    known_defects: OptCleanStr = Field(default=None, max_length=1000)
    included_accessories: OptCleanStr = Field(default=None, max_length=500)
    warranty_info: OptCleanStr = Field(default=None, max_length=300)
    exchange_location: OptCleanStr = Field(default=None, max_length=200)
    contact_method: Literal["in_app", "phone", "email"] | None = None
    ownership_confirmed: bool | None = None
    defects_disclosed: bool | None = None

    @field_validator("description")
    @classmethod
    def _meaningful(cls, v: str | None) -> str | None:
        return ProductIn._meaningful(v) if v else v


class PreferenceIn(StrictModel):
    category_id: str | None = None
    keywords: OptCleanStr = Field(default=None, max_length=120)
    min_budget: Decimal | None = Field(default=None, ge=0)
    max_budget: Money
    conditions: list[Condition] = Field(default_factory=list, max_length=5)
    notify: bool = True

    @model_validator(mode="after")
    def _range(self):
        if self.min_budget is not None and self.min_budget > self.max_budget:
            raise ValueError("min_budget cannot exceed max_budget")
        return self


# ----------------------------------------------------------------------------- offers
class OfferIn(StrictModel):
    product_id: str
    amount: Money
    message: OptCleanStr = Field(default=None, max_length=500)


class CounterIn(StrictModel):
    amount: Money
    message: OptCleanStr = Field(default=None, max_length=500)


class OfferResponseIn(StrictModel):
    message: OptCleanStr = Field(default=None, max_length=500)


# ----------------------------------------------------------------------------- transactions
class EnsureTransactionIn(StrictModel):
    offer_id: str


class ExchangeIn(StrictModel):
    location: CleanStr = Field(min_length=3, max_length=200)
    time: datetime
    payment_method: Literal["cash", "upi", "other_offline"]

    @field_validator("time")
    @classmethod
    def _future(cls, v: datetime) -> datetime:
        from app.core.security import utcnow

        if v.tzinfo is None:
            raise ValueError("must include a timezone")
        if v < utcnow():
            raise ValueError("must be in the future")
        return v


class ReasonIn(StrictModel):
    reason: CleanStr = Field(min_length=5, max_length=1000)


class DisputeIn(StrictModel):
    reason: Literal["damaged_product", "incorrect_description", "fake_product", "fraudulent_seller",
                    "fraudulent_buyer", "fake_payment_proof", "harassment", "other"]
    description: CleanStr = Field(min_length=10, max_length=2000)


# ----------------------------------------------------------------------------- messages / community
class StartConversationIn(StrictModel):
    product_id: str


class MessageIn(StrictModel):
    body: CleanStr = Field(min_length=1, max_length=2000)


class ReviewIn(StrictModel):
    transaction_id: str
    rating: int = Field(ge=1, le=5)
    comment: OptCleanStr = Field(default=None, max_length=1000)


class ReportIn(StrictModel):
    target_type: TargetType
    target_id: str
    reason: ReportReason
    description: CleanStr = Field(min_length=10, max_length=2000)
