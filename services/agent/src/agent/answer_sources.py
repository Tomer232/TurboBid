"""The sources the assistant may quote (spec 008b QB-6, QB-7).

Every source has an id made here, never by the model, and the exact text its quotes are
checked against (QB-5). Facts, badge reasons and seller statements are rendered from the
listing context by fixed templates, so the same context always gives the same texts. A model
catalog fact (spec 063B) is rendered in the question's language, says that the registry lists
it for this model and year, and is scoped to the model, not this car.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from tb_common.vehicle_catalog import CatalogField, vehicle_catalog
from tb_common.vehicle_questions import display_value as catalog_display_value

from agent.models import ChunkKind
from agent.schemas import (
    AnswerIn,
    BadgeIn,
    CatalogFactIn,
    CitationKind,
    CitationScope,
    FactIn,
    FactSource,
    Language,
    SellerStatementIn,
)

# NF-18: a chunk is cut to this before the model sees it, and its quotes are checked
# against the same cut text.
CHUNK_TEXT_LIMIT = 1200
# Spec 060 RI-5: a model statistics chunk is never cut, since a cut would drop figures and
# denominators of the second language. Its fixed template stays under this length, and a
# text that would not is withheld when stored (model_stats.store_model_stats).
MODEL_STATS_TEXT_LIMIT = 2400

FACT_ORIGINS = {
    FactSource.registry: "From the national vehicle registry.",
    FactSource.seller: "Stated by the seller when listing the car.",
}

DRIVE_TECHNOLOGY_MEANINGS = {
    "conventional": "not a hybrid",
    "hybrid": "a regular hybrid, not a plug-in, and not charged from a socket",
    "plug_in_hybrid": "a plug-in hybrid charged from a socket",
}


@dataclass(frozen=True)
class Source:
    id: str
    kind: CitationKind
    # The quotable text: what the model is shown and what its quotes are checked against.
    text: str
    # Context shown to the model beside the text. It cannot be quoted.
    note: str
    document_id: uuid.UUID | None = None
    page: int | None = None
    # Spec 063B: the catalog key of a model catalog fact, which describes the model, not
    # this car.
    catalog_key: str | None = None

    @property
    def scope(self) -> CitationScope:
        """Q-13: statistics and catalog facts are about the car's model, everything else
        about this car."""
        if self.kind == CitationKind.model_stats or self.catalog_key is not None:
            return CitationScope.model
        return CitationScope.listing


def context_sources(question: AnswerIn) -> list[Source]:
    """What `get_facts` returns: the listing's facts, badges and seller statements."""
    return [
        *(fact_source(fact, question.language) for fact in question.facts),
        *(badge_source(badge) for badge in question.badges),
        *(statement_source(statement) for statement in question.statements),
    ]


def fact_source(fact: FactIn, language: Language = Language.en) -> Source:
    if fact.catalog is not None:
        return catalog_fact_source(fact, fact.catalog, language)
    value_text = display_value(fact.value)
    if fact.name == "drive_technology" and isinstance(fact.value, str):
        meaning = DRIVE_TECHNOLOGY_MEANINGS.get(fact.value)
        if meaning:
            value_text = f"{value_text} ({meaning})"
    lines = [f"{fact.name}: {value_text}"]
    if fact.as_of is not None:
        lines.append(f"as of {as_date(fact.as_of)}")
    else:
        lines.append("Capture date unknown. This does not verify current mileage.")
    if fact.quote:
        lines.append(f"document text: {fact.quote}")
    if fact.source == FactSource.document:
        document_type = fact.document_type.value if fact.document_type else "unknown type"
        note = f"Read from the seller's document ({document_type}), page {fact.page}."
    else:
        note = FACT_ORIGINS[fact.source]
        if fact.name == "mileage" and fact.mileage_label:
            note = (
                "Current listing mileage, confirmed by a dated odometer photo."
                if fact.mileage_label == "confirmed_by_document"
                else "Current listing mileage, reported by the seller."
            )
    return Source(
        id=f"fact:{fact.id}",
        kind=CitationKind.fact,
        text="\n".join(lines),
        note=note,
        document_id=fact.document_id,
        page=fact.page,
    )


