"""C-12, C-13, C-21, I-6: worker publication through both services on local Postgres."""

from collections.abc import Callable
from dataclasses import replace
from typing import Any
from uuid import UUID

import pytest
from agent.models import Chunk
from document_flow_testkit import migrated_agent_database, running_agent, through_http
from fastapi import FastAPI
from fastapi.testclient import TestClient
from listing.disclosure_rules import RULES
from listing.listing_card import ui_label
from listing.models import Outbox
from listing_testkit import FakeClock
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session
from test_badge_action_flow import CHANGED, NOW, action, choose, live, owner_view
from worker.agent_client import AgentClient
from worker.checks import refresh_after_seller_answer
from worker.listing_client import ListingClient


@pytest.mark.nodb
def test_every_public_finding_has_copy_in_both_locales() -> None:
    for locale in ("he", "en"):
        for rule in RULES:
            assert ui_label(locale, f"badges.findings.{rule}").strip()


def test_service_confirmation_reaches_the_public_preview_and_card(
    app: FastAPI,
    client: TestClient,
    make_client: Callable[[], TestClient],
    engine: Engine,
    db: Session,
    aws: Any,
    add_vehicle: Callable,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clock.set(NOW)
    settings = replace(
        app.state.settings, history_origin="presentation", disclosure_publication="live"
    )
    monkeypatch.setitem(app.state._state, "settings", settings)
    key = live(client, add_vehicle, engine)
    owner = owner_view(client, key)
    gap = action(owner, "routine_service")
    saved = choose(
        client, key, gap["id"], owner["evaluation_revision"], "missed_service", confirmed=True
    )
    assert saved.status_code == 200, saved.text
    event = db.scalars(select(Outbox).where(Outbox.event_type == CHANGED)).one()
    revision = event.payload["evaluation_revision"]
    assert type(revision) is int and revision == saved.json()["evaluation_revision"]
    # A second, private-only choice can arrive while the service event is in the queue.
    claims = action(saved.json(), "claims_history")
    dismissed = choose(client, key, claims["id"], revision, "dismiss")
    assert dismissed.json()["evaluation_revision"] > revision
    buyer = make_client()
    path = f"/api/v1/listings/{key}"
    before = buyer.get(path).json()["evaluation_revision"]
    assert before < revision

    with running_agent(migrated_agent_database(), aws.s3) as (agent, _):
        listings = ListingClient(through_http(client))
        cards = AgentClient(through_http(agent))
        pending = listings.get_listing(key)
        assert pending.publication_revision == before
        assert pending.evaluation_revision == dismissed.json()["evaluation_revision"]
        refresh_after_seller_answer(key, revision, listings, cards)
        published = buyer.get(path).json()
        assert "publication_revision" not in published
        assert published["evaluation_revision"] > revision
        assert "badge_actions" not in published and gap["id"] not in str(published)
        car = next(b for b in published["badges"] if b["badge"] == "car")
        assert car["colour"] == "yellow"
        reason = next(r for r in car["reasons"] if r["rule_id"] == "car.missed_service_confirmed")
        assert reason["source_categories"] == ["seller"] and not reason["fact_ids"]
        updated = owner_view(client, key)
        assert updated["evaluation_revision"] == published["evaluation_revision"]
        assert action(updated, "claims_history")["dismissed"]
        # The old seller event is stale. The current card event is safe to replay.
        refresh_after_seller_answer(key, revision, listings, cards)
        refresh_after_seller_answer(key, published["evaluation_revision"], listings, cards)
        assert buyer.get(path).json()["evaluation_revision"] == published["evaluation_revision"]
        with Session(agent.app.state.engine) as store:
            revisions = store.scalars(
                select(Chunk.card_revision).where(Chunk.listing_id == UUID(key))
            )
            assert set(revisions) == {published["evaluation_revision"]}
    assert not db.scalar(text("SELECT count(*) FROM listing.history_events"))
