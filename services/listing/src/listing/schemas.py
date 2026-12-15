"""Request and response bodies. Requests reject unknown fields (NF-28)."""

from __future__ import annotations

import re
import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal, TypedDict

from pydantic import (
    MISSING,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_serializer,
    model_validator,
)
from pydantic.json_schema import SkipJsonSchema
from tb_common.colour_review import ColourCheckOut
from tb_common.find_catalog import (
    MAX_ALTERNATIVES,
    MAX_GROUPS,
    SIGNALS,
    Signal,
    check_condition,
    group_id,
)
from tb_common.vehicle_catalog import CatalogError

from listing.auction_rules import MAXIMUM_BID
from listing.models import BodyType, DriveTechnology, Fuel, Gearbox
from listing.registry import LookupOutcome, normalize_plate
from listing.registry_sources import DRIVE_TECHNOLOGY_FROM_HE

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

Locale = Literal["he", "en"]
DurationCode = Literal["10m", "1h", "24h", "7d", "30d", "custom"]
StatusCode = Literal["draft", "checking", "live", "check_failed", "closed"]
OutcomeCode = Literal["sold", "reserve_not_met", "no_bids"]

Mileage = Annotated[StrictInt, Field(ge=0, le=999_999)]
Price = Annotated[StrictInt, Field(ge=1, le=1_000_000_000)]
TITLE_MIN_LENGTH = 5
TITLE_MAX_LENGTH = 120
TitleText = Annotated[
    StrictStr,
    Field(
        max_length=TITLE_MAX_LENGTH,
        description=f"Empty, or {TITLE_MIN_LENGTH} to {TITLE_MAX_LENGTH} characters",
    ),
]
TitleOverrideText = Annotated[
    StrictStr,
    Field(
        min_length=TITLE_MIN_LENGTH,
        max_length=TITLE_MAX_LENGTH,
        description=f"{TITLE_MIN_LENGTH} to {TITLE_MAX_LENGTH} characters after trimming",
    ),
]
Description = Annotated[StrictStr, Field(max_length=5000)]


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---------- users and sessions ----------


EMAIL_MAX_LENGTH = 254


def normalized_email(value: str) -> str | None:
    """An address as accounts store it, trimmed and lower-case, or None if it is not a
    usable address under the sign-up rules. Google addresses go through the same check."""
    value = value.strip().lower()
    if len(value) > EMAIL_MAX_LENGTH or not _EMAIL.match(value):
        return None
    return value


class SignUpIn(RequestModel):
    email: Annotated[StrictStr, Field(max_length=EMAIL_MAX_LENGTH)]
    display_name: Annotated[StrictStr, Field(min_length=2, max_length=40)]
    password: Annotated[StrictStr, Field(min_length=8, max_length=256)]
    locale: Locale = "he"

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        email = normalized_email(value)
        if email is None:
            raise ValueError("invalid_email")
        return email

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


class CurrentSessionOut(BaseModel):
    """ADR 015: null for a guest. Never carries the guest cookie's value."""

    user: UserOut | None


class GoogleChallengeIn(RequestModel):
    """056 Demo B: start one Google sign-in, or link Google to the signed-in account."""

    locale: Locale
    purpose: Literal["sign_in", "link"] = "sign_in"


class GoogleChallengeOut(BaseModel):
    challenge_id: uuid.UUID
    nonce: str = Field(description="Passed to Google; must come back inside the credential")
    client_id: str
    expires_at: datetime


class GoogleCredentialIn(RequestModel):
    challenge_id: uuid.UUID
    credential: Annotated[StrictStr, Field(min_length=1, max_length=4096)]
    locale: Locale = Field(description="Must be the language the challenge started in")


# A return intent's text is what the user typed into a chat bar, held for review.
IntentText = Annotated[StrictStr, Field(min_length=1, max_length=500)]


class SellIntentIn(RequestModel):
    action: Literal["sell"]
    locale: Locale
    text: IntentText


class BidIntentIn(RequestModel):
    action: Literal["bid"]
    locale: Locale
    listing_id: uuid.UUID
    amount: Annotated[StrictInt, Field(ge=1, le=MAXIMUM_BID)]


class MessageIntentIn(RequestModel):
    action: Literal["publish_question", "contact_seller"]
    locale: Locale
    listing_id: uuid.UUID
    text: IntentText


ReturnIntentIn = Annotated[
    SellIntentIn | BidIntentIn | MessageIntentIn, Field(discriminator="action")
]


class ReturnIntentCreatedOut(BaseModel):
    handle: str = Field(description="Opaque and single-use; only this browser can redeem it")
    expires_at: datetime


class ReturnIntentRedeemIn(RequestModel):
    handle: Annotated[StrictStr, Field(min_length=1, max_length=64)]


class ReturnIntentOut(BaseModel):
    """The action to put back in front of the user for review. Nothing has been sent."""

    action: Literal["sell", "bid", "publish_question", "contact_seller"]
    locale: Locale
    destination: str = Field(description="A path on this site, without the language prefix")
    listing_id: uuid.UUID | None = None
    amount: int | None = None
    text: str | None = None


class UserContactOut(BaseModel):
    """Spec 009 NA-4: internal only, so the worker can subscribe and address a user."""

    id: uuid.UUID
    email: str
    display_name: str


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
    drive_technology: DriveTechnology | None = None
    sunroof: bool | None = Field(
        default=None,
        description="065E: the model catalog's roof window flag (ADR 016); null when unknown",
    )
    drivetrain: Literal["four_wheel", "two_wheel"] | None = Field(
        default=None, description="065E: the model catalog's drive configuration; null when unknown"
    )

    @model_validator(mode="after")
    def derive_drive_technology(self) -> SpecHighlights:
        if self.drive_technology is None and self.drive_technology_he is not None:
            self.drive_technology = DRIVE_TECHNOLOGY_FROM_HE.get(self.drive_technology_he)
        return self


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
    vin: str | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description="In the seller's own views only; buyers never see a VIN (043 GD-5)",
    )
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
    model_stats: ListingModelStatsOut | None = Field(
        default=None, description="Spec 060: about the car's model, not this car"
    )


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


class ModelStatsPublicationOut(BaseModel):
    """Spec 060 RI-3: whether a run published model comparisons."""

    status: Literal["published", "skipped", "refused", "failed"]
    reason: (
        Literal[
            "run_not_ok",
            "inputs_not_loaded",
            "mixed_data_dates",
            "older_than_published",
            "build_failed",
        ]
        | None
    )
    data_date: date | None
    cohorts: int
    variant_keys: int
    duration_s: float


class LoadRunOut(BaseModel):
    run_id: uuid.UUID
    status: Literal["running", "ok", "partial", "failed"]
    datasets: list[str]
    results: dict[str, DatasetResultOut]
    error: str | None
    started_at: datetime
    finished_at: datetime | None
    model_stats: ModelStatsPublicationOut | None = Field(
        default=None, description="Null while running or for a run before spec 060"
    )


# ---------- badges (spec 006a) ----------

DocumentStatusCode = Literal["uploaded", "read", "unreadable", "other_car"]
DocumentCheckStatusCode = Literal["pending", "reading", "done", "failed"]
DocumentTypeCode = Literal[
    "vehicle_licence",
    "claims_report",
    "insurance_policy",
    "inspection_report",
    "garage_invoice",
    "odometer_photo",
    "other",
]


FactValue = StrictBool | StrictInt | StrictStr
FactStatusCode = Literal["verified", "unverified"]
BadgeNameCode = Literal["seller", "car"]
BadgeColourCode = Literal["green", "yellow", "red", "grey"]
ReasonLevelCode = Literal["colour", "notice"]
MileageLabelCode = Literal["registry", "confirmed_by_document", "seller_reported"]


class PublicReading(TypedDict):
    date: str
    km: int


class PublicInterval(TypedDict):
    start: Annotated[str, Field(alias="from")]
    to: str


class PublicReasonParams(TypedDict, total=False):
    """051d. A closed set of parameters, including only dated values from check-only facts."""

    date: str
    precision: Literal["day", "month"]
    source: Literal["vehicle_history"]
    repair_date: str
    incident_date: str
    inspection_date: str
    claim_date: str
    since: str
    latest_visit: str
    distinct_visits: int
    damage: Literal["theft", "total_loss"]
    sections: list[str]
    flag: Literal[
        "flag.colour_changed", "flag.tyre_changed", "flag.lpg_added", "flag.structural_change"
    ]
    claims_count: int
    higher: PublicReading
    lower: PublicReading
    requested: PublicInterval
    covered: list[PublicInterval]
    uncovered: list[PublicInterval]
    covered_days: int
    requested_days: int


class ReasonOut(BaseModel):
    severity: Literal["red", "yellow", "green", "grey", "notice", "disclosure"] | MISSING = MISSING
    source_categories: (
        list[
            Literal[
                "registry",
                "seller",
                "vehicle_licence",
                "garage_invoice",
                "odometer_photo",
                "inspection_report",
                "vehicle_history",
                "verified_evidence",
            ]
        ]
        | MISSING
    ) = MISSING
    rule_id: str = Field(description="Labelled by `badge_rules.<rule_id>` in web/messages")
    level: ReasonLevelCode
    params: dict[str, Any] | PublicReasonParams = Field(
        union_mode="left_to_right",
        description="PublicReasonParams when severity is set. Legacy badges use an open object.",
    )
    fact_ids: list[uuid.UUID]


class CoverageOut(BaseModel):
    present: int
    possible: int
    missing: list[str] = Field(description="Codes for the missing sources of this badge")


class DateInterval(BaseModel):
    start: date = Field(alias="from")
    to: date


class HistoryCoverageOut(BaseModel):
    requested: DateInterval | None
    covered: list[DateInterval]
    uncovered: list[DateInterval]
    covered_days: int = Field(ge=0)
    requested_days: int = Field(ge=0)
    precision: Literal["day", "month"] | None


class DisclosureSummary(BaseModel):
    snapshot_revision: int | None = Field(default=None, exclude=True)
    seller_level: Literal[1, 2, 3] | MISSING | None = MISSING
    headline_code: str | MISSING = MISSING


DisclosureGroupCode = Literal["basics", "service", "claims"]


class BadgeColourOut(DisclosureSummary):
    # 059 RC-4: the seller badge's earned groups, from the same published revision as its level.
    completed_groups: list[DisclosureGroupCode] | MISSING = MISSING
    badge: BadgeNameCode
    colour: BadgeColourCode
    has_notice: bool


