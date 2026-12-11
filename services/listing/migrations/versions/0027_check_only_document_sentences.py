"""Remove the stored answer sentences that cite a check-only document (spec 047 SC-10, ADR 010).

Insurance policies, claims reports and `other` documents now feed the badge rules only, so an
answer may no longer quote one. In every question that is not removed, a sentence goes when
one of its citations names such a document, by the citation's `document_id` or by citing one
of the document's facts. An `answered` or `partly_answered` question left with no sentence
goes back to the seller as `not_provided`. A suggestion of a check-only document is cleared on
every question. Nothing else changes, and no outbox row or notification is written.
"""

import json
import logging
from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

log = logging.getLogger("alembic.runtime.migration")

# listing.models.CAR_DOCUMENT_TYPES as of this revision; a migration does not import app code.
CAR_DOCUMENT_TYPES = ("vehicle_licence", "garage_invoice", "inspection_report", "odometer_photo")
STATUSES_SENT_BACK_WHEN_EMPTY = ("answered", "partly_answered")


def _check_only_sources(conn: sa.Connection) -> tuple[set[str], set[str]]:
    """The ids of the check-only documents, and the `fact:` source ids of their facts."""
    documents = {
        str(document_id)
        for document_id in conn.scalars(
            sa.text(
                "SELECT id FROM listing.documents "
                "WHERE document_type IS NOT NULL AND NOT document_type = ANY(:car)"
            ),
            {"car": list(CAR_DOCUMENT_TYPES)},
        )
    }
    facts = set(
        conn.scalars(
            sa.text(
                "SELECT 'fact:' || f.id FROM listing.facts f "
                "JOIN listing.documents d ON d.id = f.document_id "
                "WHERE d.document_type IS NOT NULL AND NOT d.document_type = ANY(:car)"
            ),
            {"car": list(CAR_DOCUMENT_TYPES)},
        )
    )
    return documents, facts


def _cites_check_only(citation: dict[str, Any], documents: set[str], facts: set[str]) -> bool:
    return str(citation.get("document_id")) in documents or citation.get("source_id") in facts


def _store_sentences(conn: sa.Connection, question: sa.Row, kept: list[dict[str, Any]]) -> None:
    status = question.status
    note = question.unanswered_note
    suggested = question.suggested_document_type
    if not kept and status in STATUSES_SENT_BACK_WHEN_EMPTY:
        status, note, suggested = "not_provided", None, None
    conn.execute(
        sa.text(
            "UPDATE listing.questions SET sentences = CAST(:sentences AS jsonb), "
            "status = :status, unanswered_note = :note, suggested_document_type = :suggested "
            "WHERE id = :id"
        ),
        {
            "sentences": json.dumps(kept),
            "status": status,
            "note": note,
            "suggested": suggested,
            "id": question.id,
        },
    )


def upgrade() -> None:
    conn = op.get_bind()
    documents, facts = _check_only_sources(conn)
    questions = conn.execute(
        sa.text(
            "SELECT id, status, sentences, unanswered_note, suggested_document_type "
            "FROM listing.questions "
            "WHERE removed_at IS NULL AND jsonb_array_length(sentences) > 0 "
            "ORDER BY id FOR UPDATE"
        )
    )
    removed = changed = 0
    for question in questions.all():
        kept = [
            sentence
            for sentence in question.sentences
            if not any(_cites_check_only(c, documents, facts) for c in sentence["citations"])
        ]
        if len(kept) < len(question.sentences):
            _store_sentences(conn, question, kept)
            removed += len(question.sentences) - len(kept)
            changed += 1
    cleared = conn.execute(
        sa.text(
            "UPDATE listing.questions SET suggested_document_type = NULL "
            "WHERE suggested_document_type IS NOT NULL "
            "AND NOT suggested_document_type = ANY(:car)"
        ),
        {"car": list(CAR_DOCUMENT_TYPES)},
    ).rowcount
    log.info(
        "Removed %d check-only answer sentences from %d questions; cleared %d suggestions.",
        removed,
        changed,
        cleared,
    )


def downgrade() -> None:
    """The removed sentences are not kept anywhere: only a database backup restores them."""
