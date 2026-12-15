"""The model catalog facts a question is sent with (spec 063B, ADR 016).

A question that names catalog fields gets those fields, their paired systems and installation
sources, and the candidates of an ambiguous phrase. Any other question gets the known
equipment, count and category fields as a compact list grouped by topic, for the assistant to
pick from.
Report-only fields go only to a question that names them.

Only known values are sent: a missing, invalid, conflicting or stale value is left out, so the
assistant treats it as unknown and a missing flag never reads as absent. A value equal to a
verified registry fact reuses that fact's id. Every other catalog fact gets an id derived from
the listing, the exact model key, the catalog load, the field, its value and the dictionary
revision, so the same evidence always has the same id. No fact row is written for it.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterable

from sqlalchemy.orm import Session
from tb_common.vehicle_catalog import CatalogField, vehicle_catalog
from tb_common.vehicle_questions import mentioned_fields

from listing.catalog_evidence import (
    CatalogEvidence,
    EvidenceState,
    ModelScope,
    catalog_snapshot,
    listing_catalog_evidence,
)
from listing.models import Listing
from listing.schemas import ContextCatalog, ContextFact

CATALOG_FACT_NAMESPACE = uuid.UUID("8f3d2a5e-0630-4b0b-9c63-063b0a5c0001")
LISTED_POLICIES = ("B", "N", "T")

# The compact list's topics, in the order the assistant reads them. A listed field named in none
# of these, the driver assistance and safety systems with their installation sources, comes last.
LISTED_TOPICS: tuple[frozenset[str], ...] = (
    frozenset(
        {
            "catalog.sug_degem",
            "catalog.tozeret_nm",
            "catalog.tozeret_eretz_nm",
            "catalog.tozar",
            "catalog.degem_nm",
            "catalog.kinuy_mishari",
            "catalog.ramat_gimur",
            "year",
            "body_type",
            "catalog.sug_tkina_nm",
            "catalog.kvuzat_agra_cd",
        }
    ),
    frozenset(
        {
            "engine_cc",
            "horsepower",
            "gearbox",
            "catalog.delek_nm",
            "drive_technology",
            "catalog.hanaa_nm",
            "catalog.sug_mamir_nm",
            "catalog.kvutzat_zihum",
            "weight_kg",
            "catalog.kosher_grira_im_blamim",
            "catalog.kosher_grira_bli_blamim",
        }
    ),
    frozenset(
        {
            "catalog.mazgan_ind",
            "catalog.hege_koah_ind",
            "catalog.mispar_halonot_hashmal",
            "catalog.halon_bagg_ind",
            "catalog.galgaley_sagsoget_kala_ind",
            "catalog.argaz_ind",
            "catalog.mispar_dlatot",
            "seats",
        }
    ),
)


def question_catalog_keys(text: str) -> list[str]:
    """The fields a question names, with what they depend on: an installation source with its
    system and the reverse, and both readings of an ambiguous phrase."""
    catalog = vehicle_catalog()
    mentions = mentioned_fields(text)
    fields = list(mentions.fields)
    for phrase in mentions.ambiguous:
        fields.extend(catalog.field(key) for key in phrase.candidates)
    keys: list[str] = []
    for field in fields:
        related = [field]
        if field.paired_with:
            related.append(catalog.by_source(field.paired_with))
        related.extend(other for other in catalog.fields if other.paired_with == field.source)
        keys.extend(other.key for other in related if other.key not in keys)
    return keys


def listed_topic(key: str) -> int:
    """The place of a listed field's topic: model, powertrain, comfort, then safety."""
    return next(
        (place for place, keys in enumerate(LISTED_TOPICS) if key in keys), len(LISTED_TOPICS)
    )


def listed_catalog_keys() -> list[str]:
    """The compact list's fields, topic by topic, in dictionary order within each topic."""
    keys = [field.key for field in vehicle_catalog().fields if field.policy in LISTED_POLICIES]
    return sorted(keys, key=listed_topic)


def catalog_fact_id(
    listing: Listing, evidence: CatalogEvidence, scope: ModelScope, explicit: bool
) -> uuid.UUID:
    parts = [
        str(listing.id),
        scope.make_code,
        scope.model_code,
        scope.year,
        scope.model_type,
        evidence.catalog_date.isoformat() if evidence.catalog_date else None,
        evidence.source,
        evidence.state.value,
        evidence.value,
        evidence.revision,
        explicit,
    ]
    return uuid.uuid5(CATALOG_FACT_NAMESPACE, json.dumps(parts, ensure_ascii=False))


def _same_value(fact: ContextFact, evidence: CatalogEvidence) -> bool:
    return type(fact.value) is type(evidence.value) and fact.value == evidence.value


def _catalog(field: CatalogField, evidence: CatalogEvidence, explicit: bool) -> ContextCatalog:
    return ContextCatalog(
        key=field.key,
        source_field=field.source,
        policy=field.policy,
        catalog_date=evidence.catalog_date,
        revision=evidence.revision,
        explicit=explicit,
    )


def with_catalog_facts(
    db: Session,
    listing: Listing,
    question_text: str,
    facts: Iterable[ContextFact],
    stale_days: int,
) -> list[ContextFact]:
    """`facts` with the question's catalog facts: two reads, the catalog load and the row."""
    facts = list(facts)
    keys = question_catalog_keys(question_text)
    explicit = bool(keys)
    evidence = listing_catalog_evidence(
        db, listing, catalog_snapshot(db, stale_days), keys if explicit else listed_catalog_keys()
    )
    registry = {fact.name: index for index, fact in enumerate(facts) if fact.source == "registry"}
    catalog = vehicle_catalog()
    for key, reading in evidence.items():
        if reading.state is not EvidenceState.known or reading.scope is None:
            continue
        field = catalog.field(key)
        index = registry.get(key)
        if index is not None and not explicit:
            continue
        if index is not None and _same_value(facts[index], reading):
            facts[index] = facts[index].model_copy(
                update={"catalog": _catalog(field, reading, explicit)}
            )
            continue
        facts.append(
            ContextFact(
                id=catalog_fact_id(listing, reading, reading.scope, explicit),
                source="registry",
                name=key,
                value=reading.value,
                as_of=reading.catalog_date,
                catalog=_catalog(field, reading, explicit),
            )
        )
    return facts