class BadgeOut(DisclosureSummary):
    completed_groups: list[DisclosureGroupCode] | MISSING = MISSING
    history_coverage: HistoryCoverageOut | MISSING = MISSING
    badge: BadgeNameCode
    colour: BadgeColourCode
    reasons: list[ReasonOut] = Field(min_length=1)
    coverage: CoverageOut


class SellerBadgeOut(BadgeOut):
    nudges: list[DocumentTypeCode] = Field(description="Documents that would improve the badge")


# ---------- listings ----------


class LocalizedText(BaseModel):
    """A listing's title or description in both languages (spec 021 L-17)."""

    he: str
    en: str


class LocalizedTitleIn(RequestModel):
    """LS-6: a language left out or empty is a copy of the other. Sent by clients from before
    059E, which wrote the title themselves; both languages empty is the same as no title."""

    he: TitleText = ""
    en: TitleText = ""

    @model_validator(mode="after")
    def _fill_missing_language(self) -> LocalizedTitleIn:
        for text in (self.he, self.en):
            if text and len(text) < TITLE_MIN_LENGTH:
                raise ValueError("title_too_short")
        self.he = self.he or self.en
        self.en = self.en or self.he
        return self

    @property
    def is_blank(self) -> bool:
        return not self.he.strip() and not self.en.strip()


class TitleOverridesIn(RequestModel):
    """059E AT-4: the seller's own title per language, saved only by Edit title. On PATCH a
    language left out is unchanged and null restores the automatic title."""

    he: TitleOverrideText | None = None
    en: TitleOverrideText | None = None

    @field_validator("he", "en", mode="before")
    @classmethod
    def _trim(cls, value: Any) -> Any:
        return " ".join(value.split()) if isinstance(value, str) else value

    def text_for(self, locale: str) -> str | None:
        return getattr(self, locale)


TitleSourceCode = Literal["legacy", "automatic", "manual"]


class LocalizedTitleSource(BaseModel):
    """059E AT-3: where each language's title came from. `legacy` keeps spec 026's display."""

    he: TitleSourceCode = "legacy"
    en: TitleSourceCode = "legacy"


def _reject_conflicting_titles(
    title: LocalizedTitleIn | None, overrides: TitleOverridesIn | None
) -> None:
    if title is not None and not title.is_blank and overrides is not None:
        raise ValueError("title_conflict")


class LocalizedDescriptionIn(RequestModel):
    """LS-6: a language left out or empty is a copy of the other; both may be empty."""

    he: Description = ""
    en: Description = ""

    @model_validator(mode="after")
    def _fill_missing_language(self) -> LocalizedDescriptionIn:
        self.he = self.he or self.en
        self.en = self.en or self.he
        return self


CustomEnd = Annotated[
    AwareDatetime,
    Field(description="UTC; 10 minutes to 30 days ahead. Only with duration `custom` (LS-9)"),
]


class ListingCreateIn(RequestModel):
    plate: StrictStr
    mileage: Mileage
    title: LocalizedTitleIn | None = Field(
        default=None, description="Before 059E only. New clients leave it out (AT-4)"
    )
    title_overrides: TitleOverridesIn | None = None
    description: LocalizedDescriptionIn = Field(default_factory=LocalizedDescriptionIn)
    starting_price: Price
    reserve_price: Price | None = None
    duration: DurationCode
    custom_ends_at: CustomEnd | None = None

    @model_validator(mode="after")
    def _one_kind_of_title(self) -> ListingCreateIn:
        _reject_conflicting_titles(self.title, self.title_overrides)
        return self


class ListingPatchIn(RequestModel):
    mileage: Mileage | None = None
    title: LocalizedTitleIn | None = Field(
        default=None, description="Before 059E only. New clients send title_overrides (AT-4)"
    )
    title_overrides: TitleOverridesIn | None = None
    description: LocalizedDescriptionIn | None = None
    starting_price: Price | None = None
    reserve_price: Price | None = None
    duration: DurationCode | None = None
    custom_ends_at: CustomEnd | None = None

    @model_validator(mode="after")
    def _one_kind_of_title(self) -> ListingPatchIn:
        _reject_conflicting_titles(self.title, self.title_overrides)
        return self


