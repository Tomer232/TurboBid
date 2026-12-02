"""Request and response bodies. Requests reject unknown fields (NF-28)."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr, field_validator

from listing.registry import LookupOutcome

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

Locale = Literal["he", "en"]
DurationCode = Literal["10m", "1h", "24h", "7d"]
StatusCode = Literal["draft", "checking", "live", "check_failed", "closed"]

Mileage = Annotated[StrictInt, Field(ge=0, le=999_999)]
Price = Annotated[StrictInt, Field(ge=1, le=1_000_000_000)]
Title = Annotated[StrictStr, Field(min_length=5, max_length=120)]
Description = Annotated[StrictStr, Field(max_length=5000)]


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---------- users and sessions ----------


class SignUpIn(RequestModel):
    email: Annotated[StrictStr, Field(max_length=254)]
    display_name: Annotated[StrictStr, Field(min_length=2, max_length=40)]
    password: Annotated[StrictStr, Field(min_length=8, max_length=256)]
    locale: Locale = "he"

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        value = value.strip().lower()
        if not _EMAIL.match(value):
            raise ValueError("invalid_email")
        return value

    @field_validator("display_name")
    @classmethod
    def _display_name(cls, value: str) -> str:
        if len(value.strip()) < 2:
            raise ValueError("display_name_blank")
        return value


class SignInIn(RequestModel):
    email: Annotated[StrictStr, Field(max_length=254)]
    password: Annotated[StrictStr, Field(max_length=256)]


class UserPatchIn(RequestModel):
    locale: Locale


class UserOut(BaseModel):
    id: uuid.UUID
    display_name: str
    locale: Locale
    created_at: datetime


class UserMeOut(UserOut):
    email: str


# ---------- registry ----------


class CarCard(BaseModel):
    """The registry row as stored: Hebrew values with enum codes beside them (I-7)."""

    make_code: str | None
    make_he: str | None
    model_code: str | None
    model_he: str | None
    model_type: str | None
    commercial_name: str | None
    trim: str | None
    year: int | None
    colour_he: str | None
    fuel_he: str | None
    fuel: Literal["petrol", "diesel", "electric", "hybrid_petrol", "hybrid_diesel", "lpg"] | None
    owner_type_he: str | None
    owner_type: Literal["private", "leasing", "company", "dealer", "rental"] | None
    vin: str | None
    last_test_date: str | None = Field(description="YYYY-MM-DD")
    test_valid_until: str | None = Field(description="YYYY-MM-DD")
    first_registration: str | None = Field(description="YYYY-MM")
    data_date: str = Field(description="Date of the registry data, YYYY-MM-DD")


class PlateLookupOut(BaseModel):
    outcome: LookupOutcome
    plate: str
    car: CarCard | None


# ---------- listings ----------


class ListingCreateIn(RequestModel):
    plate: StrictStr
    mileage: Mileage
    title: Title
    description: Description = ""
    starting_price: Price
    reserve_price: Price | None = None
    duration: DurationCode


class ListingPatchIn(RequestModel):
    mileage: Mileage | None = None
    title: Title | None = None
    description: Description | None = None
    starting_price: Price | None = None
    reserve_price: Price | None = None
    duration: DurationCode | None = None


class StatusReason(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: Annotated[StrictStr, Field(min_length=1, max_length=100)]
    message: Annotated[StrictStr, Field(max_length=2000)] = ""
    details: dict[str, Any] = Field(default_factory=dict)


class TransitionIn(RequestModel):
    to: Literal["live", "check_failed", "closed"]
    reason: StatusReason


class SellerRef(BaseModel):
    id: uuid.UUID
    display_name: str


class ListingOut(BaseModel):
    """A listing as anyone may see it: no reserve price, no email (L-R, U-6.a)."""

    id: uuid.UUID
    seller: SellerRef
    plate: str
    car: CarCard
    mileage: int
    title: str
    description: str
    starting_price: int
    has_reserve: bool
    duration: DurationCode
    status: StatusCode
    ends_at: datetime | None
    created_at: datetime


class SellerListingOut(ListingOut):
    """The seller's view adds the reserve and, for check_failed, the reason."""

    reserve_price: int | None
    status_reason: StatusReason | None


class ListingPage(BaseModel):
    items: list[ListingOut]
    page: int
    page_size: int
    total: int


class SellerListingPage(BaseModel):
    items: list[SellerListingOut]
    page: int
    page_size: int
    total: int


class HealthOut(BaseModel):
    status: Literal["ok"]
