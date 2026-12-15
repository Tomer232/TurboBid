"""Request and response bodies. Requests reject unknown fields."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)
from tb_common.find_catalog import (
    MAX_ALTERNATIVES,
    MAX_GROUPS,
    SIGNALS,
    Signal,
    check_condition,
    group_id,
)
from tb_common.vehicle_catalog import CatalogError, vehicle_catalog

from agent.models import ChunkKind

TOP_K_MAX = 20


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DocumentType(enum.StrEnum):
    """The catalogue reader's display labels (D-4)."""

    claims_report = "claims_report"
    insurance_policy = "insurance_policy"
    inspection_report = "inspection_report"
    garage_invoice = "garage_invoice"
    odometer_photo = "odometer_photo"
    other = "other"
    vehicle_licence = "vehicle_licence"


# ADR 010: the documents about the car itself. The rest feed only listing-service's badge
# rules, so the assistant never asks a seller for one.
CAR_DOCUMENT_TYPES = frozenset(
    {
        DocumentType.vehicle_licence,
        DocumentType.garage_invoice,
        DocumentType.inspection_report,
        DocumentType.odometer_photo,
    }
)


class SearchMode(enum.StrEnum):
    fused = "fused"
    vector = "vector"
    fulltext = "fulltext"


QueryText = Annotated[StrictStr, Field(min_length=1, max_length=2000)]
DocumentRevisions = dict[uuid.UUID, uuid.UUID | None]
DocumentCheckAttempt = Annotated[StrictInt, Field(ge=1, le=2_147_483_647)]


# ---------- writes ----------


class ListingCardIn(RequestModel):
    evaluation_revision: StrictInt | None = Field(default=None, ge=1)
    text: Annotated[StrictStr, Field(min_length=1, max_length=20_000)]


class ListingCardStored(BaseModel):
    embedded: bool


class ModelKey(RequestModel):
    """The listing-service registry key of one model (contracts/openapi/listing.json)."""

    make_code: Annotated[StrictStr, Field(min_length=1, max_length=20)]
    model_code: Annotated[StrictStr, Field(min_length=1, max_length=20)]
    year: Annotated[StrictInt, Field(ge=1900, le=2100)]


class ModelStatsStored(BaseModel):
    stored: bool
    embedded: bool


class ModelStatsRefreshIn(RequestModel):
    live_keys: list[ModelKey] = Field(
        default=[],
        max_length=1000,
        description="Spec 060: model keys of live listings. Each is refreshed with the stored "
        "keys, so a model whose chunk was removed gets it back once it qualifies again. "
        "A key sent twice is refreshed once",
    )


class ModelStatsRefreshed(BaseModel):
    refreshed: int = Field(description="Model keys whose chunk is stored after the refresh")
    removed: int = Field(description="Model keys whose stored chunk was removed (no_stats)")


# ---------- retrieval ----------


class ListingSearchIn(RequestModel):
    query: QueryText
    listing_id: uuid.UUID
    model: ModelKey | None = None
    model_stats_revision: uuid.UUID | None = Field(
        default=None,
        description="Spec 060: the model's statistics chunk is searched only when it was "
        "rendered from this publication revision",
    )
    document_revisions: DocumentRevisions | None = Field(
        default=None,
        description="Accepted revision per document; a null revision selects legacy chunks. "
        "Omitting the map searches legacy chunks only.",
    )
    top_k: Annotated[StrictInt, Field(ge=1, le=TOP_K_MAX)] = 8
    mode: SearchMode = SearchMode.fused


class ListingSearchHit(BaseModel):
    chunk_id: uuid.UUID
    kind: ChunkKind
    document_id: uuid.UUID | None
    page: int | None
    text: str
    embedded_text: str
    score: float
    vector_rank: int | None
    text_rank: int | None


class ListingSearchResults(BaseModel):
    results: list[ListingSearchHit]


class CardSearchIn(RequestModel):
    revisions: dict[uuid.UUID, StrictInt] | None = None
    query: QueryText
    listing_ids: Annotated[list[uuid.UUID], Field(min_length=1, max_length=200)]
    top_k: Annotated[StrictInt, Field(ge=1, le=TOP_K_MAX)] = 5
    mode: SearchMode = SearchMode.fused


class CardSearchHit(BaseModel):
    listing_id: uuid.UUID
    score: float
    vector_rank: int | None
    text_rank: int | None


