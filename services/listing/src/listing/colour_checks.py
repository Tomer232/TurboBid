"""Current exterior colour evidence, refreshed only by a listing check (spec 029)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.colour_review import (
    MAX_COLOUR_LABEL,
    ColourCheckOut,
    ColourObservation,
    ColourPair,
    ColourReviewIn,
    ColourReviewOut,
    Comparison,
    PhotoOutcome,
    ReviewPhoto,
)

from listing import badge_rules
from listing.agent_client import AgentClient, AgentUnavailable
from listing.listing_evidence import read_documents, rule_document, rule_fact
from listing.models import Document, Fact, ListingColourReview, Photo

RETRY_AFTER = timedelta(minutes=5)


def _label(fact: badge_rules.Fact | None) -> str | None:
    value = fact.value if fact else None
    return value if isinstance(value, str) and value.strip() else None


def _model_label(label: str | None) -> str | None:
    return label if label and len(label) <= MAX_COLOUR_LABEL else None


@dataclass(frozen=True)
class ColourEvidence:
    photo_ids: tuple[uuid.UUID, ...]
    licence_id: str | None
    licence: str | None
    registry: str | None
    official_colour_change: bool = False

    def key(self) -> dict[str, Any]:
        return {
            "photo_ids": [str(photo_id) for photo_id in self.photo_ids],
            "licence_id": self.licence_id,
            "licence": self.licence,
            "registry": self.registry,
        }


def load_colour_evidence(
    db: Session,
    listing_id: uuid.UUID,
    today: date,
    *,
    facts: Sequence[Fact] | None = None,
    documents: Sequence[Document] | None = None,
    photo_ids: Iterable[uuid.UUID] | None = None,
) -> tuple[ColourEvidence, badge_rules.RuleInputs]:
    """Select the same accepted licence and verified registry facts as the Identity rules."""
    if facts is None:
        facts = list(db.scalars(select(Fact).where(Fact.listing_id == listing_id)))
    if documents is None:
        documents = read_documents(db, listing_id)
    if photo_ids is None:
        photo_ids = db.scalars(select(Photo.id).where(Photo.listing_id == listing_id)).all()
    inputs = badge_rules.RuleInputs(
        facts=tuple(rule_fact(fact) for fact in facts),
        documents=tuple(rule_document(document) for document in documents),
        history=(),
        licensed_stations=frozenset(),
        today=today,
    )
    evidence = badge_rules.Evidence(inputs)
    licence = evidence.newest("vehicle_licence")
    sources = ColourEvidence(
        tuple(sorted(photo_ids)),
        licence.document.id if licence else None,
        _label(licence.field("colour") if licence else None),
        _label(evidence.registry.get("colour")),
        evidence.value("flag.colour_changed") is True,
    )
    return sources, inputs


def _compare(left: str | None, right: str | None) -> Comparison:
    if left is None or right is None:
        return "uncertain"
    return badge_rules.compare_paint_colours(left, right)


def _photo_pair(paint: str | None, other: str | None, judgement: Comparison) -> Comparison:
    comparison = _compare(paint, other)
    if comparison == "conflict":
        return comparison
    if comparison == "compatible" and judgement == "compatible":
        return "compatible"
    return "uncertain"


def assess_colour(
    evidence: ColourEvidence, review: ColourReviewOut | None, outcome: PhotoOutcome
) -> ColourCheckOut:
    usable = review if outcome == "usable" else None
    paint = usable.paint if usable else None
    pairs = [
        ColourPair(
            sources=("photos", "licence"),
            result=_photo_pair(
                paint, evidence.licence, usable.pairs.photos_licence if usable else "uncertain"
            ),
        ),
        ColourPair(
            sources=("photos", "registry"),
            result=_photo_pair(
                paint, evidence.registry, usable.pairs.photos_registry if usable else "uncertain"
            ),
        ),
        ColourPair(
            sources=("licence", "registry"), result=_compare(evidence.licence, evidence.registry)
        ),
    ]
    results = {pair.result for pair in pairs}
    status = (
        "discrepancy"
        if "conflict" in results
        else "clear"
        if results == {"compatible"}
        else "incomplete"
    )
    return ColourCheckOut(
        status=status,
        photos=ColourObservation(
            label=paint,
            photo_ids=[evidence.photo_ids[i - 1] for i in usable.photo_indices] if usable else [],
        ),
        licence=ColourObservation(label=evidence.licence),
        registry=ColourObservation(label=evidence.registry),
        photo_outcome=outcome,
        pairs=pairs,
        official_colour_change=evidence.official_colour_change,
    )


def photo_disagrees(check: ColourCheckOut) -> bool:
    photo_results = [pair.result for pair in check.pairs if pair.sources[0] == "photos"]
    text_conflicts = any(
        pair.result == "conflict" and pair.sources[0] == "licence" for pair in check.pairs
    )
    if check.official_colour_change and text_conflicts and "compatible" in photo_results:
        return False  # The existing Identity reason already explains this change.
    return "conflict" in photo_results


def listing_photos(db: Session, listing_id: uuid.UUID) -> list[Photo]:
    return list(db.scalars(select(Photo).where(Photo.listing_id == listing_id).order_by(Photo.id)))


def current_check(evidence: ColourEvidence, cached: ListingColourReview | None) -> ColourCheckOut:
    if not evidence.photo_ids:
        return assess_colour(evidence, None, "missing")
    if cached is None or cached.evidence != evidence.key():
        return assess_colour(evidence, None, "pending")
    if cached.review is None:
        return assess_colour(evidence, None, "unavailable")
    review = ColourReviewOut.model_validate(cached.review)
    return assess_colour(evidence, review, review.outcome)


def refresh_review(
    db: Session,
    listing_id: uuid.UUID,
    photos: list[Photo],
    evidence: ColourEvidence,
    cached: ListingColourReview | None,
    agent: AgentClient,
    bucket: str,
    now: datetime,
    reusable: dict[str, Any] | None = None,
) -> None:
    """The caller serializes reviews so concurrent deliveries reuse this result. A gallery
    review (056 J2) of exactly this evidence is `reusable`, and then no model is called."""
    key = evidence.key()
    if not photos:
        return
    if (
        cached is not None
        and cached.evidence == key
        and (cached.review is not None or now - cached.attempted_at < RETRY_AFTER)
    ):
        return
    if reusable is not None:
        _store_review(db, listing_id, cached, key, reusable, now)
        return
    body = ColourReviewIn(
        bucket=bucket,
        photos=[ReviewPhoto(key=p.s3_key, content_type=p.content_type) for p in photos],
        licence=_model_label(evidence.licence),
        registry=_model_label(evidence.registry),
    )
    try:
        review = agent.review_colour(body).model_dump(mode="json")
    except AgentUnavailable:
        review = None
    _store_review(db, listing_id, cached, key, review, now)


def _store_review(
    db: Session,
    listing_id: uuid.UUID,
    cached: ListingColourReview | None,
    key: dict[str, Any],
    review: dict[str, Any] | None,
    now: datetime,
) -> None:
    if cached is None:
        cached = ListingColourReview(listing_id=listing_id)
        db.add(cached)
    cached.evidence = key
    cached.review = review
    cached.attempted_at = now
