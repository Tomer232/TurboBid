"""Request and response bodies. Requests reject unknown fields."""

from __future__ import annotations

import enum
import uuid
from datetime import date
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr, field_validator

from agent.models import ChunkKind

TOP_K_MAX = 20


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DocumentType(enum.StrEnum):
    """D-4. `vehicle_licence` is accepted by the schema and refused by the route (R-2.c)."""

    claims_report = "claims_report"
    lien_report = "lien_report"
    inspection_report = "inspection_report"
    garage_invoice = "garage_invoice"
    odometer_photo = "odometer_photo"
    other = "other"
    vehicle_licence = "vehicle_licence"


class SearchMode(enum.StrEnum):
    fused = "fused"
    vector = "vector"
    fulltext = "fulltext"


QueryText = Annotated[StrictStr, Field(min_length=1, max_length=2000)]


# ---------- writes ----------


class PageIn(RequestModel):
    page: Annotated[StrictInt, Field(ge=1, le=10_000)]
    text: Annotated[StrictStr, Field(max_length=100_000)]


class DocumentIn(RequestModel):
    listing_id: uuid.UUID
    document_type: DocumentType
    issue_date: date | None = None
    issuer: Annotated[StrictStr, Field(max_length=200)] | None = None
    pages: Annotated[list[PageIn], Field(max_length=500)]

    @field_validator("pages")
    @classmethod
    def _page_numbers_unique(cls, pages: list[PageIn]) -> list[PageIn]:
        numbers = [p.page for p in pages]
        if len(numbers) != len(set(numbers)):
            raise ValueError("page numbers must be unique")
        return pages


class DocumentStored(BaseModel):
    chunks: int = Field(description="Chunks of this document now stored")
    embedded: int = Field(description="Embedding calls made by this request")


class ListingCardIn(RequestModel):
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


class ModelStatsRefreshed(BaseModel):
    refreshed: int = Field(description="Model keys whose chunk is stored after the refresh")
    removed: int = Field(description="Model keys whose chunk was removed (no_stats)")


# ---------- retrieval ----------


class ListingSearchIn(RequestModel):
    query: QueryText
    listing_id: uuid.UUID
    model: ModelKey | None = None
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


# ---------- document reading (spec 006b) ----------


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


class ReadField(BaseModel):
    name: str
    value: StrictStr | StrictInt | bool
    quote: str
    page: int
    status: FieldStatus


class DocumentReading(BaseModel):
    """006 overview, section 3."""

    document_id: uuid.UUID
    outcome: ReadOutcome
    document_type: DocumentType | None
    read_method: ReadMethod
    issue_date: date | None = None
    issuer: str | None = None
    summary: str | None = Field(default=None, description="Only for document_type other")
    unreadable_reason: UnreadableReason | None = None
    fields: list[ReadField] = Field(default_factory=list)


class HealthOut(BaseModel):
    status: str
