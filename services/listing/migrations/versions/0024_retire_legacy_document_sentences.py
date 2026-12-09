"""Retire the AI sentences that rest on the legacy document readings (Tomer, 9 Dec 2026).

0023 dropped every document reading made before the badge catalogue changed, but answers
published before that cutover still quote them. This removes those sentences and nothing
else: questions, seller replies, independently sourced sentences and every answer made
after the cutover stay as they are.

The cutover is the moment the listing service applied 0023's marker: the time of the
`document.recheck` events it queued with `catalogue_reread`. If the marker is still there,
the cutover has not happened yet and every stored answer predates it. With neither, the
cutover cannot be placed, so nothing is changed rather than risk a current answer.

Only published Q&A is touched, the questions a buyer can read on a public listing: a removed
question, one that never got an answer, or one on a listing that is not public stays as it is.
A sentence goes only when one of its citations names a document; a retired badge alone does
not show that the claim rests on one.
"""

import json
import logging
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

import sqlalchemy as sa
from alembic import op

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

log = logging.getLogger("alembic.runtime.migration")

# An answer with nothing left goes back to the seller, as one the sources could not answer.
# A seller reply is the answer of `answered_by_seller`, so that status stays.
STATUS_WITHOUT_SENTENCES = {
    "answered": "not_provided",
    "partly_answered": "not_provided",
    "accepted_by_seller": "not_provided",
}

# The Q&A a buyer reads (questions.py list_questions): these statuses on a public listing.
PUBLISHED_QUESTION_STATUSES = (
    "answered",
    "partly_answered",
    "not_provided",
    "answered_by_seller",
    "accepted_by_seller",
)
PUBLIC_LISTING_STATUSES = ("live", "closed")


def _catalogue_cutover(conn: sa.Connection) -> datetime | None:
    if conn.scalar(sa.text("SELECT 1 FROM listing.badge_catalogue_upgrade WHERE id = 1")):
        return datetime.max.replace(tzinfo=UTC)
    return conn.scalar(
        sa.text(
            "SELECT min(created_at) FROM listing.outbox "
            "WHERE event_type = 'document.recheck' "
            "AND payload @> CAST('{\"catalogue_reread\": true}' AS jsonb)"
        )
    )


def _document_fact_sources(conn: sa.Connection) -> set[str]:
    rows = conn.scalars(
        sa.text(
            "SELECT 'fact:' || id FROM listing.facts "
            "WHERE source = 'document' OR document_id IS NOT NULL"
        )
    )
    return set(rows)


def _rests_on_documents(citation: dict[str, Any], document_facts: set[str]) -> bool:
    source_id = citation.get("source_id")
    return (
        citation.get("kind") == "document"
        or citation.get("document_id") is not None
        or source_id in document_facts
    )


def _independent_sentences(
    sentences: list[dict[str, Any]], document_facts: set[str]
) -> list[dict[str, Any]]:
    """A sentence with any citation naming a document goes: its claim may rest on it."""
    return [
        sentence
        for sentence in sentences
        if not any(_rests_on_documents(c, document_facts) for c in sentence["citations"])
    ]


def _store_sentences(conn: sa.Connection, question: sa.Row, kept: list[dict[str, Any]]) -> None:
    status = question.status
    note = question.unanswered_note
    if not kept and status in STATUS_WITHOUT_SENTENCES:
        status = STATUS_WITHOUT_SENTENCES[status]
        note = None
    conn.execute(
        sa.text(
            "UPDATE listing.questions SET sentences = CAST(:sentences AS jsonb), "
            "status = :status, unanswered_note = :note WHERE id = :id"
        ),
        {"sentences": json.dumps(kept), "status": status, "note": note, "id": question.id},
    )


def upgrade() -> None:
    conn = op.get_bind()
    cutover = _catalogue_cutover(conn)
    if cutover is None:
        log.warning("No badge catalogue cutover found; no answer sentence was retired.")
        return
    document_facts = _document_fact_sources(conn)
    questions = conn.execute(
        sa.text(
            "SELECT q.id, q.status, q.sentences, q.unanswered_note FROM listing.questions q "
            "JOIN listing.listings l ON l.id = q.listing_id "
            "WHERE q.answered_at < :cutover AND jsonb_array_length(q.sentences) > 0 "
            "AND q.removed_at IS NULL AND q.status = ANY(:published) "
            "AND l.status = ANY(:public_listing) "
            "ORDER BY q.id FOR UPDATE OF q"
        ),
        {
            "cutover": cutover,
            "published": list(PUBLISHED_QUESTION_STATUSES),
            "public_listing": list(PUBLIC_LISTING_STATUSES),
        },
    )
    retired = changed = 0
    for question in questions.all():
        kept = _independent_sentences(question.sentences, document_facts)
        if len(kept) < len(question.sentences):
            _store_sentences(conn, question, kept)
            retired += len(question.sentences) - len(kept)
            changed += 1
    log.info("Retired %d legacy answer sentences from %d questions.", retired, changed)


def downgrade() -> None:
    """The retired sentences are not kept anywhere: only a database backup restores them."""