# The registry's words for a catalog value, by the kind of statement and language.
CATALOG_TEMPLATES = {
    Language.en: {
        "present": "The registry lists {label} for this model and year.",
        "absent": "The registry lists no {label} for this model and year.",
        "value": "The registry lists {label} as {value} for this model and year.",
        "report": "The registry reports {label} as {value} for this model and year.",
    },
    Language.he: {
        "present": "לפי מרשם הרכב, בדגם ובשנת הייצור האלה יש {label}.",
        "absent": "לפי מרשם הרכב, בדגם ובשנת הייצור האלה אין {label}.",
        "value": "לפי מרשם הרכב, בדגם ובשנת הייצור האלה {label}: {value}.",
        "report": "לפי דיווח מרשם הרכב, בדגם ובשנת הייצור האלה {label}: {value}.",
    },
}
CATALOG_NOTE = (
    "From the Ministry of Transport model catalog, for this car's exact model, model type and "
    "manufacture year (catalog load {date}). It describes the model's standard specification, "
    "not this individual car, and a field it leaves out proves nothing. {explanation}"
)


def catalog_statement(field: CatalogField, value: Any, language: Language) -> str:
    """The sentence a catalog value is quoted from: equipment as listed or not listed, a
    report-only value as reported, any other value as listed."""
    if field.policy == "R":
        kind = "report"
    elif field.domain.kind == "flag":
        kind = "present" if value else "absent"
    else:
        kind = "value"
    return CATALOG_TEMPLATES[language][kind].format(
        label=field.label.text(language),
        value=catalog_display_value(field, value, language.value),
    )


def catalog_fact_source(fact: FactIn, catalog: CatalogFactIn, language: Language) -> Source:
    """A catalog fact the question names also carries the field's caveat, quotable, so a
    direct answer can say that the catalog describes the model, not this car."""
    field = vehicle_catalog().field(catalog.key)
    lines = [catalog_statement(field, fact.value, language)]
    if catalog.explicit:
        lines.append(field.caveat.text(language.value))
    loaded = catalog.catalog_date.isoformat() if catalog.catalog_date else "unknown"
    return Source(
        id=f"fact:{fact.id}",
        kind=CitationKind.fact,
        text="\n".join(lines),
        note=CATALOG_NOTE.format(date=loaded, explanation=field.explanation.en),
        catalog_key=catalog.key,
    )


def badge_source(badge: BadgeIn) -> Source:
    lines = [f"{badge.badge.value} badge: {badge.colour.value}"]
    for reason in badge.reasons:
        if reason.text:
            lines.append(reason.text)
            continue
        params = ", ".join(
            f"{name}={display_value(value)}" for name, value in sorted(reason.params.items())
        )
        label = f"reason {reason.rule_id} ({reason.level.value})"
        lines.append(f"{label}: {params}" if params else label)
    return Source(
        id=f"badge:{badge.badge.value}",
        kind=CitationKind.badge,
        text="\n".join(lines),
        note="A badge colour and its reasons, set by TurboBid's rules from the facts.",
    )


def statement_source(statement: SellerStatementIn) -> Source:
    return Source(
        id=f"statement:{statement.question_id}",
        kind=CitationKind.statement,
        text=statement.reply_text,
        note=f"The seller's own published reply to the question: {statement.question_text}",
    )


def chunk_source(
    chunk_id: uuid.UUID,
    kind: str,
    text: str,
    embedded_text: str,
    document_id: uuid.UUID | None,
    page: int | None,
) -> Source:
    """A chunk from 004's listing search. A statistics chunk is marked as being about the
    model, not this car (QB-7)."""
    if kind == ChunkKind.model_stats:
        return Source(
            id=f"chunk:{chunk_id}",
            kind=CitationKind.model_stats,
            text=text,
            note="Statistics about this car's model in the national registry, not about this car.",
        )
    heading = embedded_text.removesuffix(text).strip()
    return Source(
        id=f"chunk:{chunk_id}",
        kind=CitationKind.document,
        text=text[:CHUNK_TEXT_LIMIT],
        note=f"Page {page} of the seller's document: {heading}",
        document_id=document_id,
        page=page,
    )


def as_date(value: datetime | date) -> str:
    return (value.date() if isinstance(value, datetime) else value).isoformat()


def display_value(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