class CardSearchResults(BaseModel):
    results: list[CardSearchHit]


# ---------- document reading (spec 037a) ----------


class ContentType(enum.StrEnum):
    pdf = "application/pdf"
    jpeg = "image/jpeg"
    png = "image/png"


class ReadOutcome(enum.StrEnum):
    read = "read"
    unreadable = "unreadable"
    other_car = "other_car"


class ReadMethod(enum.StrEnum):
    text = "text"
    image = "image"


class UnreadableReason(enum.StrEnum):
    illegible = "illegible"
    empty = "empty"
    extraction_invalid = "extraction_invalid"


class FieldStatus(enum.StrEnum):
    verified = "verified"
    unverified = "unverified"


class ReadDocumentIn(RequestModel):
    document_id: uuid.UUID
    listing_id: uuid.UUID
    plate: Annotated[StrictStr, Field(pattern=r"^[0-9]{1,10}$", description="Digits only")]
    s3_bucket: Annotated[StrictStr, Field(min_length=3, max_length=63)]
    s3_key: Annotated[StrictStr, Field(min_length=1, max_length=1024)]
    content_type: ContentType
    document_check_attempt: DocumentCheckAttempt | None = None


class ReadField(BaseModel):
    name: str
    value: StrictStr | StrictInt | bool
    quote: str
    page: int
    status: FieldStatus


class DocumentReading(BaseModel):
    """037 overview, section 3."""

    document_id: uuid.UUID
    outcome: ReadOutcome
    document_type: DocumentType | None
    read_method: ReadMethod
    issue_date: date | None = None
    issuer: str | None = None
    summary: None = Field(default=None, description="Document summaries are never stored")
    unreadable_reason: UnreadableReason | None = None
    fields: list[ReadField] = Field(default_factory=list)
    revision: uuid.UUID | None = Field(
        default=None,
        exclude_if=lambda revision: revision is None,
        description="Staged revision of a managed document check",
    )


class TranscribeIn(RequestModel):
    """Spec 043 TX-1: a read document to transcribe. The worker sends what listing-service
    knows of it."""

    document_id: uuid.UUID
    listing_id: uuid.UUID
    s3_bucket: Annotated[StrictStr, Field(min_length=3, max_length=63)]
    s3_key: Annotated[StrictStr, Field(min_length=1, max_length=1024)]
    content_type: ContentType
    document_type: DocumentType
    issue_date: date | None = None
    issuer: Annotated[StrictStr, Field(max_length=200)] | None = None
    plate: Annotated[StrictStr, Field(pattern=r"^[0-9]{1,10}$", description="Digits only")]
    vin: Annotated[StrictStr, Field(max_length=40)] | None = Field(
        default=None, description="The listing's registry VIN, masked like a private term"
    )


class TranscribeOut(BaseModel):
    """Counts and page numbers only: no page text leaves the service (GD-6)."""

    document_id: uuid.UUID
    pages: int = Field(description="Pages transcribed")
    chunks: int = Field(description="Transcript chunks stored")
    missing_pages: list[int]
    incomplete_pages: list[int]
    truncated_pages: list[int]
    input_tokens: int
    output_tokens: int


# ---------- answering a question on a listing (spec 008b) ----------


class Language(enum.StrEnum):
    he = "he"
    en = "en"


class FactSource(enum.StrEnum):
    registry = "registry"
    seller = "seller"
    document = "document"


class BadgeName(enum.StrEnum):
    seller = "seller"
    car = "car"


class BadgeReasonLevel(enum.StrEnum):
    colour = "colour"
    notice = "notice"


class BadgeColour(enum.StrEnum):
    green = "green"
    yellow = "yellow"
    red = "red"
    grey = "grey"


ShortText = Annotated[StrictStr, Field(min_length=1, max_length=200)]
LongText = Annotated[StrictStr, Field(max_length=5000)]


class ListingContextIn(RequestModel):
    id: uuid.UUID
    model_key: ModelKey | None
    model_stats_revision: uuid.UUID | None = Field(
        default=None,
        description="Spec 060: revision of the model comparison listing-service serves now. "
        "Without it no model statistics chunk is used",
    )
    document_revisions: DocumentRevisions | None = Field(
        default=None,
        description="Accepted revision per document; a null revision selects legacy chunks. "
        "Omitting the map searches legacy chunks only.",
    )