class StatusReason(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: Annotated[StrictStr, Field(min_length=1, max_length=100)]
    message: Annotated[StrictStr, Field(max_length=2000)] = ""
    details: dict[str, Any] = Field(default_factory=dict)


class TransitionIn(RequestModel):
    # Spec 002 L-live: `closed` is reached only through POST /listings/{id}/close.
    to: Literal["live", "check_failed"]
    reason: StatusReason


class SellerRef(BaseModel):
    id: uuid.UUID
    display_name: str


class WinnerRef(BaseModel):
    display_name: str


class PhotoRef(BaseModel):
    id: uuid.UUID
    url: str = Field(description="The listing-service route that streams the image")


class ListingOut(BaseModel):
    """A listing as anyone may see it: no reserve price, no email (L-R, U-6.a).

    `reserve_met` is present only when `has_reserve` is true (spec 002 B-6.a, AC-10).
    """

    id: uuid.UUID
    evaluation_revision: int | None = Field(default=None, exclude_if=lambda v: v is None)
    seller: SellerRef
    plate: str
    car: CarCard | PersonalImportCard
    needs_odometer_photo: bool = Field(
        description="L-14.a: the registry holds no mileage for this car (never tested)"
    )
    mileage: int
    title: LocalizedText
    title_source: LocalizedTitleSource = Field(
        default_factory=LocalizedTitleSource,
        description="059E: legacy titles keep spec 026's display; others show `title` as is",
    )
    description: LocalizedText
    starting_price: int
    has_reserve: bool
    duration: DurationCode
    status: StatusCode
    ends_at: datetime | None
    created_at: datetime
    # Spec 002 B-6.a
    current_price: int | None = Field(description="Highest bid; null with no bids")
    bid_count: int
    minimum_bid: int = Field(
        description="starting_price with no bids, otherwise current_price + 500 (B-2)"
    )
    server_time: datetime = Field(description="The server clock when the response was built")
    reserve_met: bool | SkipJsonSchema[None] = Field(
        default=None, description="Present only when has_reserve is true (B-12.a)"
    )
    outcome: OutcomeCode | None = Field(description="Set once closed (B-9.a)")
    final_price: int | None = Field(description="Set when outcome is sold")
    winner: WinnerRef | None = Field(description="Set when outcome is sold")
    # Spec 003 L-11.c
    photos: list[PhotoRef] = Field(
        description="In upload order; the first is the cover. Lists carry the cover only"
    )
    # Spec 006a V-1: lists carry each badge's colour; one listing carries its reasons too.
    badges: list[BadgeColourOut] = Field(description="Empty until the listing is evaluated")
    mileage_label: MileageLabelCode | None = Field(description="C-8; null until evaluated")
    registry_data_date: date | None = Field(description="C-11; set when submitted")

    @model_serializer(mode="wrap")
    def _omit_reserve_met_without_reserve(self, handler: SerializerFunctionWrapHandler):
        # No return annotation: with one, pydantic would publish the return type (a bare
        # object) as the response schema instead of the fields above.
        data = handler(self)
        if self.reserve_met is None:
            data.pop("reserve_met", None)
        return data


class SellerListingOut(ListingOut):
    """The seller's view adds the reserve, the custom end and, for check_failed, the reason."""

    reserve_price: int | None
    status_reason: StatusReason | None
    custom_ends_at: datetime | None = Field(description="Set when duration is `custom` (LS-12)")
    title_automatic: LocalizedText = Field(
        description="059E: the title Restore automatic gives each language"
    )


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


# ---------- bids (spec 002) ----------

BidAmount = Annotated[StrictInt, Field(ge=1, le=1_000_000_000, description="Whole NIS")]


class BidIn(RequestModel):
    amount: BidAmount


class BidPlacedOut(BaseModel):
    """201 for an accepted bid: the bid and the listing's new price and minimum."""

    id: uuid.UUID
    listing_id: uuid.UUID
    amount: int
    created_at: datetime
    current_price: int
    bid_count: int
    minimum_bid: int


class BidderRef(BaseModel):
    display_name: str


class BidOut(BaseModel):
    """B-6.b: one row of public bid history. Display name only, never an email."""

    id: uuid.UUID
    bidder: BidderRef
    amount: int
    created_at: datetime


class BidPage(BaseModel):
    items: list[BidOut] = Field(description="Newest first")
    page: int
    page_size: int
    total: int


class MyBidOut(BaseModel):
    """W-6.a: a listing I bid on, my highest bid, and where I stand."""

    listing: ListingOut
    my_highest_bid: int
    my_last_bid_at: datetime
    is_highest_bidder: bool = Field(description="True while I hold the highest bid")
    is_winner: bool | None = Field(description="Null until closed; then whether I won")


class MyBidPage(BaseModel):
    items: list[MyBidOut] = Field(description="Most recently bid on first")
    page: int
    page_size: int
    total: int


# ---------- photos and documents (spec 003) ----------


class PhotoOut(PhotoRef):
    content_type: Literal["image/jpeg", "image/png"]
    size_bytes: int
    created_at: datetime


GalleryItemStatus = Literal[
    "queued", "reviewing", "accepted", "needs_reference", "unclear", "rejected", "unavailable"
]
GalleryItemRole = Literal["reference", "exterior", "detail", "none"]
GalleryItemAction = Literal["none", "replace", "retake", "add_reference", "retry"]
GalleryReason = Literal[
    "non_vehicle_content",
    "screenshot_or_document",
    "unclear_subject",
    "poor_image",
    "multiple_vehicles",
    "make_conflict",
    "model_conflict",
    "paint_conflict",
    "colour_change_review",
    "insufficient_support",
    "reference_required",
    "no_connecting_evidence",
    "contradictory_cues",
    "plate_check_required",
    "image_unreadable",
    "plate_conflict",
]


class GalleryReviewItem(PhotoRef):
    """056 J2: one proposed photo and its review, for its seller only."""

    status: GalleryItemStatus
    role: GalleryItemRole = Field(description="An accepted reference is an exterior")
    reasons: list[GalleryReason] = Field(description="Empty while queued, reviewing or unavailable")
    action: GalleryItemAction


class GalleryReviewOut(BaseModel):
    """056 J2: the seller's proposed gallery, in display order, and whether it may go public.

    A live listing's `photos` stay its last accepted public set; this is the proposal."""

    revision: str = Field(
        min_length=1, description="Identifies the evidence set; stable across a reorder"
    )
    order_revision: int = Field(ge=0, description="Send it back with a reorder")
    ready: bool = Field(
        description="Every photo accepted, a surviving reference, and an accepted exterior first"
    )
    legacy: bool = Field(
        description="A published gallery from before per-photo review, with no proposal"
    )
    items: list[GalleryReviewItem]


class GalleryRetryIn(RequestModel):
    revision: str = Field(min_length=1, max_length=64)


class GalleryOrderIn(RequestModel):
    revision: str = Field(min_length=1, max_length=64)
    order_revision: int = Field(ge=0)
    photo_ids: list[uuid.UUID] = Field(min_length=1, max_length=16)


class GalleryRunIn(RequestModel):
    """The worker's review request: the revision its event names, or null for the current
    gallery during a listing check."""

    revision: str | None = Field(default=None, min_length=1, max_length=64)


class GalleryGateOut(BaseModel):
    """Whether the current gallery may go public, and the submit code that blocks it."""

    revision: str | None
    ready: bool
    code: str | None
    photo_ids: list[uuid.UUID]


class PhotoUploadOut(PhotoOut):
    gallery_review: GalleryReviewOut | None = Field(
        default=None, exclude_if=lambda v: v is None, description="056 J2, when enabled"
    )


class DocumentReceipt(BaseModel):
    """The saved file's upload metadata."""

    id: uuid.UUID
    original_filename: str
    content_type: Literal["application/pdf", "image/jpeg", "image/png"]
    size_bytes: int
    page_count: int | None = Field(description="Null for images")
    status: DocumentStatusCode = Field(description="`uploaded` until the reading is stored")
    created_at: datetime


class CheckStatusIn(RequestModel):
    """C-15: where the document is in the current check."""

    status: DocumentCheckStatusCode


class CheckStatusOut(BaseModel):
    status: DocumentCheckStatusCode


class InternalDocumentOut(DocumentReceipt):
    """For the worker and agent-service, which read the object from S3 themselves."""

    document_type: DocumentTypeCode | None = Field(description="Null until read")
    issue_date: date | None = Field(
        default=None, description="The issue date printed on the document; null when none was found"
    )
    issuer: str | None = Field(default=None, description="The issuing organisation, when read")
    check_attempt: int = Field(description="The current live document check, or zero")
    sha256: str
    s3_bucket: str
    s3_key: str


class InternalDocumentList(BaseModel):
    items: list[InternalDocumentOut] = Field(description="Oldest first")


class BidderIdsOut(BaseModel):
    user_ids: list[uuid.UUID]


class DueListingsOut(BaseModel):
    listing_ids: list[uuid.UUID]


# ---------- facts and badges (spec 006a) ----------

# 037 catalogue: identity, policy period, claims periods, claims, use, mileage, visits,
# inspection, licence safety repair (051a), equipment and notes at their per-document limits.
MAX_CATALOGUE_FIELDS = 11 + 2 + 50 + 60 + 1 + 1 + 160 + 10 + 2 + 20 + 10


class ReadingFieldIn(RequestModel):
    """One extracted field (overview section 3). Dates are YYYY-MM-DD strings."""

    name: Annotated[StrictStr, Field(min_length=1, max_length=64)]
    value: FactValue
    quote: Annotated[StrictStr, Field(max_length=2000)]
    page: Annotated[StrictInt, Field(ge=1, le=100)]
    status: FactStatusCode


class DocumentReadingIn(RequestModel):
    """What agent-service read from one document (spec 037 overview, section 3)."""

    document_id: uuid.UUID
    outcome: Literal["read", "unreadable", "other_car"]
    document_type: DocumentTypeCode | None = Field(default=None, description="Null when unreadable")
    read_method: Literal["text", "image"] | None = None
    issue_date: date | None = None
    issuer: Annotated[StrictStr, Field(max_length=200)] | None = None
    summary: Annotated[StrictStr, Field(max_length=2000)] | None = Field(
        default=None, description="Always null in catalogue readings; never stored"
    )
    unreadable_reason: Literal["illegible", "empty", "extraction_invalid"] | None = Field(
        default=None, description="Only when unreadable"
    )
    fields: list[ReadingFieldIn] = Field(default_factory=list, max_length=MAX_CATALOGUE_FIELDS)

    @model_validator(mode="after")
    def _consistent(self) -> DocumentReadingIn:
        if self.outcome == "read" and self.document_type is None:
            raise ValueError("document_type_required")
        if self.outcome == "unreadable" and self.unreadable_reason is None:
            raise ValueError("unreadable_reason_required")
        if self.fields and self.outcome != "read":
            raise ValueError("fields_not_allowed")
        return self


class ReadingStoredOut(BaseModel):
    status: DocumentStatusCode


DocumentCheckFailure = Literal["file_missing", "service_failure"]


class StartDocumentCheckIn(RequestModel):
    run: uuid.UUID


class CompleteDocumentCheckIn(StartDocumentCheckIn):
    revision: uuid.UUID | None = None
    reading: DocumentReadingIn | None = None
    failure: DocumentCheckFailure | None = None

    @model_validator(mode="after")
    def _complete_outcome(self) -> CompleteDocumentCheckIn:
        if self.failure is None and self.reading is not None and self.revision is not None:
            return self
        if self.failure is not None and self.reading is None and self.revision is None:
            return self
        raise ValueError("provide a reading with a revision, or a failure")


class LiveDocumentCheckOut(BaseModel):
    status: DocumentCheckStatusCode
    revision: uuid.UUID | None = None


class DocumentFactOut(BaseModel):
    id: uuid.UUID
    name: str
    value: FactValue
    quote: str | None
    page: int | None
    garage_registered: Literal[True] | SkipJsonSchema[None] = Field(
        default=None, exclude_if=lambda value: value is None
    )
    registered_garage_name: str | SkipJsonSchema[None] = Field(
        default=None,
        exclude_if=lambda value: value is None,
    )


class SellerDocumentFactOut(DocumentFactOut):
    status: FactStatusCode


class ListingDocumentOut(BaseModel):
    """V-1: a read document as buyers see it. Never the file, its name or its key (D-12)."""

    id: uuid.UUID
    document_type: DocumentTypeCode
    issue_date: date
    issue_date_found: bool = Field(description="False: the upload date stands in (D-9)")
    facts: list[DocumentFactOut] = Field(description="Verified facts only")


LicenceBlockCode = Literal["licence_mismatch", "licence_unconfirmed"]


class LicenceIssueOut(BaseModel):
    code: LicenceBlockCode
    plate: str | None = Field(description="Verified plate from the licence, when available")


class SellerListingDocumentOut(BaseModel):
    """V-2: every document of the seller's listing, with its status and every fact."""

    id: uuid.UUID
    original_filename: str
    status: DocumentStatusCode
    document_type: DocumentTypeCode | None
    issue_date: date | None
    issue_date_found: bool | None
    unreadable_reason: Literal["illegible", "empty", "extraction_invalid"] | None
    licence_issue: LicenceIssueOut | None = None
    facts: list[SellerDocumentFactOut]
    check_status: DocumentCheckStatusCode = Field(
        description="C-15: `pending` until the current check reads it; the public view has none"
    )
    check_attempt: int = Field(
        description="The current live document check, or zero for legacy checks"
    )
    check_failure: DocumentCheckFailure | None
    prior_result: bool = Field(description="Facts and classification are from the previous check")
    summary: str | None


class DocumentOut(DocumentReceipt, SellerListingDocumentOut):
    """The owner receipt and latest result. Never the bucket, key or a URL (D-3.a)."""


class DocumentList(BaseModel):
    items: list[DocumentOut] = Field(description="Oldest first")


class ListingFactOut(BaseModel):
    """A registry or seller fact, so a buyer can see where a reason comes from (C-12.a), and
    an answer citing it can show its label and value (spec 033 CL-1)."""

    id: uuid.UUID
    source: Literal["registry", "seller"]
    name: str
    value: FactValue
    as_of: date


ColourFamilyCode = Literal[
    "white",
    "black",
    "grey",
    "silver",
    "blue",
    "red",
    "green",
    "brown",
    "beige",
    "yellow",
    "orange",
    "gold",
    "purple",
]


class ListingModelStatsOut(BaseModel):
    """C-19, spec 060: the car's Israeli registration cohort in the registry: cars of one make,
    model type, commercial name and manufacture year, first registered that year. About the
    model, never this car. A withheld figure is null; its denominator is always given."""

    commercial_name: str = Field(description="The cohort's commercial name, upper case")
    model_type: str
    year: int = Field(description="Manufacture year, which is also the first-registration year")
    car_count: int = Field(description="Active cars in the cohort (at least 30)")
    variant_car_count: int | None = Field(
        description="Cars of this exact model code in the cohort; null under 30"
    )
    data_date: date = Field(description="Registry load date of the figures")
    built_at: datetime = Field(description="When the figures were published")
    previous_data_date: date | None = Field(
        description="The preceding published load date; null on the first publication or "
        "when the cohort was not published on it"
    )
    car_count_change: int | None = Field(description="Signed change since previous_data_date")
    km_reading_count: int = Field(description="Cars with a valid last-test reading")
    no_test_count: int = Field(description="Cars whose source mileage is zero (no test yet)")
    km_unavailable_count: int = Field(description="Cars with no usable reading otherwise")
    mileage_withheld_reason: (
        Literal["too_few_readings", "insufficient_comparable_readings"] | None
    ) = Field(
        description="Why both mileage medians are null: too few valid readings, or readings "
        "whose lease/rental share is 20+ points from the matched rows' share"
    )
    median_last_test_km: int | None = Field(description="Median valid reading, when not withheld")
    median_test_age_months: float | None = Field(
        description="Median calendar months from registration to that test, when not withheld"
    )
    timeline_count: int = Field(description="Cars with an ownership timeline")
    median_owner_count: float | None = Field(
        description="Median recorded ownership periods (start months, dealers included). "
        "Not distinct owners or the current hand"
    )
    mileage_row_count: int = Field(description="Cars with a mileage row: the leasing base")
    leasing_or_rental_count: int | None = Field(
        description="Of those, rows marked as originally leasing or rental"
    )
    leasing_or_rental_share: float | None
    open_recall_vehicles: int = Field(description="Cars with an open record on the load date")
    recall_campaigns: int = Field(
        description="Distinct open campaign ids, service campaigns included"
    )
    colour_code: ColourFamilyCode | None = Field(
        description="Most common registered colour family; null if sparse or tied"
    )
    colour_count: int | None
    colour_recognized: int = Field(description="Cars whose colour maps to a known family")


class ModelStatsOut(ListingModelStatsOut):
    """G-13, spec 060: one model key's published comparison, for agent-service."""

    make_code: str
    model_code: str
    revision: uuid.UUID = Field(
        description="The load run that published these figures. A same-day retry publishes "
        "a new revision, so text rendered from an earlier one is no longer evidence"
    )
    fresh_until: date = Field(
        description="Last day the figures may be used; later reads answer 404 no_stats"
    )


class ListingDetailOut(ListingOut):
    """One listing as anyone may see it (V-1)."""

    badges: list[BadgeOut] = Field(description="Empty until the listing is evaluated (V-3)")
    documents: list[ListingDocumentOut]
    colour_check: ColourCheckOut | None = None
    facts: list[ListingFactOut] = Field(
        description="Registry and seller facts; document facts are under `documents`"
    )
    model_stats: ListingModelStatsOut | None = Field(
        description="C-19: about the model, not this car; null when there are none"
    )


# ---------- private seller actions (spec 051c) ----------

BadgeActionKindCode = Literal["missing_evidence", "service_gap", "seller_conflict"]
BadgeActionChoiceCode = Literal[
    "dismiss",
    "reopen",
    "serviced_without_records",
    "stored_unused",
    "missed_service",
    "acknowledge_conflict",
]
BadgeActionResponseCode = Literal[
    "serviced_without_records", "stored_unused", "missed_service", "acknowledge_conflict"
]


class BadgeActionDateOut(BaseModel):
    date: date
    precision: Literal["day", "month"]


class BadgeActionPeriodOut(BaseModel):
    start: BadgeActionDateOut
    end: BadgeActionDateOut


class BadgeActionSourceOut(BaseModel):
    """One side of a contradiction. Values are the seller's entry, a field read from the
    seller's own document or the registry's value, never a file reference."""

    source: Literal["seller", "document", "registry"]
    field: str
    value: str | int
    document_type: DocumentTypeCode | None


class BadgeActionOut(BaseModel):
    id: uuid.UUID = Field(description="Opaque; private to the seller")
    kind: BadgeActionKindCode
    reason_code: str = Field(description="Labelled by `badge_actions.<reason_code>` in web")
    item: str = Field(description="The missing evidence or the contradicted field")
    affected_groups: list[str] = Field(
        description="`seller.basics`, `seller.service`, `seller.claims` or `car`"
    )
    document_types: list[DocumentTypeCode] = Field(description="Uploads that would answer it")
    missing: list[BadgeActionPeriodOut] = Field(description="Missing dates, with precision")
    source_values: list[BadgeActionSourceOut] = Field(description="Both sides of a conflict")
    blocking: bool = Field(description="A hard block: correction or replacement only")
    prompt: bool = Field(description="False: show quietly, without a request or notification")
    consequence: Literal["disclosure_gain", "car_history", "seller_red", "service_question"]
    allowed_choices: list[BadgeActionChoiceCode]
    dismissed: bool
    response: BadgeActionResponseCode | None


class BadgeActionChoiceIn(RequestModel):
    evaluation_revision: int = Field(ge=0, description="From the seller's listing detail")
    choice: BadgeActionChoiceCode
    confirmed: bool = Field(
        default=False,
        description="Required true for `missed_service` and `acknowledge_conflict`",
    )


class BadgeActionsOut(BaseModel):
    evaluation_revision: int
    badge_actions: list[BadgeActionOut]


class MileageReview(BaseModel):
    token: str
    photo_km: int | None
    capture_date: date | None
    status: Literal["current", "undated", "old", "ambiguous", "missing"]
    can_check_original: bool


class MileageCorrection(RequestModel):
    token: Annotated[StrictStr, Field(pattern="^[a-f0-9]{64}$")]
    source: Literal["photo", "manual", "check_original"]
    mileage: Mileage | None = None

    @model_validator(mode="after")
    def check_source(self) -> MileageCorrection:
        if (self.source == "manual") != (self.mileage is not None):
            raise ValueError("Only manual corrections supply mileage.")
        return self


class SellerListingDetailOut(SellerListingOut):
    """One listing as its seller sees it (V-2): nudges, every document, unverified facts."""

    mileage_review: MileageReview | None = Field(default=None, exclude_if=lambda v: v is None)

    badges: list[SellerBadgeOut] = Field(description="Empty until the listing is evaluated")
    documents: list[SellerListingDocumentOut]
    colour_check: ColourCheckOut | None = None
    facts: list[ListingFactOut] = Field(
        description="Registry and seller facts; document facts are under `documents`"
    )
    model_stats: ListingModelStatsOut | None = Field(
        description="C-19: about the model, not this car; null when there are none"
    )
    mileage_nudges: list[DocumentTypeCode] = Field(
        description="052: a current odometer photo verifies mileage"
    )
    evaluation_revision: int = Field(
        description="Spec 051c: send it back with a badge action choice"
    )
    badge_actions: list[BadgeActionOut] = Field(
        description="Spec 051c: the seller's private actions, one per gap or contradiction"
    )
    gallery_review: GalleryReviewOut | None = Field(
        default=None, exclude_if=lambda v: v is None, description="056 J2, when enabled"
    )


class LicenceMismatchOut(BaseModel):
    name: Literal["plate", "vin"]
    registry: str
    licence: str


class BlockedOut(BaseModel):
    """Why evaluate stopped a `checking` listing (C-2, spec 019 ME-1)."""

    code: Literal[LicenceBlockCode, "mileage_evidence_missing", "seller_review_required"]
    fields: list[LicenceMismatchOut] = Field(
        description="The differing licence fields; empty for other codes. "
        "Always present: a worker released before spec 019 reads it (ME-8.a)"
    )


class ModelRef(BaseModel):
    make_code: str
    model_code: str
    year: int


class EvaluateOut(BaseModel):
    """Either `blocked` (C-2, nothing written) or the stored badges and the card text."""

    blocked: BlockedOut | None
    badges: list[SellerBadgeOut] = Field(default_factory=list)
    card_text: str | None = None
    evaluation_revision: int | None = Field(default=None, exclude_if=lambda v: v is None)
    model: ModelRef | None = Field(default=None, description="Null for a personal import")


class InternalListingOut(BaseModel):
    publication_revision: int | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description="Latest published evidence. Dismissing a private prompt does not advance it.",
    )
    id: uuid.UUID
    status: StatusCode
    plate: str
    model_key: ModelRef | None = Field(description="Null for a personal import")
    check_attempt: int = Field(description="The listing's current submission (spec 017 CA-1)")
    vin: str | None = Field(
        default=None,
        description="The registry VIN, for agent-service's guard to mask (spec 043 GD-2.5)",
    )
    evaluation_revision: int = Field(
        default=0, description="Spec 051c: a re-evaluation bound to an older one is skipped"
    )


