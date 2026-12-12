"""Public MCP results and evidence labels (spec 012 M-1.a, M-2.a, MC-3, M-3.a)."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

from listing.disclosure_text import description
from listing.listing_card import badge_name, label, reason_text, ui_catalogue
from listing.registry_body_types import body_type_of
from listing.schemas import (
    BadgeColourOut,
    BadgeOut,
    CarCard,
    ListingDetailOut,
    ListingDocumentOut,
    ListingOut,
    Locale,
)


@dataclass(frozen=True)
class Source:
    label: str
    date: str | None = None
    date_kind: (
        Literal["registry_data", "seller_statement", "document_issued", "document_uploaded"] | None
    ) = None


def badge_labels(badge: BadgeColourOut | BadgeOut, lang: Locale) -> dict[str, Any]:
    return {
        **badge.model_dump(include={"seller_level", "headline_code"}),
        "badge": badge.badge,
        "label": badge_name(lang, badge.badge),
        "colour": badge.colour,
        "colour_label": label(lang, f"badge_colours.{badge.colour}"),
    }


def listing_summary(listing: ListingOut, lang: Locale, site_url: str) -> dict[str, Any]:
    car = listing.car
    make = model = year = None
    if isinstance(car, CarCard):
        make = car.make_he if lang == "he" else car.make_en
        model = car.model_he if lang == "he" else car.commercial_name
        make, model, year = make or car.make_he, model or car.model_he, car.year
    return {
        **listing.model_dump(include={"evaluation_revision"}),
        "id": str(listing.id),
        "title": getattr(listing.title, lang),
        "year": year,
        "make": make,
        "model": model,
        "mileage": listing.mileage,
        "mileage_source": (
            ui_catalogue(lang)["listing"]["mileage_label"][listing.mileage_label]
            if listing.mileage_label
            else None
        ),
        "price_nis": listing.current_price
        if listing.current_price is not None
        else listing.starting_price,
        "bid_count": listing.bid_count,
        "ends_at": listing.ends_at.isoformat() if listing.ends_at else None,
        "badges": [badge_labels(badge, lang) for badge in listing.badges],
        "url": f"{site_url.rstrip('/')}/{lang}/listings/{listing.id}",
    }


def car_card(listing: ListingOut, lang: Locale) -> dict[str, Any]:
    car = listing.car
    card = car.model_dump(mode="json", exclude={"plate", "vin"})
    if isinstance(car, CarCard):
        enums = ui_catalogue(lang)["enums"]
        for field in ("fuel", "owner_type", "original_use"):
            value = getattr(car, field)
            if value is not None:
                card[f"{field}_label"] = enums[field].get(value, value)
        if car.specs:
            spec = card["specs"]
            body = body_type_of(car.specs.body_type_he)
            if body:
                spec["body_type_label"] = enums["body_type"][body.value]
            if car.specs.gearbox:
                spec["gearbox_label"] = enums["gearbox"][car.specs.gearbox]
            if car.specs.drive_technology:
                spec["drive_technology_label"] = enums["drive_technology"][
                    car.specs.drive_technology
                ]
    return card


def evidence_sources(
    listing: ListingDetailOut, lang: Locale
) -> tuple[dict[str, Source], dict[str, Source]]:
    """Index public sources by fact and document ID for the badge rules' citations."""
    messages = ui_catalogue(lang)
    labels = messages["document_types"]
    facts = {
        str(fact.id): Source(
            labels["registry"]
            if fact.source == "registry"
            else f"{messages['badges']['source_seller']} ({messages['seller']['fact_unverified']})",
            fact.as_of.isoformat(),
            "registry_data" if fact.source == "registry" else "seller_statement",
        )
        for fact in listing.facts
    }
    documents = {}
    for doc in listing.documents:
        source = document_source(doc, labels[doc.document_type])
        documents[str(doc.id)] = source
        for fact in doc.facts:
            facts[str(fact.id)] = source
    return facts, documents


def document_source(doc: ListingDocumentOut, label: str) -> Source:
    return Source(
        label,
        doc.issue_date.isoformat(),
        "document_issued" if doc.issue_date_found else "document_uploaded",
    )


def rule_sources(listing: ListingDetailOut, lang: Locale) -> dict[str, list[Source]]:
    """The evidence cited by rules whose source is a document or a photo review as a whole."""
    messages = ui_catalogue(lang)
    sources: dict[str, list[Source]] = {}
    if check := listing.colour_check:
        licence = max(
            (doc for doc in listing.documents if doc.document_type == "vehicle_licence"),
            key=lambda doc: doc.issue_date,
            default=None,
        )
        colour_labels = messages["colour_check"]["sources"]
        colour_sources = {
            "photos": Source(colour_labels["photos"]),
            "licence": document_source(licence, colour_labels["licence"])
            if licence
            else Source(colour_labels["licence"]),
            "registry": Source(
                colour_labels["registry"],
                listing.registry_data_date.isoformat() if listing.registry_data_date else None,
                "registry_data" if listing.registry_data_date else None,
            ),
        }
        sources["seller.photo_colour_mismatch"] = [
            colour_sources[source]
            for pair in check.pairs
            if pair.result == "conflict" and "photos" in pair.sources
            for source in pair.sources
        ]
    return sources


def badge_detail(
    badge: BadgeOut,
    lang: Locale,
    facts: dict[str, Source],
    documents: dict[str, Source],
    by_rule: dict[str, list[Source]],
) -> dict[str, Any]:
    messages = ui_catalogue(lang)
    reasons = []
    for reason in badge.reasons:
        sources = [facts[str(fact)] for fact in reason.fact_ids if str(fact) in facts]
        document = documents.get(str(reason.params.get("document_id")))
        if document:
            sources.append(document)
        sources.extend(by_rule.get(reason.rule_id, ()))
        if reason.params.get("source") == "vehicle_history":
            sources.append(
                Source(
                    "Vehicle history" if lang == "en" else "היסטוריית הרכב",
                    reason.params.get("date"),
                )
            )
        if not sources:
            sources.append(Source(messages["badges"]["source_coverage"]))
        reasons.append(
            {
                "level": reason.level,
                **reason.model_dump(include={"severity", "source_categories"}),
                "text": (
                    description(lang, reason)
                    if badge.snapshot_revision or "severity" in reason.model_fields_set
                    else reason_text(lang, reason.rule_id, reason.params)
                ).rstrip(".")
                + ".",
                "sources": [asdict(source) for source in dict.fromkeys(sources)],
            }
        )
    coverage_names = messages["document_types"] | messages["badges"]["coverage_sources"]
    return {
        **badge_labels(badge, lang),
        **badge.model_dump(
            mode="json", by_alias=True, include={"history_coverage", "completed_groups"}
        ),
        "reasons": reasons,
        "coverage": {
            "present": badge.coverage.present,
            "possible": badge.coverage.possible,
            "missing": [coverage_names[name] for name in badge.coverage.missing],
        },
    }


def listing_detail(listing: ListingDetailOut, lang: Locale, site_url: str) -> dict[str, Any]:
    facts, documents = evidence_sources(listing, lang)
    by_rule = rule_sources(listing, lang)
    return {
        **listing_summary(listing, lang, site_url),
        "status": listing.status,
        "car": car_card(listing, lang),
        "badges": [
            badge_detail(badge, lang, facts, documents, by_rule) for badge in listing.badges
        ],
        "registry_data_date": (
            listing.registry_data_date.isoformat() if listing.registry_data_date else None
        ),
        "not_checked": ui_catalogue(lang)["badges"]["not_checked"],
    }