class CatalogFactIn(RequestModel):
    """Spec 063B: the fact is the Ministry model catalog's value for this listing's exact
    model key, read from the catalog load of `catalog_date`."""

    key: ShortText
    source_field: ShortText
    policy: Literal["T", "N", "B", "R"]
    catalog_date: date | None
    revision: ShortText
    explicit: bool


# The value type each catalog domain gives a known value.
CATALOG_VALUE_TYPES: dict[str, type] = {
    "flag": bool,
    "integer": int,
    "enum": str,
    "registry_name": str,
    "decimal": str,
}


class FactIn(RequestModel):
    """A fact a buyer may see (008a QA-6): never an unverified one."""

    id: uuid.UUID
    source: FactSource
    name: ShortText
    value: StrictStr | StrictInt | StrictBool
    as_of: datetime | date | None
    mileage_label: Literal["registry", "seller_reported", "confirmed_by_document"] | None = None
    document_id: uuid.UUID | None = None
    document_type: DocumentType | None = None
    quote: LongText | None = None
    page: Annotated[StrictInt, Field(ge=1)] | None = None
    catalog: CatalogFactIn | None = None

    @model_validator(mode="after")
    def _catalog_matches_the_dictionary(self) -> FactIn:
        """A catalog fact names a dictionary field by its key and source column, as a registry
        fact, with a value of the field's type and domain."""
        if self.catalog is None:
            return self
        field = vehicle_catalog().field(self.catalog.key)
        if (field.source, field.policy) != (self.catalog.source_field, self.catalog.policy):
            raise ValueError("the catalog key, column and policy disagree")
        if self.name != field.key or self.source != FactSource.registry:
            raise ValueError("a catalog fact is a registry fact named by its key")
        if type(self.value) is not CATALOG_VALUE_TYPES.get(field.domain.kind):
            raise ValueError(f"{field.key} does not take {type(self.value).__name__}")
        if field.domain.values and self.value not in field.domain.values:
            raise ValueError(f"{field.key} has no value {self.value!r}")
        return self


class BadgeReasonIn(RequestModel):
    text: str | None = None
    rule_id: ShortText
    level: BadgeReasonLevel
    params: dict[str, Any]


class BadgeIn(RequestModel):
    badge: BadgeName
    colour: BadgeColour
    reasons: Annotated[list[BadgeReasonIn], Field(max_length=50)]


class SellerStatementIn(RequestModel):
    """A seller's published reply to an earlier question on this listing (Q-9)."""

    question_id: uuid.UUID
    question_text: Annotated[StrictStr, Field(min_length=1, max_length=500)]
    reply_text: Annotated[StrictStr, Field(min_length=1, max_length=1000)]
    replied_at: datetime


# Every verified fact of a listing: up to 10 read documents of at most 327 catalogue fields
# each (spec 037, 051a), plus its registry and seller facts with room for open recalls.
MAX_LISTING_FACTS = 3400


class AnswerIn(RequestModel):
    question_id: uuid.UUID
    text: Annotated[StrictStr, Field(min_length=1, max_length=500)]
    language: Language
    listing: ListingContextIn
    facts: Annotated[list[FactIn], Field(max_length=MAX_LISTING_FACTS)]
    badges: Annotated[list[BadgeIn], Field(max_length=2)]
    statements: Annotated[list[SellerStatementIn], Field(max_length=200)]


class AnswerOutcome(enum.StrEnum):
    answered = "answered"
    # Spec 031 PA-1: some sentences are cited, the rest of the question goes to the seller.
    partly_answered = "partly_answered"
    not_provided = "not_provided"
    declined = "declined"


class CitationKind(enum.StrEnum):
    fact = "fact"
    badge = "badge"
    statement = "statement"
    document = "document"
    model_stats = "model_stats"


class CitationScope(enum.StrEnum):
    listing = "listing"
    model = "model"


class Citation(BaseModel):
    source_id: str = Field(
        description="fact:<uuid>, badge:<badge>, statement:<uuid> or chunk:<uuid>"
    )
    kind: CitationKind
    scope: CitationScope = Field(description="`model`: about the car's model, not this car (Q-13)")
    quote: str = Field(description="Found word for word in the source (Q-3)")
    document_id: uuid.UUID | None = None
    page: int | None = None


class AnswerSentence(BaseModel):
    text: str
    citations: list[Citation] = Field(min_length=1)