class ListingIdsOut(BaseModel):
    listing_ids: list[uuid.UUID]


# ---------- shown cars (065H) ----------

MOST_VISIBLE_FACTS = 32


class VisibleFactsIn(RequestModel):
    listing_ids: list[uuid.UUID] = Field(
        min_length=1,
        max_length=MOST_VISIBLE_FACTS,
        description="065H: 1 to 32 distinct listings the buyer has on screen",
    )

    @field_validator("listing_ids")
    @classmethod
    def _distinct(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(set(value)) != len(value):
            raise ValueError("listing ids must be distinct")
        return value


class VisibleFactOut(BaseModel):
    """The public facts a buyer may refer to a shown car by, beyond its card."""

    id: uuid.UUID
    names: list[str] = Field(
        description="Make and model as the registry writes them, both languages"
    )
    year: int | None
    colour_he: str | None = Field(description="The registry colour")
    price: int = Field(description="Current bid, or the starting price with no bids, in whole NIS")
    conflicting_photo_colour: str | None = Field(
        description="The colour the listing's photo review read, only where that review found "
        "it in conflict with the registry colour"
    )


class VisibleFactsOut(BaseModel):
    """Only listings live now; any other id is left out."""

    listings: list[VisibleFactOut]


class HealthOut(BaseModel):
    status: Literal["ok"]


# ---------- questions (spec 008a) ----------

QuestionStatusCode = Literal[
    "answered",
    "partly_answered",
    "not_provided",
    "declined",
    "failed",
    "answered_by_seller",
    "accepted_by_seller",
]
CitationKind = Literal["fact", "badge", "statement", "document", "model_stats"]
CitationScope = Literal["listing", "model"]


def _trimmed(value: str, minimum: int, maximum: int) -> str:
    """The text without surrounding whitespace, between `minimum` and `maximum` characters."""
    trimmed = value.strip()
    if len(trimmed) < minimum:
        raise ValueError("too_short")
    if len(trimmed) > maximum:
        raise ValueError("too_long")
    return trimmed


class AuctionAnswer(BaseModel):
    status: Literal["auction"]
    listing_id: uuid.UUID
    as_of: datetime
    starting_price: int
    current_price: int | None
    bid_count: int
    last_bid_amount: int | None
    last_bid_at: datetime | None
    minimum_bid: int
    started_at: datetime | None
    ends_at: datetime | None
    mixed: bool


class QuestionIn(RequestModel):
    accept_auction: StrictBool = False
    text: Annotated[StrictStr, Field(description="3 to 500 characters after trimming")]

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        return _trimmed(value, 3, 500)  # QA-1


class ReplyIn(RequestModel):
    text: Annotated[StrictStr, Field(description="1 to 1,000 characters after trimming")]

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        return _trimmed(value, 1, 1000)  # QA-8


class CitationOut(BaseModel):
    source_id: str
    kind: CitationKind
    scope: CitationScope = Field(description="`model`: about the car's model, not this car")
    quote: str = Field(description="Found word for word in the cited source")
    document_id: uuid.UUID | None = None
    document_type: DocumentTypeCode | None = None
    page: int | None = None


class SentenceOut(BaseModel):
    text: str
    citations: list[CitationOut] = Field(min_length=1)


class QuestionOut(BaseModel):
    """A question as the web app shows it. `pending` is never returned."""

    id: uuid.UUID
    listing_id: uuid.UUID
    asker_id: uuid.UUID = Field(
        description="So the page can offer the asker to remove their own question (spec 033)"
    )
    asker_display_name: str
    text: str
    language: Locale
    created_at: datetime
    status: QuestionStatusCode
    sentences: list[SentenceOut] = Field(
        description="Empty unless the status is `answered`, `partly_answered` or "
        "`accepted_by_seller`, or `answered_by_seller` after `partly_answered`"
    )
    suggested_document_type: DocumentTypeCode | None = Field(
        description="The document that would answer the unanswered part: private guidance "
        "for the listing's seller, so null on every route a buyer or visitor reads (059D BA-4)"
    )
    unanswered_note: str | None = Field(
        description="`partly_answered` only: what is still unanswered, in the assistant's "
        "words and the question's language. Kept after the seller replies or publishes the "
        "answer as it is"
    )
    seller_reply: str | None
    seller_replied_at: datetime | None = Field(description="The first reply; an edit keeps it")
    seller_reply_edited_at: datetime | None = Field(
        description="The last edit of the reply (spec 033 QM-7); null if never edited"
    )


class QuestionPage(BaseModel):
    items: list[QuestionOut] = Field(description="Newest first")
    page: int
    page_size: int
    total: int


class AwaitingReplyOut(QuestionOut):
    listing_title: LocalizedText


class AwaitingReplyList(BaseModel):
    items: list[AwaitingReplyOut] = Field(description="Oldest first")


class TranslationIn(RequestModel):
    part: Literal["question", "reply"] = Field(description="The question's text or its reply")
    target: Locale = Field(description="The site language to translate into")


class TranslationOut(BaseModel):
    text: str


# ---------- the call to agent-service (spec 008, section 4) ----------


class ContextListing(BaseModel):
    id: uuid.UUID
    model_key: ModelRef | None = Field(description="Null for a personal import")
    model_stats_revision: uuid.UUID | None = Field(
        description="Spec 060: revision of the model comparison served for this car now. "
        "Null when none is served, so no model statistics chunk may be used"
    )
    document_revisions: dict[uuid.UUID, uuid.UUID | None] = Field(
        description="Accepted chunk revisions for read documents. Null selects legacy chunks."
    )


class ContextCatalog(BaseModel):
    """Spec 063B: a fact read from the Ministry model catalog for this listing's exact model
    key. Its id is derived, never a stored fact row, unless it repeats one."""

    key: str = Field(description="The dictionary's canonical key, e.g. catalog.halon_bagg_ind")
    source_field: str = Field(description="The catalog column, in its source spelling")
    policy: Literal["T", "N", "B", "R"]
    catalog_date: date | None = Field(description="The catalog load the value was read from")
    revision: str = Field(description="The dictionary revision")
    explicit: bool = Field(description="The question names this field")


class ContextFact(BaseModel):
    id: uuid.UUID
    source: Literal["registry", "seller", "document"]
    name: str
    value: FactValue
    as_of: date | None
    mileage_label: MileageLabelCode | None = Field(default=None, exclude_if=lambda v: v is None)
    document_id: uuid.UUID | None = None
    document_type: DocumentTypeCode | None = None
    quote: str | None = None
    page: int | None = None
    catalog: ContextCatalog | None = Field(default=None, exclude_if=lambda v: v is None)


class ContextReason(BaseModel):
    text: str | None = Field(default=None, exclude_if=lambda v: v is None)
    rule_id: str
    level: ReasonLevelCode
    params: dict[str, Any]


class ContextBadge(BaseModel):
    badge: BadgeNameCode
    colour: BadgeColourCode
    reasons: list[ContextReason]


class ContextStatement(BaseModel):
    question_id: uuid.UUID
    question_text: str
    reply_text: str
    replied_at: datetime


class AnswerRequest(BaseModel):
    """QA-6: what a buyer may see of the listing, and nothing else (NF-24)."""

    question_id: uuid.UUID
    text: str
    language: Locale
    listing: ContextListing
    facts: list[ContextFact]
    badges: list[ContextBadge]
    statements: list[ContextStatement]


class AnswerCitation(BaseModel):
    source_id: str
    kind: CitationKind
    scope: CitationScope
    quote: str
    document_id: uuid.UUID | None = None
    page: int | None = None


class AnswerSentence(BaseModel):
    text: str
    citations: list[AnswerCitation] = Field(min_length=1)


class AnswerResult(BaseModel):
    """agent-service's `200` body. listing-service adds each citation's document type."""

    outcome: Literal["answered", "partly_answered", "not_provided", "declined"]
    sentences: list[AnswerSentence] = Field(default_factory=list)
    suggested_document_type: DocumentTypeCode | None = None
    unanswered_note: str | None = None

    @model_validator(mode="after")
    def _cited_outcome_has_text(self) -> AnswerResult:
        """Spec 063B: an answer with no sentence, or a blank one, would show the buyer
        nothing; it is read as a broken answer, never stored."""
        cited = self.outcome in ("answered", "partly_answered")
        if cited and not self.sentences:
            raise ValueError(f"{self.outcome} without sentences")
        if any(not sentence.text.strip() for sentence in self.sentences):
            raise ValueError("a blank sentence")
        return self


# ---------- notifications (spec 009a) ----------

NotificationKindCode = Literal[
    "listing_live",
    "check_failed",
    "outbid",
    "question_for_seller",
    "question_answered",
    "auction_won",
    "auction_sold",
    "auction_unsold",
    "bid_received",
    "listing_changed",
]


class OutbidParams(RequestModel):
    amount: BidAmount


class BidReceivedParams(RequestModel):
    amount: BidAmount
    bidder_id: uuid.UUID


class BadgeChange(RequestModel):
    badge: BadgeNameCode
    previous: BadgeColourCode = Field(alias="from")
    to: BadgeColourCode


class ListingChangedParams(RequestModel):
    evidence_changed: bool = Field(default=False, exclude_if=lambda value: not value)
    documents_added: list[DocumentTypeCode]
    documents_removed: list[DocumentTypeCode]
    badge_changes: list[BadgeChange]

    @field_validator("badge_changes", mode="before")
    @classmethod
    def _discard_removed_badges(cls, changes: Any) -> Any:
        if not isinstance(changes, list):
            return changes
        removed = ("identity", "history", "condition")
        return [
            change
            for change in changes
            if not isinstance(change, dict) or change.get("badge") not in removed
        ]


class QuestionParams(RequestModel):
    question_id: uuid.UUID


class UnsoldParams(RequestModel):
    outcome: Literal["no_bids", "reserve_not_met"]


class NoParams(RequestModel):
    pass


# I-9.b: only what the event carries and the database does not.
NOTIFICATION_PARAMS: dict[str, type[RequestModel]] = {
    "listing_live": NoParams,
    "check_failed": NoParams,
    "outbid": OutbidParams,
    "question_for_seller": QuestionParams,
    "question_answered": NoParams,
    "auction_won": NoParams,
    "auction_sold": NoParams,
    "auction_unsold": UnsoldParams,
    "bid_received": BidReceivedParams,
    "listing_changed": ListingChangedParams,
}


class NotificationIn(RequestModel):
    event_id: uuid.UUID
    user_id: uuid.UUID
    kind: NotificationKindCode
    listing_id: uuid.UUID
    params: dict[str, Any] = Field(
        default_factory=dict,
        description=(
            "outbid: {amount}; question_for_seller: {question_id}; "
            "auction_unsold: {outcome}; bid_received: {amount, bidder_id}; "
            "listing_changed: {documents_added, documents_removed, badge_changes} "
            "with badge changes as {badge, from, to}; every other kind: {}"
        ),
    )

    @model_validator(mode="after")
    def _params_fit_kind(self) -> NotificationIn:
        model = NOTIFICATION_PARAMS[self.kind]
        try:
            self.params = model.model_validate(self.params).model_dump(mode="json", by_alias=True)
        except ValueError as exc:
            raise ValueError(f"params do not fit kind {self.kind}") from exc
        return self


class NotificationOut(BaseModel):
    id: uuid.UUID
    sent: bool
    subject: str = Field(
        description="In the recipient's language; one line, under 100 characters (SNS Subject)"
    )
    body: str = Field(description="Plain text; starts with the subject line")


class MyNotificationOut(BaseModel):
    id: uuid.UUID
    kind: NotificationKindCode
    listing_id: uuid.UUID
    listing_title: LocalizedText
    subject: str
    body: str
    read: bool
    created_at: datetime
    path: str = Field(description="Site path and optional fragment, without the locale prefix")


class MyNotificationPage(BaseModel):
    items: list[MyNotificationOut] = Field(description="Newest first")
    page: int
    page_size: int
    total: int
    unread_count: int


class UnreadCountOut(BaseModel):
    unread_count: int


# ---------- find me a car (spec 015b) ----------


class FindFilters(RequestModel):
    """F-1: the typed filter set, shared by find and the public list route. Every field is
    optional; a list means "any of". Unset fields are left out of the JSON."""

    min_seller_level: StrictInt | None = Field(
        default=None, ge=1, le=3, exclude_if=lambda v: v is None
    )

    max_price: Annotated[StrictInt, Field(ge=1, description="NIS")] | None = None
    min_year: Annotated[StrictInt, Field(ge=1900, le=2100)] | None = None
    body_type: Annotated[list[BodyType], Field(min_length=1)] | None = None
    fuel: Annotated[list[Fuel], Field(min_length=1)] | None = None
    gearbox: Gearbox | None = None
    min_seats: Annotated[StrictInt, Field(ge=2, le=9)] | None = None
    max_owners: Annotated[StrictInt, Field(ge=1, le=9)] | None = None
    make: Annotated[StrictStr, Field(min_length=1, max_length=100)] | None = None
    no_red: StrictBool | None = None
    green: (
        Annotated[list[BadgeNameCode], Field(min_length=1, description="Each named badge is green")]
        | None
    ) = None

    @model_serializer(mode="wrap")
    def _omit_unset_filters(self, handler: SerializerFunctionWrapHandler):
        return {name: value for name, value in handler(self).items() if value is not None}


Powertrain = Literal["battery_electric", "hybrid", "plug_in_hybrid"]
CarCategory = Literal["sports", "hot_hatch"]
ShortName = Annotated[StrictStr, Field(min_length=1, max_length=40)]
NameList = Annotated[list[ShortName], Field(min_length=1, max_length=5)]
# A registry model or trim name has Latin letters or digits ("COROLLA", "MX5", "S LINE").
RegistryName = Annotated[StrictStr, Field(min_length=1, max_length=40, pattern="[0-9A-Za-z]")]
RegistryNameList = Annotated[list[RegistryName], Field(min_length=1, max_length=5)]


class _OmitUnset(BaseModel):
    @model_serializer(mode="wrap")
    def _omit_unset(self, handler: SerializerFunctionWrapHandler):
        return {name: value for name, value in handler(self).items() if value is not None}


BrandOrigin = Literal["german", "japanese", "korean", "french", "italian", "american"]
ExteriorColor = Literal[
    "red", "blue", "white", "black", "grey", "silver", "green", "yellow", "orange", "brown"
]


class _RegistryConditions(_OmitUnset):
    brand_origin: Annotated[list[BrandOrigin], Field(min_length=1)] | None = None
    exclude_brand_origin: Annotated[list[BrandOrigin], Field(min_length=1)] | None = None
    exterior_color: Annotated[list[ExteriorColor], Field(min_length=1)] | None = None
    exclude_exterior_color: Annotated[list[ExteriorColor], Field(min_length=1)] | None = None


CatalogValue = StrictBool | StrictInt | Annotated[StrictStr, Field(min_length=1, max_length=120)]


class CatalogCondition(RequestModel):
    """Spec 063C: one alternative of a catalog group, checked against the dictionary again
    here before any SQL is built (B `eq`, N `eq`/`min`/`max` inclusive, T `eq`/`ne`)."""

    key: Annotated[StrictStr, Field(min_length=1, max_length=80)]
    op: Literal["eq", "ne", "min", "max"]
    value: CatalogValue | Annotated[list[CatalogValue], Field(min_length=1, max_length=8)]

    @model_validator(mode="after")
    def _allowed(self) -> CatalogCondition:
        try:
            check_condition(self.key, self.op, self.value)
        except CatalogError as exc:
            raise ValueError(exc.code) from exc
        return self


class CatalogGroup(RequestModel):
    """Spec 063C: 1 to 8 alternatives; any one satisfies the group."""

    any_of: Annotated[list[CatalogCondition], Field(min_length=1, max_length=MAX_ALTERNATIVES)]

    @property
    def id(self) -> str:
        """Stable and language independent: the same group always has the same id."""
        return group_id(condition.model_dump() for condition in self.any_of)


CatalogGroups = Annotated[list[CatalogGroup], Field(min_length=1, max_length=MAX_GROUPS)]


def _distinct_groups(groups: list[CatalogGroup] | None) -> list[CatalogGroup] | None:
    if groups is not None and len({group.id for group in groups}) != len(groups):
        raise ValueError("duplicate catalog group")
    return groups


class FindConstraints(_RegistryConditions):
    """Spec 050.2: hard conditions F-1 has no field for, as agent-service sends them. Bounds
    are inclusive whole units; a list means "any of", an `exclude_` list "none of". A car
    with an unknown value never matches (048 S3)."""

    model_config = ConfigDict(extra="forbid")

    min_price: Annotated[StrictInt, Field(ge=1)] | None = None
    min_mileage_km: Annotated[StrictInt, Field(ge=0, le=999_999)] | None = None
    max_mileage_km: Annotated[StrictInt, Field(ge=0, le=999_999)] | None = None
    max_year: Annotated[StrictInt, Field(ge=1900, le=2100)] | None = None
    max_seats: Annotated[StrictInt, Field(ge=2, le=9)] | None = None
    min_owners: Annotated[StrictInt, Field(ge=1, le=9)] | None = None
    min_horsepower: Annotated[StrictInt, Field(ge=1, le=2000)] | None = None
    max_horsepower: Annotated[StrictInt, Field(ge=1, le=2000)] | None = None
    makes: NameList | None = None
    exclude_makes: NameList | None = None
    models: RegistryNameList | None = None
    exclude_models: RegistryNameList | None = None
    trims: RegistryNameList | None = None
    exclude_fuel: Annotated[list[Fuel], Field(min_length=1)] | None = None
    exclude_body_type: Annotated[list[BodyType], Field(min_length=1)] | None = None
    powertrain: Annotated[list[Powertrain], Field(min_length=1)] | None = None
    category: CarCategory | None = None
    exclude_category: Literal["sports"] | None = None
    catalog: CatalogGroups | None = Field(
        default=None, description="Spec 063C: catalog groups, each required (AND of ORs)"
    )

    @field_validator("catalog")
    @classmethod
    def _distinct_catalog(cls, groups: list[CatalogGroup] | None) -> list[CatalogGroup] | None:
        return _distinct_groups(groups)


class FindPreferences(_RegistryConditions):
    """Spec 050.2, 048 S4: conditions that only move a car up the order."""

    model_config = ConfigDict(extra="forbid")

    max_price: Annotated[StrictInt, Field(ge=1)] | None = None
    max_owners: Annotated[StrictInt, Field(ge=1, le=9)] | None = None
    min_year: Annotated[StrictInt, Field(ge=1900, le=2100)] | None = None
    max_mileage_km: Annotated[StrictInt, Field(ge=0, le=999_999)] | None = None
    fuel: Annotated[list[Fuel], Field(min_length=1)] | None = None
    exclude_fuel: Annotated[list[Fuel], Field(min_length=1)] | None = None
    powertrain: Annotated[list[Powertrain], Field(min_length=1)] | None = None
    body_type: Annotated[list[BodyType], Field(min_length=1)] | None = None
    gearbox: Gearbox | None = None
    make: ShortName | None = None
    green: Annotated[list[BadgeNameCode], Field(min_length=1)] | None = None
    catalog: CatalogGroups | None = Field(
        default=None, description="Spec 063C: catalog groups, one point each when met"
    )
    signals: Annotated[list[Signal], Field(min_length=1, max_length=len(SIGNALS))] | None = Field(
        default=None, description="Specs 063C, 065F: reviewed soft signals, one point each"
    )

    @field_validator("catalog")
    @classmethod
    def _distinct_catalog(cls, groups: list[CatalogGroup] | None) -> list[CatalogGroup] | None:
        return _distinct_groups(groups)

    @field_validator("signals")
    @classmethod
    def _distinct_signals(cls, signals: list[str] | None) -> list[str] | None:
        if signals is not None and len(set(signals)) != len(signals):
            raise ValueError("duplicate signal")
        return signals


UnsupportedTopic = Literal[
    "reliability",
    "safety",
    "family",
    "city",
    "luxury",
    "economy",
    "driving_enjoyment",
    "accident_free",
    "future_repairs",
    "insurance_cost",
    "winning_price",
    "driving_range",
    "foreign_currency",
    "combined_alternatives",
    "engine_size",
    "opening_price",
    "styling",
    "roof_detail",
    "child_seats",
    "contradiction",
    "other",
]


class UnsupportedRequest(BaseModel):
    topic: UnsupportedTopic
    required: bool


class Ambiguity(BaseModel):
    kind: Literal[
        "bare_number",
        "distance_kind",
        "price_tolerance",
        "gearbox_conflict",
        "towing",
        "vague_style",
        "roof_kind",
        "equipment",
    ]
    amount: Annotated[int, Field(ge=0, le=99_999_999)] | None = None
    unit: Literal["km", "mi"] | None = None
    thousands: bool = False
    # 063C: the catalog key an `equipment` question is about.
    key: str | None = None


class FindCriterion(BaseModel):
    key: str = Field(
        description="Condition key, e.g. brand_origin, exterior_color or their exclude_ forms"
    )
    label: str = Field(description="The condition in the request's language")


class FindChoice(BaseModel):
    label: str = Field(description="What choosing it means, in the request's language")
    text: str = Field(description="The full revised request to search with, prior conditions kept")


class FindClarification(BaseModel):
    question: str = Field(description="One question in the request's language")
    choices: list[FindChoice] = Field(description="Explicit answers; may be empty")


FindPurpose = Literal["search", "watch"]


class FindIn(RequestModel):
    text: Annotated[StrictStr, Field(description="1 to 500 characters after trimming")]
    purpose: FindPurpose = Field(
        default="search",
        description="056I: `watch` reads the words as a new-listing watch: the same parse "
        "and allowance as a search, but nothing is searched or sold and `results` is empty",
    )

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        return _trimmed(value, 1, 500)


class FindResultOut(BaseModel):
    listing: ListingOut = Field(description="The same card object the browse list returns")
    why: str = Field(description="Why it matches, in the request's language (FB-6)")


FindIntent = Literal["find", "sell"]
# 065P: an explicit order; `relevance` is the default order.
FindSort = Literal[
    "relevance",
    "price_asc",
    "price_desc",
    "year_desc",
    "year_asc",
    "mileage_asc",
    "mileage_desc",
    "documentation_desc",
]

WatchRefusal = Literal["ambiguous", "unsupported", "unknown_make", "contradictory", "empty"]
WholeShekels = Annotated[int, Field(ge=1, description="Whole NIS, inclusive")]
ModelYear = Annotated[int, Field(ge=1900, le=2100, description="Inclusive")]


class WatchCriteria(_OmitUnset):
    """056I: a new-listing watch, version 1, over `listing.live`'s `opening_price` and
    `match` facts only. Unset fields are left out. Dimensions are ANDed; a list means "any
    of", an `exclude_` list "none of". A fact the event leaves null never satisfies a set
    field, an exclusion included. The browser keeps this object, never the words."""

    model_config = ConfigDict(extra="forbid")

    version: Literal[1]
    body_type: list[BodyType] | None = None
    exclude_body_type: list[BodyType] | None = None
    make_code: list[Annotated[str, Field(pattern=r"^[0-9a-z_]+$")]] | None = Field(
        default=None, description="Equal to `match.make_code`"
    )
    exclude_make_code: list[Annotated[str, Field(pattern=r"^[0-9a-z_]+$")]] | None = None
    model_family_code: list[Annotated[str, Field(pattern=r"^[0-9A-Z]+$")]] | None = Field(
        default=None,
        description="`match.model_family_code` starts with one of these and no digit follows",
    )
    min_year: ModelYear | None = None
    max_year: ModelYear | None = None
    fuel: list[Fuel] | None = Field(
        default=None, description="`match.fuel` or `match.also_matches_fuel` is one of these"
    )
    exclude_fuel: list[Fuel] | None = Field(
        default=None,
        description="Already widened as find widens it: excluding petrol lists "
        "`hybrid_petrol` too. Neither `match.fuel` nor `match.also_matches_fuel` is listed",
    )
    gearbox: Gearbox | None = None
    min_seats: Annotated[int, Field(ge=2, le=9)] | None = None
    min_price: WholeShekels | None = Field(default=None, description="Of `opening_price`")
    max_price: WholeShekels | None = Field(
        default=None, description='Of `opening_price`; "under ₪150,000" is 149999'
    )


class WatchChip(BaseModel):
    key: str = Field(description="The `WatchCriteria` field it shows")
    label: str


class WatchChips(BaseModel):
    he: list[WatchChip]
    en: list[WatchChip]


class FindWatch(BaseModel):
    """056I: whether the words make a watch. `ready` carries the criteria and the chips to
    preview in both languages; `refused` carries why, and the previous watch stays."""

    status: Literal["ready", "refused"]
    criteria: WatchCriteria | None = None
    chips: WatchChips | None = None
    reason: WatchRefusal | None = None
    unsupported: list[str] = Field(
        default_factory=list,
        description="With `unsupported` or `unknown_make`: each condition key a watch cannot "
        "hold, such as `max_mileage_km`, `prefer.fuel`, `topic.reliability`, `query` or "
        "`intent.sell`",
    )
    message: str | None = Field(
        default=None, description="Why it was refused, in the request's language"
    )


FIND_GUIDANCE_FIELDS = {"criteria", "clarification", "alternatives", "notices", "watch"}


class FindOut(BaseModel):
    intent: FindIntent = Field(
        description="`sell`: the visitor wants to sell a car of their own, so nothing was searched"
    )
    filters: FindFilters = Field(description="The filters that were applied")
    language: Locale = Field(description="The language the request is written in")
    ranking: Literal["blended", "trust_only"]
    results: list[FindResultOut] = Field(description="At most 5, best first, exact matches only")
    more: list[FindResultOut] = Field(
        default_factory=list,
        description="Spec 058 SA-1: the exact matches after the first five, in the same order; "
        "empty when `results` has fewer than five",
    )
    criteria: list[FindCriterion] = Field(
        default_factory=list,
        description="Spec 050.2: conditions beyond `filters` that were applied, preferences "
        "included",
    )
    clarification: FindClarification | None = Field(
        default=None,
        description="Spec 050.2: when set, nothing was searched and `results` is empty",
    )
    alternatives: list[FindChoice] = Field(
        default_factory=list,
        description="Spec 050.2: with no exact match, searches that relax one named condition",
    )
    notices: list[str] = Field(
        default_factory=list, description="Spec 050.2: plain text caveats and ignored wishes"
    )
    watch: FindWatch | None = Field(
        default=None,
        description="056I: always set for `purpose=watch`; on a search, set only when the "
        "search can become a watch as it stands (`status` is `ready`)",
    )
    sort: FindSort = Field(
        default="relevance",
        description="065P: the order applied to every match before `results` and `more` "
        "were cut from it",
    )
    total_matches: int = Field(
        default=0,
        ge=0,
        description="065P: every live listing meeting the request's hard conditions, counted "
        "before the display limits; `results` and `more` are its first ones in `sort` order",
    )
    family: bool = Field(
        default=False, description="065P, 065Q: whether the family car condition was applied"
    )

    @model_serializer(mode="wrap")
    def _omit_empty_guidance(self, handler: SerializerFunctionWrapHandler):
        """Spec 050.2's and 056I's fields are left out when they say nothing, so a plain
        search reads exactly as it did before them."""
        return {
            name: value
            for name, value in handler(self).items()
            if name not in FIND_GUIDANCE_FIELDS or value
        }


# ---------- the calls to agent-service for find (spec 015, section 4) ----------


class TranslationRequest(BaseModel):
    """agent-service's `POST /internal/v1/translations` body (spec 040b TR-4)."""

    text: str
    target: Locale


class FindFiltersRequest(BaseModel):
    text: str
    # Left out of a search's body, so agent-service sees exactly what it saw before 056I.
    purpose: FindPurpose = Field(default="search", exclude_if=lambda value: value == "search")


class FindFiltersResult(BaseModel):
    """agent-service's `200` body; its `dropped` list is not needed here."""

    filters: FindFilters
    query: str
    language: Locale
    # Spec 024 SA-1: an agent-service without the field is still a find.
    intent: FindIntent = "find"
    # Spec 050.2: absent from an agent-service that predates it.
    constraints: FindConstraints = Field(default_factory=FindConstraints)
    preferences: FindPreferences = Field(default_factory=FindPreferences)
    unsupported: list[UnsupportedRequest] = Field(default_factory=list)
    ambiguity: Ambiguity | None = None
    # 065P: absent from an agent-service that predates it.
    sort: FindSort | None = None


class CardRankRequest(BaseModel):
    revisions: dict[uuid.UUID, int] | None = Field(default=None, exclude_if=lambda v: v is None)
    query: str
    listing_ids: list[uuid.UUID]
    top_k: int
    mode: Literal["fused"] = "fused"


class CardRankHit(BaseModel):
    listing_id: uuid.UUID


class CardRankResults(BaseModel):
    results: list[CardRankHit] = Field(description="Best match first")


# ---------- the generated listing text (spec 021b) ----------


# 065E: the longest seller request a listing text rewrite takes.
LISTING_TEXT_INSTRUCTION_MAX_LENGTH = 300


class ListingTextTitleIn(RequestModel):
    he: Annotated[StrictStr, Field(max_length=TITLE_MAX_LENGTH)]
    en: Annotated[StrictStr, Field(max_length=TITLE_MAX_LENGTH)]


class ListingTextDescriptionIn(RequestModel):
    he: Description
    en: Description


class ListingTextCurrentIn(RequestModel):
    """The copy the seller sees now, in both languages, as a draft to rewrite."""

    title: ListingTextTitleIn
    description: ListingTextDescriptionIn


class ListingTextEditIn(RequestModel):
    """065E: rewrite the current copy as the seller asks. The request and the current copy
    are data: every fact still comes from the registry, and no term can change."""

    instruction: Annotated[
        StrictStr, Field(min_length=1, max_length=LISTING_TEXT_INSTRUCTION_MAX_LENGTH)
    ]
    current: ListingTextCurrentIn


class ListingTextIn(RequestModel):
    plate: StrictStr
    mileage: Mileage
    edit: ListingTextEditIn | None = None


class ListingTextOut(BaseModel):
    """The title and description the model wrote. agent-service answers with the same body
    (spec 021, section 5.1)."""

    title: LocalizedText
    description: LocalizedText


class ListingTextFacts(BaseModel):
    """What agent-service gets: the car card without plate, VIN and owners (LT-3)."""

    car: dict[str, Any]
    mileage: int
    today: date = Field(description="Today in Israel time")
    edit: ListingTextEditIn | None = Field(default=None, exclude_if=lambda value: value is None)


# ---------- sell in chat (spec 024b) ----------

SellField = Literal["plate", "mileage", "starting_price", "reserve_price", "duration"]
RequiredSellField = Literal["plate", "mileage", "starting_price", "duration"]
ChatDuration = Literal["10m", "1h", "24h", "7d", "30d"]
PlateDigits = Annotated[StrictStr, Field(pattern=r"^[0-9]{7,8}$")]


class SellDraft(RequestModel):
    """The values the sell chat has collected; the browser carries it between turns (SL-4).
    Unset fields are left out of the JSON."""

    plate: (
        Annotated[StrictStr, Field(description="7 or 8 digits; dashes and spaces are ignored")]
        | None
    ) = None
    mileage: Mileage | None = None
    starting_price: Price | None = None
    reserve_price: Price | None = None
    duration: ChatDuration | None = None

    @field_validator("plate")
    @classmethod
    def _plate(cls, value: str | None) -> str | None:
        if value is None:
            return None
        digits = normalize_plate(value)
        if digits is None:
            raise ValueError("invalid_plate")
        return digits

    @model_serializer(mode="wrap")
    def _omit_unset_fields(self, handler: SerializerFunctionWrapHandler):
        return {name: value for name, value in handler(self).items() if value is not None}


class SellTurnIn(RequestModel):
    text: Annotated[StrictStr, Field(description="0 to 500 characters after trimming")]
    draft: SellDraft = Field(default_factory=SellDraft)
    asked: Annotated[
        list[SellField], Field(max_length=5, description="The fields the chat last asked for")
    ] = Field(default_factory=list)
    listing_id: uuid.UUID | None = Field(
        default=None, description="The seller's own open listing the chat is about"
    )

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        return _trimmed(value, 0, 500)


class SellProblem(BaseModel):
    field: SellField | None = Field(description="Null for a problem with no field")
    code: str = Field(
        description=(
            "A plate lookup outcome, plate_already_listed, plate_required_first, "
            "listing_limit_reached, mileage_below_registry, starting_price_too_low, "
            "starting_price_too_high, reserve_price_too_high, reserve_below_start or "
            "duration_not_offered"
        )
    )


class SellTurnOut(BaseModel):
    draft: SellDraft
    car: CarCard | PersonalImportCard | None = Field(
        description="The registry card, as the plate lookup returns it"
    )
    listing: SellerListingOut | None = Field(
        description="The caller's own open listing for this car"
    )
    missing: list[RequiredSellField] = Field(description="The fields still needed, in this order")
    problems: list[SellProblem]
    ready: bool
    model_stats: ListingModelStatsOut | None = Field(
        default=None, description="Spec 060: for a new car only; about the model, not this car"
    )


class PlatePhotoOut(BaseModel):
    plate: str | None = Field(description="Digits only; null when no plate could be read")


# ---------- 065C: what a seller's file is, before it is stored ----------

FileKind = Literal["gallery", "licence", "odometer", "document", "uncertain"]
InspectionReason = Literal[
    "unclear_image", "mixed_content", "trip_meter", "miles", "model_reply_invalid"
]


class FileInspectionOut(BaseModel):
    """Never names the plate the file shows: only whether it is the draft's car."""

    kind: FileKind = Field(description="Where the file belongs; uncertain is never the gallery")
    mileage_km: int | None = Field(
        description="An odometer's total in km, read without doubt; null otherwise"
    )
    plate_match: Literal["match", "mismatch", "unknown"] = Field(
        description="Whether a plate read from the file is the draft's plate"
    )
    reason: InspectionReason | None = Field(
        description="Why the kind is uncertain or an odometer gave no km; null otherwise"
    )


# ---------- 059F: private seller drafts before a listing exists ----------

DraftStepCode = Literal[
    "photos", "mileage", "starting_price", "reserve_price", "duration", "documents"
]
NextDraftStep = Literal[
    "photos", "mileage", "starting_price", "reserve_price", "duration", "documents", "review"
]
MissingDraftTerm = Literal["mileage", "starting_price", "duration", "custom_ends_at"]
DraftTitleSource = Literal["automatic", "manual"]


class SellDraftStartIn(RequestModel):
    plate: Annotated[StrictStr, Field(description="7 or 8 digits; dashes and spaces are ignored")]
    operation_id: uuid.UUID = Field(description="New for each Sell this car; reused on retry")


class DraftDescriptionIn(RequestModel):
    """059F PD-3: only the languages sent change; the other keeps its saved text. A first
    description, or an empty language, takes the other language's text, as on the sell form
    (LS-6)."""

    he: Description = ""
    en: Description = ""


class SellDraftPatchIn(RequestModel):
    """PD-3: only the fields sent change. Null clears a value; plate and owner never change."""

    expected_revision: Annotated[StrictInt, Field(ge=1)]
    operation_id: uuid.UUID = Field(description="New for each change; reused on retry")
    mileage: Mileage | None = None
    starting_price: Price | None = None
    reserve_price: Price | None = None
    duration: DurationCode | None = None
    custom_ends_at: CustomEnd | None = None
    title_overrides: TitleOverridesIn | None = Field(
        default=None, description="Per language; null for one language restores the automatic"
    )
    description: DraftDescriptionIn | None = Field(
        default=None, description="Per language; null clears both"
    )
    deferred_steps: (
        Annotated[list[DraftStepCode], Field(max_length=6, description="Replaces the set")] | None
    ) = None
    gallery_order: (
        Annotated[
            list[uuid.UUID],
            Field(max_length=8, description="059G: every gallery file ID; the first is the cover"),
        ]
        | None
    ) = None

    @field_validator("deferred_steps")
    @classmethod
    def _distinct_steps(cls, value: list[str] | None) -> list[str] | None:
        if value is not None and len(set(value)) != len(value):
            raise ValueError("duplicate_step")
        return value


class SellDraftTerms(BaseModel):
    """The auction terms the seller has given. A term not given yet is left out."""

    mileage: int | None = None
    starting_price: int | None = None
    reserve_price: int | None = None
    duration: DurationCode | None = None
    custom_ends_at: datetime | None = None

    @model_serializer(mode="wrap")
    def _omit_unknown_terms(self, handler: SerializerFunctionWrapHandler):
        return {name: value for name, value in handler(self).items() if value is not None}


class DraftTitleSources(BaseModel):
    he: DraftTitleSource
    en: DraftTitleSource


DraftFilePurposeCode = Literal["gallery", "odometer", "document"]
DraftFileStatus = Literal[
    "queued",
    "reviewing",
    "accepted",
    "needs_reference",
    "unclear",
    "rejected",
    "unavailable",
    "stored",
]


class DraftFileOut(BaseModel):
    """059G DF-2: one private file of a draft, for its owner only. Never its storage key."""

    id: uuid.UUID
    purpose: DraftFilePurposeCode
    position: int = Field(description="Order within the gallery or the evidence; 1 is first")
    original_filename: str
    content_type: Literal["application/pdf", "image/jpeg", "image/png"]
    size_bytes: int
    page_count: int | None = Field(description="Null for images")
    received_at: datetime = Field(description="When the file was received; kept on the listing")
    status: DraftFileStatus = Field(
        description="A gallery file's review (056 J2); evidence is `stored` until a submitted "
        "listing reads it"
    )
    role: GalleryItemRole
    reasons: list[GalleryReason]
    action: GalleryItemAction


class DraftFileUploadOut(BaseModel):
    file: DraftFileOut
    revision: int = Field(description="The draft's revision after this upload")


class SellDraftCompleteIn(RequestModel):
    """059G DF-5: make the draft an ordinary private listing draft. Nothing is checked or
    published until the seller submits that listing."""

    expected_revision: Annotated[StrictInt, Field(ge=1)]
    operation_id: uuid.UUID = Field(description="New for each attempt; reused on retry")


class SellDraftOut(BaseModel):
    """PD-4: the owner's private draft. Never shown to anyone else."""

    kind: Literal["intake"] = "intake"
    id: uuid.UUID
    revision: int
    state: Literal["open"] = "open"
    car: CarCard | PersonalImportCard = Field(description="The registry card, without the VIN")
    title: LocalizedText
    title_source: DraftTitleSources
    title_automatic: LocalizedText
    terms: SellDraftTerms
    description: LocalizedText | None = Field(description="Null until the seller writes one")
    deferred_steps: list[DraftStepCode] = Field(description="Steps the seller chose Later for")
    missing: list[MissingDraftTerm] = Field(description="Terms a listing still needs")
    next_step: NextDraftStep = Field(
        description="The first step neither done nor deferred; review when none is left"
    )
    files: list[DraftFileOut] = Field(
        default_factory=list, description="059G: the gallery in display order, then evidence"
    )
    created_at: datetime
    saved_at: datetime
    server_time: datetime


class ListingDestinationOut(BaseModel):
    """The seller's own listing that a draft became, or that already covers this car."""

    kind: Literal["listing"] = "listing"
    id: uuid.UUID
    status: StatusCode


SellDraftDestination = Annotated[SellDraftOut | ListingDestinationOut, Field(discriminator="kind")]


class SellDraftSummary(BaseModel):
    id: uuid.UUID
    car_name: LocalizedText
    revision: int
    saved_at: datetime
    next_step: NextDraftStep
    missing: list[MissingDraftTerm]


class SellDraftPage(BaseModel):
    items: list[SellDraftSummary] = Field(description="Newest change first")
    page: int
    page_size: int
    total: int


# ---------- the calls to agent-service for selling (spec 024, section 4) ----------


class SellCarDetails(BaseModel):
    make: str | None = None
    model: str | None = None
    year: int | None = None
    colour: str | None = Field(default=None, exclude_if=lambda value: value is None)


class MyCar(SellCarDetails):
    """One of the seller's open listings as the model sees it: no plate, VIN or owners."""

    ref: str
    title: str


class SellFieldsRequest(BaseModel):
    text: str
    asked: list[SellField]
    my_cars: list[MyCar]
    current_car: SellCarDetails | None = Field(default=None, exclude_if=lambda value: value is None)


class SellFieldsResult(BaseModel):
    """agent-service's `200` body; its `dropped` list is not needed here."""

    plate: PlateDigits | None = None
    mileage: Mileage | None = None
    starting_price: Price | None = None
    reserve_price: Price | None = None
    duration: ChatDuration | None = None
    my_car: str | None = None
    unsupported_duration: bool | None = None


class PlatePhotoResult(BaseModel):
    plate: PlateDigits | None
    seen: Literal["plate", "licence", "neither"]


class FileInspectionResult(BaseModel):
    """agent-service's answer to `POST /internal/v1/sell/inspect-file` (065C)."""

    kind: FileKind
    mileage_km: Mileage | None
    plate: PlateDigits | None
    reason: InspectionReason | None


# ---------- 056 Demo F: the committed public change feed (ADR 015) ----------


class MatchFactsV1(BaseModel):
    """Public match facts, version 1. Codes are the canonical strings find uses, never
    localized labels; null means the snapshot does not carry the fact, and a null never
    satisfies a constrained watch."""

    model_config = ConfigDict(extra="forbid")

    version: Literal[1]
    body_type: BodyType | None
    make_code: str | None = Field(
        pattern=r"^[0-9a-z_]+$",
        description="One key per make, however many factory codes the registry gives it: "
        "`audi` for codes 19, 21 and the rest",
    )
    model_family_code: str | None = Field(
        pattern=r"^[0-9A-Z]+$",
        description="The commercial name in upper case, letters and digits only (`MX5`, "
        "`Q3`). A watch for model M matches when this starts with M written the same way and "
        "no digit follows, as find's model rule does: `3` matches `3` and `3SPORT`, not `30`",
    )
    year: int | None
    fuel: Fuel | None = Field(
        description="A petrol or diesel car with a hybrid drive is `hybrid_petrol` or "
        "`hybrid_diesel`; an electric record that names a hybrid drive is null"
    )
    also_matches_fuel: Literal["petrol", "diesel"] | None = Field(
        default=None,
        description="The base fuel a plain fuel search also admits the car under: `petrol` "
        "or `diesel` for a petrol or diesel record whose hybrid drive makes `fuel` its "
        "hybrid, null otherwise, including for a car registered as a hybrid. A watch matches "
        "a fuel when it equals `fuel` or this value, and excludes the car when either is "
        "excluded. Absent on events stored before it was added, which reads as null",
    )
    gearbox: Gearbox | None
    seats: int | None


class LiveEventBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cursor: str = Field(description="Opaque: send it back as `after` or Last-Event-ID")
    listing_id: uuid.UUID
    committed_at: datetime


class ListingLiveEvent(LiveEventBase):
    """`listing.live`: a listing's first and only publication."""

    type: Literal["listing.live"]
    revision: int = Field(description="The submission that passed its checks, from 1")
    title: LocalizedText
    cover: PhotoRef | None
    opening_price: int = Field(description="Whole NIS")
    ends_at: datetime
    match: MatchFactsV1


class BidAcceptedEvent(LiveEventBase):
    """`bid.accepted`: one committed bid. Deduplicate by `bid_id`."""

    type: Literal["bid.accepted"]
    bid_id: uuid.UUID
    price: int = Field(description="Whole NIS; the listing's current price after this bid")
    minimum_bid: int
    bid_count: int
    ends_at: datetime
    accepted_at: datetime
    bidder_display_name: str


class AuctionClosedEvent(LiveEventBase):
    """`auction.closed`: the auction ended. The public listing stays authoritative."""

    type: Literal["auction.closed"]
    final_price: int | None
    bid_count: int
    ends_at: datetime
    outcome: Literal["sold", "reserve_not_met", "no_bids"]


class LiveControlEvent(BaseModel):
    """`ready`, `reset` and `heartbeat`: no listing data."""

    model_config = ConfigDict(extra="forbid")

    cursor: str
    server_time: datetime


class LivePublicationsOut(BaseModel):
    """Recent first publications of listings that are still live, newest first."""

    items: list[ListingLiveEvent]
    cursor: str = Field(description="The stream's high-water mark: open the stream with it")
    next_page_token: str | None = Field(description="Send as `page_token` for older entries")
    reset: bool = Field(description="`since` could not be used; this is the latest page")
    server_time: datetime
