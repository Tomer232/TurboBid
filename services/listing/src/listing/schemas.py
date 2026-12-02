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


OwnerTypeCode = Literal["private", "leasing", "company", "dealer", "rental", "other"]


class OwnerPeriod(BaseModel):
    owner_type: OwnerTypeCode
    owner_type_he: str | None
    start_month: str = Field(description="YYYY-MM")


class ChangeFlags(BaseModel):
    structural_change: bool | None
    lpg_added: bool | None
    colour_changed: bool | None
    tyre_changed: bool | None


class OpenRecall(BaseModel):
    recall_id: int
    recall_type: Literal["safety_defect", "service_campaign"] | None
    recall_type_he: str | None
    category: str | None = Field(description="Enum code, see RecallCategory in the registry")
    category_he: str | None
    description_he: str | None
    opened_on: str | None = Field(description="YYYY-MM-DD")
    fix_he: str | None = Field(description="The fix, from the recall campaign catalog")


class ListPriceOut(BaseModel):
    price_nis: int | None
    importer: str | None


class SpecHighlights(BaseModel):
    horsepower: int | None
    engine_cc: int | None
    gearbox: Literal["automatic", "manual"] | None
    body_type_he: str | None
    airbags: int | None
    safety_systems: list[str] = Field(description="Codes of the safety systems the model has")
    weight_kg: int | None
    drive_technology_he: str | None


class CarCard(BaseModel):
    """The car card for an `ok` plate: Hebrew values with enum codes beside them (I-7).

    Fields added by spec 014 have defaults, so listings created before it still validate.
    """

    make_code: str | None
    make_he: str | None
    make_en: str | None = None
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
    owner_type: OwnerTypeCode | None
    vin: str | None
    last_test_date: str | None = Field(description="YYYY-MM-DD")
    test_valid_until: str | None = Field(description="YYYY-MM-DD")
    first_registration: str | None = Field(description="YYYY-MM")
    tyre_front: str | None = None
    tyre_rear: str | None = None
    engine_model: str | None = None
    owners: list[OwnerPeriod] = Field(default_factory=list, description="Oldest first")
    owner_count: int | None = None
    last_test_km: int | None = Field(default=None, description="Null when never tested")
    never_tested: bool = False
    original_use: (
        Literal[
            "leasing",
            "rental",
            "driving_school",
            "personal_import_used",
            "state_fleet",
            "tourism",
            "other",
        ]
        | None
    ) = None
    original_use_he: str | None = None
    change_flags: ChangeFlags | None = None
    recalls: list[OpenRecall] = Field(default_factory=list)
    list_price: ListPriceOut | None = None
    specs: SpecHighlights | None = None
    missing_joins: list[Literal["model_specs", "list_prices"]] = Field(
        default_factory=list, description="Joins that found no row; those parts are null"
    )
    has_registry_history: bool | None = Field(
        default=None, description="False when the registry has no mileage or owner rows"
    )
    needs_odometer_photo: bool = False
    data_date: str = Field(description="Oldest registry data date the card used, YYYY-MM-DD")
    stale: bool = False


class PersonalImportCard(BaseModel):
    """G-9.c: a personal import has no model code, so the card is the plate and status only."""

    plate: str
    status: Literal["personal_import"]


class PlateLookupOut(BaseModel):
    outcome: LookupOutcome
    plate: str
    car: CarCard | PersonalImportCard | None


class DatasetStatusOut(BaseModel):
    name: str
    data_date: str | None = Field(description="Date of the last good load, YYYY-MM-DD")
    row_count: int | None
    last_status: Literal["ok", "failed"] | None
    last_run_at: datetime | None
    last_error: str | None
    stale: bool


class RegistryStatusOut(BaseModel):
    datasets: list[DatasetStatusOut]
    stale: bool = Field(description="True when any dataset is stale")


DatasetName = Literal[
    "vehicles",
    "mileage",
    "ownership",
    "recalls",
    "recall_campaigns",
    "model_specs",
    "list_prices",
    "personal_imports",
    "motorcycles",
    "trucks",
    "public_vehicles",
    "inactive",
    "cancelled",
    "licensed_garages",
]


class LoadIn(RequestModel):
    datasets: list[DatasetName] | None = Field(
        default=None, min_length=1, description="Default: every dataset"
    )


class LoadStartedOut(BaseModel):
    run_id: uuid.UUID
    status: Literal["running"]


class DatasetResultOut(BaseModel):
    model_config = ConfigDict(extra="allow")

    status: Literal["ok", "failed"]
    rows: int | None = None
    history_rows: int | None = None
    error: str | None = None
    duration_s: float | None = None


class LoadRunOut(BaseModel):
    run_id: uuid.UUID
    status: Literal["running", "ok", "partial", "failed"]
    datasets: list[str]
    results: dict[str, DatasetResultOut]
    error: str | None
    started_at: datetime
    finished_at: datetime | None


class ModelStatsOut(BaseModel):
    make_code: str
    model_code: str
    year: int
    car_count: int
    recall_campaigns: int
    median_last_test_km: int | None
    leasing_or_rental_share: float | None
    median_owner_count: float | None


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
    car: CarCard | PersonalImportCard
    needs_odometer_photo: bool = Field(
        description="L-14.a: the registry holds no mileage for this car (never tested)"
    )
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