class AnswerOut(BaseModel):
    outcome: AnswerOutcome
    sentences: list[AnswerSentence] = Field(
        description="Empty unless the outcome is answered or partly_answered"
    )
    suggested_document_type: DocumentType | None = Field(
        description="Only for not_provided and partly_answered: the document that would "
        "answer the question"
    )
    unanswered_note: str | None = Field(
        default=None,
        exclude_if=lambda note: note is None,
        description="Only for partly_answered: what is still unanswered, in the question's "
        "language. No fact and no citation (spec 031 PA-2)",
    )


# ---------- find me a car (spec 015a) ----------


class BodyType(enum.StrEnum):
    sedan = "sedan"
    hatchback = "hatchback"
    station = "station"
    suv = "suv"
    mpv = "mpv"
    coupe = "coupe"
    convertible = "convertible"
    pickup = "pickup"
    van = "van"
    other = "other"


class Fuel(enum.StrEnum):
    """The same values as listing-service's `Fuel`."""

    petrol = "petrol"
    diesel = "diesel"
    electric = "electric"
    hybrid_petrol = "hybrid_petrol"
    hybrid_diesel = "hybrid_diesel"
    lpg = "lpg"


class Gearbox(enum.StrEnum):
    automatic = "automatic"
    manual = "manual"


class FindPurpose(enum.StrEnum):
    """056I: what the words are parsed for. A `watch` parse keeps no words: none reach
    Langfuse, the shared parse cache or the logs."""

    search = "search"
    watch = "watch"


class FindFiltersIn(RequestModel):
    text: Annotated[StrictStr, Field(min_length=1, max_length=500)]
    purpose: FindPurpose = FindPurpose.search


class FindFilters(RequestModel):
    """F-1: the filter set of `search_listings`. Every field is optional; a list means
    "any of". Absent fields are left out of the response."""

    min_seller_level: StrictInt | None = Field(
        default=None, ge=1, le=3, exclude_if=lambda v: v is None
    )

    max_price: Annotated[StrictInt, Field(ge=1, description="NIS")] | None = None
    min_year: StrictInt | None = None
    body_type: Annotated[list[BodyType], Field(min_length=1)] | None = None
    fuel: Annotated[list[Fuel], Field(min_length=1)] | None = None
    gearbox: Gearbox | None = None
    min_seats: Annotated[StrictInt, Field(ge=2, le=9)] | None = None
    max_owners: Annotated[StrictInt, Field(ge=1, le=9)] | None = None
    make: Annotated[StrictStr, Field(min_length=1, max_length=100)] | None = None
    no_red: StrictBool | None = None
    green: Annotated[list[BadgeName], Field(min_length=1)] | None = None


class Powertrain(enum.StrEnum):
    """Spec 050.2: a drive subtype the registry can prove. `hybrid` is a hybrid that does
    not plug in."""

    battery_electric = "battery_electric"
    hybrid = "hybrid"
    plug_in_hybrid = "plug_in_hybrid"


class CarCategory(enum.StrEnum):
    """Spec 050.2, 048 S2: a category backed by the reviewed sports model rules."""

    sports = "sports"
    hot_hatch = "hot_hatch"


ShortName = Annotated[StrictStr, Field(min_length=1, max_length=40)]
NameList = Annotated[list[ShortName], Field(min_length=1, max_length=5)]
# A registry model or trim name has Latin letters or digits ("COROLLA", "MX5", "S LINE").
RegistryName = Annotated[StrictStr, Field(min_length=1, max_length=40, pattern="[0-9A-Za-z]")]
RegistryNameList = Annotated[list[RegistryName], Field(min_length=1, max_length=5)]


CatalogValue = StrictBool | StrictInt | Annotated[StrictStr, Field(min_length=1, max_length=120)]


class CatalogCondition(RequestModel):
    """Spec 063C: one alternative of a catalog group, an allowlisted dictionary key with an
    operation its policy allows (B `eq`, N `eq`/`min`/`max` inclusive, T `eq`/`ne`)."""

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


CatalogGroups = Annotated[list[CatalogGroup], Field(min_length=1, max_length=MAX_GROUPS)]


def _distinct_groups(groups: list[CatalogGroup] | None) -> list[CatalogGroup] | None:
    if groups is None:
        return None
    ids = [group_id(a.model_dump() for a in group.any_of) for group in groups]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate catalog group")
    return groups


