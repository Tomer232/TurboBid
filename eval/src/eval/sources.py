"""What a retrieved chunk or a cited source is, so it can be compared with a set's expected
sources by kind, document and page rather than by id (EV-3)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any

from eval.sets import DocumentSource, ExpectedSource


@dataclass(frozen=True)
class DocumentIdentity:
    document_type: str
    issue_date: date


@dataclass(frozen=True)
class FoundSource:
    """`kind` is document, model_stats or listing_card. `document` is None when the
    document id was not one of the listing's documents."""

    kind: str
    document: DocumentIdentity | None = None
    page: int | None = None


DocumentsById = dict[str, DocumentIdentity]


def source_of_hit(hit: dict[str, Any], documents: DocumentsById) -> FoundSource:
    """One result of agent-service's listing search (spec 004). A transcript chunk is page
    text of a document, so it is found as that document's page (spec 013 D-25, 043 TC-1)."""
    if hit["kind"] in ("document", "transcript"):
        return FoundSource("document", documents.get(str(hit["document_id"])), hit.get("page"))
    return FoundSource(hit["kind"])


def source_of_citation(citation: dict[str, Any], documents: DocumentsById) -> FoundSource:
    """One citation of an answer (spec 008). A fact read from a document carries that
    document's id; any other fact, badge or seller reply is the listing's own data."""
    if citation.get("document_id"):
        return FoundSource(
            "document", documents.get(str(citation["document_id"])), citation.get("page")
        )
    if citation["kind"] == "model_stats":
        return FoundSource("model_stats")
    return FoundSource("listing_card")


def source_matches(expected: ExpectedSource, found: FoundSource) -> bool:
    if expected.kind != found.kind:
        return False
    if not isinstance(expected, DocumentSource):
        return True
    return found.document == DocumentIdentity(expected.document_type, expected.issue_date) and (
        expected.page is None or expected.page == found.page
    )


def any_expected_found(expected: list[ExpectedSource], found: list[FoundSource]) -> bool:
    return any(source_matches(wanted, source) for wanted in expected for source in found)
