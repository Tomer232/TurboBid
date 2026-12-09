"""Apply the 037b evidence cutover once, before the listing service accepts requests."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select, text
from sqlalchemy.orm import Session
from tb_common.request_id import new_request_id, reset_request_id, set_request_id

from listing import badge_rules
from listing.evaluation import evaluate_in_transaction, store_badges
from listing.events import add_event
from listing.listing_evidence import rule_fact
from listing.live_documents import DOCUMENT_RECHECK, queue_document_check
from listing.models import Document, DocumentStatus, Fact, FactSource, Listing, ListingStatus


def _queue_rereads(db: Session, listing: Listing, now: datetime) -> None:
    documents = db.scalars(
        select(Document).where(Document.listing_id == listing.id).order_by(Document.id)
    )
    for document in documents:
        document.status = DocumentStatus.uploaded
        document.document_type = None
        document.read_method = None
        document.issue_date = None
        document.issue_date_found = None
        document.issuer = None
        document.unreadable_reason = None
        document.reading_revision = None
        queue_document_check(db, document, DOCUMENT_RECHECK, now, catalogue_reread=True)


def _evaluate_closed(db: Session, listing: Listing, now: datetime) -> None:
    facts = db.scalars(
        select(Fact).where(
            Fact.listing_id == listing.id,
            Fact.source.in_((FactSource.registry, FactSource.seller)),
        )
    )
    inputs = badge_rules.RuleInputs(
        facts=tuple(rule_fact(fact) for fact in facts),
        documents=(),
        history=(),
        licensed_stations=frozenset(),
        today=now.date(),
    )
    store_badges(db, listing.id, badge_rules.evaluate(inputs).badges, now)


def refresh_badge_catalogue(db: Session, now: datetime) -> None:
    """MG-2: the locked marker, badge changes and outbox rows commit together."""
    marker = db.scalar(
        text("SELECT id FROM listing.badge_catalogue_upgrade WHERE id = 1 FOR UPDATE")
    )
    if marker is None:
        return
    request_id = new_request_id()
    token = set_request_id(request_id)
    try:
        live = False
        listings = db.scalars(
            select(Listing)
            .where(Listing.status.in_((ListingStatus.live, ListingStatus.closed)))
            .order_by(Listing.id)
            .with_for_update()
        )
        for listing in listings:
            if listing.status == ListingStatus.live:
                live = True
                _queue_rereads(db, listing, now)
                db.flush()
                evaluate_in_transaction(db, listing, now)
            else:
                _evaluate_closed(db, listing, now)
        if live:
            add_event(db, "badges.reevaluate", {"request_id": request_id}, now)
        db.execute(text("DELETE FROM listing.badge_catalogue_upgrade WHERE id = 1"))
    finally:
        reset_request_id(token)