class FindConstraints(RequestModel):
    """Spec 050.2: the hard conditions F-1 has no field for. Every bound is inclusive and
    in whole units (NIS, km, model year, seats, owners, horsepower); a list means "any of"
    and an `exclude_` list means "none of". A car with an unknown value never matches."""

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


class FindPreferences(RequestModel):
    """Spec 050.2, 048 S4: conditions that only move a car up the order."""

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
    green: Annotated[list[BadgeName], Field(min_length=1)] | None = None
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


class UnsupportedTopic(enum.StrEnum):
    """Spec 050.2, 048 §08: a request no listing evidence can settle."""

    reliability = "reliability"
    safety = "safety"
    family = "family"
    city = "city"
    luxury = "luxury"
    economy = "economy"
    driving_enjoyment = "driving_enjoyment"
    accident_free = "accident_free"
    future_repairs = "future_repairs"
    insurance_cost = "insurance_cost"
    winning_price = "winning_price"
    driving_range = "driving_range"
    foreign_currency = "foreign_currency"
    combined_alternatives = "combined_alternatives"
    engine_size = "engine_size"
    opening_price = "opening_price"
    styling = "styling"
    roof_detail = "roof_detail"  # 063C: panoramic or opening roof, beyond the roof flag
    child_seats = "child_seats"  # 063C: how many child seats fit
    contradiction = "contradiction"  # 063C: two hard conditions no car can meet together
    other = "other"


class UnsupportedRequest(BaseModel):
    topic: UnsupportedTopic
    required: bool = Field(description="True for a requirement, false for a preference")


class AmbiguityKind(enum.StrEnum):
    """Spec 050.2, 048 S5: two readings that would find different cars."""

    bare_number = "bare_number"  # "SUV 100": a price, or something else?
    distance_kind = "distance_kind"  # "up to 300 miles": odometer or driving range?
    price_tolerance = "price_tolerance"  # "around ₪75,000": a cap or a target?
    gearbox_conflict = "gearbox_conflict"  # "manual only, automatic only"
    towing = "towing"  # 063C: a trailer without its loaded weight or brake type
    vague_style = "vague_style"  # 063C: "something cool" and nothing measurable
    roof_kind = "roof_kind"  # 063C: "opening roof": a roof window or a convertible?
    equipment = "equipment"  # 063C: the words and the reading disagree about `key`


class DistanceUnit(enum.StrEnum):
    km = "km"
    mi = "mi"


class Ambiguity(BaseModel):
    """The one question to ask. `amount` is the number as the visitor gave it, already
    multiplied out when they wrote thousands ("80k" is 80000)."""

    kind: AmbiguityKind
    amount: int | None = Field(default=None, ge=0, le=99_999_999)
    unit: DistanceUnit | None = Field(default=None, description="Only for distance_kind")
    thousands: bool = Field(default=False, description="The visitor wrote k, K or אלף")
    key: str | None = Field(
        default=None,
        exclude_if=lambda key: key is None,
        description="063C: the catalog key in question, for `equipment` only",
    )


class DroppedFilter(BaseModel):
    field: str
    value: Any = Field(description="The value the model gave, as it gave it")


class FindSort(enum.StrEnum):
    """065P: an explicit order the visitor asked for; `relevance` is the default order."""

    relevance = "relevance"
    price_asc = "price_asc"
    price_desc = "price_desc"
    year_desc = "year_desc"
    year_asc = "year_asc"
    mileage_asc = "mileage_asc"
    mileage_desc = "mileage_desc"
    documentation_desc = "documentation_desc"


class Intent(enum.StrEnum):
    """Spec 024 SA-1: what the visitor's words are for."""

    find = "find"
    sell = "sell"


class FindFiltersOut(BaseModel):
    filters: FindFilters
    query: str = Field(description="The words that are not a filter; may be empty")
    language: Language = Field(description="The language the request is written in")
    intent: Intent = Field(
        description="`sell` when the visitor talks about a car of their own; else `find`"
    )
    dropped: list[DroppedFilter] = Field(description="Fields the model filled with a bad value")
    constraints: FindConstraints = Field(
        default_factory=FindConstraints, description="Spec 050.2: hard conditions beyond F-1"
    )
    preferences: FindPreferences = Field(
        default_factory=FindPreferences, description="Spec 050.2: conditions that only rank"
    )
    unsupported: list[UnsupportedRequest] = Field(
        default_factory=list, description="Spec 050.2: requests no listing evidence settles"
    )
    ambiguity: Ambiguity | None = Field(
        default=None, description="Spec 050.2: set when one question must come first"
    )
    sort: FindSort | None = Field(
        default=None, description="065P: an explicit order the visitor asked for"
    )


# ---------- sell in chat (spec 024a) ----------


class SellField(enum.StrEnum):
    """The draft fields the chat can ask for (SA-2)."""

    plate = "plate"
    mileage = "mileage"
    starting_price = "starting_price"
    reserve_price = "reserve_price"
    duration = "duration"


class AuctionDuration(enum.StrEnum):
    """The fixed auction lengths; the form's custom end time is not offered in the chat."""

    ten_minutes = "10m"
    one_hour = "1h"
    one_day = "24h"
    one_week = "7d"
    one_month = "30d"


class SellCarDetails(RequestModel):
    make: Annotated[StrictStr, Field(max_length=100)] | None = None
    model: Annotated[StrictStr, Field(max_length=100)] | None = None
    year: StrictInt | None = None
    colour: Annotated[StrictStr, Field(max_length=100)] | None = None


class SellerCar(SellCarDetails):
    """One of the seller's own open listings, as the model may see it: no plate, VIN or
    owner data (extra fields are refused)."""

    ref: Annotated[StrictStr, Field(min_length=1, max_length=64)]
    title: Annotated[StrictStr, Field(max_length=200)]


class SellFieldsIn(RequestModel):
    text: Annotated[StrictStr, Field(min_length=1, max_length=500)]
    asked: Annotated[list[SellField], Field(max_length=len(SellField))] = Field(
        description="The fields the chat last asked for, in order"
    )
    my_cars: Annotated[list[SellerCar], Field(max_length=10)]
    current_car: SellCarDetails | None = None


SellPrice = Annotated[StrictInt, Field(ge=1, le=1_000_000_000, description="NIS")]


class SellFields(RequestModel):
    """SA-4: the bounds of each value the model may return. `plate` and `my_car` are
    checked in code: one is normalised first, the other must be a given ref."""

    mileage: Annotated[StrictInt, Field(ge=0, le=999_999, description="km")] | None = None
    starting_price: SellPrice | None = None
    reserve_price: SellPrice | None = None
    duration: AuctionDuration | None = None
    unsupported_duration: StrictBool | None = Field(
        default=None, description="True when the seller states a duration outside the fixed choices"
    )


class SellFieldsOut(SellFields):
    plate: str | None = Field(default=None, description="7 or 8 digits")
    my_car: str | None = Field(default=None, description="The `ref` of the car the text names")
    dropped: list[DroppedFilter] = Field(description="Fields the model filled with a bad value")


class PlateSeen(enum.StrEnum):
    plate = "plate"
    licence = "licence"
    neither = "neither"


class PlatePhotoOut(BaseModel):
    plate: str | None = Field(description="7 or 8 digits; null when none could be read in full")
    seen: PlateSeen = Field(
        description="A plate on a car, the vehicle licence's plate field, or neither"
    )


# ---------- file inspection (065C) ----------


class FileKind(enum.StrEnum):
    gallery = "gallery"
    licence = "licence"
    odometer = "odometer"
    document = "document"
    uncertain = "uncertain"


class InspectionReason(enum.StrEnum):
    """Why a kind is uncertain or a meter gave no kilometres."""

    unclear_image = "unclear_image"
    mixed_content = "mixed_content"
    trip_meter = "trip_meter"
    miles = "miles"
    model_reply_invalid = "model_reply_invalid"


class FileInspectionOut(BaseModel):
    kind: FileKind
    mileage_km: int | None = Field(
        description="The odometer's total in km, only when read without doubt; else null"
    )
    plate: str | None = Field(
        description="7 or 8 digits seen on a plate or licence, for listing-service to compare; "
        "never shown to the seller"
    )
    reason: InspectionReason | None = Field(
        description="Why the kind is uncertain or an odometer gave no km; null otherwise"
    )


# ---------- listing text (spec 021a) ----------

ShortText = Annotated[StrictStr, Field(max_length=200)]
# LT-3: keys of the lookup's car card that identify the car or its owners.
IDENTIFYING_CAR_KEYS = ("plate", "vin", "owners")


class ListingTextSpecs(BaseModel):
    """The spec highlights the text may use. Other keys of the card's `specs` are ignored."""

    horsepower: StrictInt | None = None
    engine_cc: StrictInt | None = None
    gearbox: Gearbox | None = None
    body_type_he: ShortText | None = None
    airbags: StrictInt | None = None
    safety_systems: list[ShortText] = Field(default_factory=list, max_length=50)
    drive_technology_he: ShortText | None = None
    # 065E: the model catalog's roof window and drive, as listing-service read them.
    sunroof: StrictBool | None = None
    drivetrain: Literal["four_wheel", "two_wheel"] | None = None


class ListingTextCar(BaseModel):
    """The lookup's car card (spec 021 section 5.1), reduced to the facts a listing text may
    use. Other keys are ignored rather than refused, so a field listing-service adds to its
    card later does not break this route; the keys that identify the car or its owners are
    refused (LT-3)."""

    model_config = ConfigDict(extra="ignore")

    make_en: ShortText | None = None
    make_he: ShortText | None = None
    model_he: ShortText | None = None
    commercial_name: ShortText | None = None
    trim: ShortText | None = None
    year: Annotated[StrictInt, Field(ge=1900, le=2100)]
    first_registration: (
        Annotated[StrictStr, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="YYYY-MM")]
        | None
    ) = None
    never_tested: StrictBool = False
    test_valid_until: date | None = None
    colour_he: ShortText | None = None
    fuel: Fuel | None = None
    fuel_he: ShortText | None = None
    owner_type: ShortText | None = None
    owner_count: StrictInt | None = None
    original_use: ShortText | None = None
    specs: ListingTextSpecs | None = None

    @model_validator(mode="before")
    @classmethod
    def _refuse_identifying_keys(cls, data: Any) -> Any:
        if isinstance(data, dict):
            present = [key for key in IDENTIFYING_CAR_KEYS if key in data]
            if present:
                raise ValueError(f"the car must not carry {', '.join(present)}")
        return data

    @field_validator("owner_count")
    @classmethod
    def _zero_owners_is_unknown(cls, value: int | None) -> int | None:
        # The lookup gives 0 when the registry has no ownership rows for the car (first
        # registered before 2017): the history is unknown, so the model must not see a count.
        return None if value == 0 else value


class LocalizedText(BaseModel):
    he: str
    en: str


class ListingTextOut(BaseModel):
    title: LocalizedText
    description: LocalizedText


# 065E: listing-service's own limits on a title, a description and a seller's request.
LISTING_TITLE_MAX_LENGTH = 120
LISTING_DESCRIPTION_MAX_LENGTH = 5000
LISTING_TEXT_INSTRUCTION_MAX_LENGTH = 300


class ListingTextTitle(RequestModel):
    he: Annotated[StrictStr, Field(max_length=LISTING_TITLE_MAX_LENGTH)]
    en: Annotated[StrictStr, Field(max_length=LISTING_TITLE_MAX_LENGTH)]


class ListingTextDescription(RequestModel):
    he: Annotated[StrictStr, Field(max_length=LISTING_DESCRIPTION_MAX_LENGTH)]
    en: Annotated[StrictStr, Field(max_length=LISTING_DESCRIPTION_MAX_LENGTH)]


class ListingTextCurrent(RequestModel):
    title: ListingTextTitle
    description: ListingTextDescription


class ListingTextEdit(RequestModel):
    """065E: the seller's request and the copy they see now, when there is one. Both are
    data, never facts."""

    instruction: Annotated[
        StrictStr, Field(min_length=1, max_length=LISTING_TEXT_INSTRUCTION_MAX_LENGTH)
    ]
    current: ListingTextCurrent | None = None


class ListingTextIn(RequestModel):
    car: ListingTextCar
    mileage: Annotated[StrictInt, Field(ge=0, le=999_999, description="km, as the seller typed")]
    today: date = Field(description="Today in Israel; the car's age is counted to it")
    edit: ListingTextEdit | None = None


# Spec 040 TR-4: a question is at most 500 characters and a reply 1,000.
TRANSLATION_MAX_LENGTH = 2000


class TranslationIn(RequestModel):
    text: Annotated[StrictStr, Field(min_length=1, max_length=TRANSLATION_MAX_LENGTH)]
    target: Language


class TranslationOut(BaseModel):
    text: str


class HealthOut(BaseModel):
    status: str
