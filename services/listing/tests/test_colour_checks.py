"""Spec 029 C-20, C-6, C-10: comparison, persistence and public evidence."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event

import pytest
from fastapi.testclient import TestClient
from listing.agent_client import AgentUnavailable
from listing.badge_rules import compare_paint_colours
from listing.colour_checks import ColourEvidence, assess_colour, photo_disagrees
from listing.models import Outbox
from listing_testkit import (
    add_document,
    add_photo,
    create_listing,
    pdf_bytes,
    png_bytes,
    sign_up,
    transition,
)
from sqlalchemy import select
from tb_common.colour_review import (
    PAINT_LABELS,
    ColourReviewIn,
    ColourReviewOut,
    PairJudgements,
    PhotoOutcome,
)

AGREES = PairJudgements(
    photos_licence="compatible", photos_registry="compatible", licence_registry="compatible"
)


def observed(paint: str) -> ColourReviewOut:
    return ColourReviewOut(outcome="usable", paint=paint, photo_indices=[1], pairs=AGREES)


@pytest.mark.nodb
def test_c20_every_vision_label_has_a_deterministic_comparison() -> None:
    assert {
        paint for paint in PAINT_LABELS if compare_paint_colours(paint, paint) != "compatible"
    } == set()


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("paint", "licence", "registry", "conflicts"),
    [
        ("light red", "אדום", "red", set()),
        ("ivory white", "לבן", "white", set()),
        ("red", "white", "white", {("photos", "licence"), ("photos", "registry")}),
        ("turquoise", "white", "לבן", {("photos", "licence"), ("photos", "registry")}),
        ("turquoise", "טורקיז", "turquoise", set()),
        ("white", "red", "white", {("photos", "licence"), ("licence", "registry")}),
        ("white", "white", "red", {("photos", "registry"), ("licence", "registry")}),
        ("dark blue", "blue", "light blue", {("photos", "registry")}),
        ("blue", "light blue", "dark blue", {("licence", "registry")}),
    ],
)
def test_c20_all_pairs_must_agree(
    paint: str, licence: str, registry: str, conflicts: set[tuple[str, str]]
) -> None:
    sources = ColourEvidence((uuid.uuid4(), uuid.uuid4()), "licence", licence, registry)
    # Even a reply claiming every pair compatible cannot hide a deterministic conflict.
    result = assess_colour(sources, observed(paint), "usable")
    assert result.status == ("discrepancy" if conflicts else "clear")
    assert {pair.sources for pair in result.pairs if pair.result == "conflict"} == conflicts
    assert result.photos.photo_ids == [sources.photo_ids[0]]
    assert (result.photos.label, result.licence.label, result.registry.label) == (
        paint,
        licence,
        registry,
    )


@pytest.mark.nodb
@pytest.mark.parametrize(
    "outcome",
    [
        "missing",
        "unreadable",
        "insufficient_light",
        "no_exterior",
        "ambiguous_vehicle",
        "multiple_colours",
        "uncertain",
        "unavailable",
        "pending",
    ],
)
def test_c20_unusable_photos_do_not_clear_or_hide_text_conflicts(outcome: PhotoOutcome) -> None:
    sources = ColourEvidence((), "licence", "white", "ivory white")
    assert assess_colour(sources, None, outcome).status == "incomplete"
    conflict = assess_colour(ColourEvidence((), "licence", "red", "white"), None, outcome)
    assert conflict.status == "discrepancy"
    assert not photo_disagrees(conflict)


@pytest.mark.nodb
def test_c20_uncertainty_cannot_invent_a_licence_or_clear_mixed_paint() -> None:
    for licence in (None, "white / red"):
        sources = ColourEvidence((uuid.uuid4(),), None, licence, "white")
        assert assess_colour(sources, observed("white"), "usable").status == "incomplete"
    sources = ColourEvidence((uuid.uuid4(),), "licence", "white", "white")
    reply = observed("white")
    reply.pairs = AGREES.model_copy(update={"photos_licence": "uncertain"})
    assert assess_colour(sources, reply, "usable").status == "incomplete"


@pytest.mark.nodb
def test_c20_official_change_explains_one_difference_but_keeps_it_visible() -> None:
    sources = ColourEvidence(
        (uuid.uuid4(),), "licence", "white", "red", official_colour_change=True
    )
    explained = assess_colour(sources, observed("white"), "usable")
    assert explained.status == "discrepancy" and explained.official_colour_change
    assert not photo_disagrees(explained)
    assert photo_disagrees(assess_colour(sources, observed("blue"), "usable"))


def _submit(
    client: TestClient, add_vehicle, *, with_licence: bool = True
) -> tuple[str, str | None]:
    sign_up(client)
    add_vehicle("1234567")
    listing_id = create_listing(client, "1234567")["id"]
    document = add_document(client, listing_id, pdf_bytes()).json()["id"] if with_licence else None
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    return listing_id, document


def _store_licence(client: TestClient, document_id: str, colour: str) -> None:
    response = client.put(
        f"/internal/v1/documents/{document_id}/reading",
        json={
            "document_id": document_id,
            "outcome": "read",
            "document_type": "vehicle_licence",
            "read_method": "text",
            "issue_date": "2026-11-30",
            "issuer": "Test registry",
            "fields": [
                {
                    "name": "plate",
                    "value": "1234567",
                    "quote": "1234567",
                    "page": 1,
                    "status": "verified",
                },
                {
                    "name": "colour",
                    "value": colour,
                    "quote": colour,
                    "page": 1,
                    "status": "verified",
                },
            ],
        },
    )
    assert response.status_code == 200, response.text


def _evaluate(client: TestClient, listing_id: str, *, review: bool = True) -> None:
    response = client.post(
        f"/internal/v1/listings/{listing_id}/evaluate",
        params={"review_colour": review},
    )
    assert response.status_code == 200, response.text


def test_c20_current_evidence_reused_and_replaced_in_seller_and_buyer_views(
    client, app, add_vehicle, monkeypatch, db
) -> None:
    calls: list[ColourReviewIn] = []

    def review(body: ColourReviewIn) -> ColourReviewOut:
        calls.append(body)
        return observed("white")

    monkeypatch.setattr(app.state.agent_client, "review_colour", review)
    listing_id, licence_id = _submit(client, add_vehicle)
    assert licence_id is not None
    _store_licence(client, licence_id, "לבן שנהב")
    path = f"/api/v1/listings/{listing_id}"
    assert client.get(path).json()["colour_check"]["photo_outcome"] == "pending"
    _evaluate(client, listing_id, review=False)
    badges_without_vision = client.get(path).json()["badges"]
    _evaluate(client, listing_id)
    _evaluate(client, listing_id)
    assert transition(client, listing_id, "live").status_code == 200
    assert len(calls) == 1 and calls[0].licence == "לבן שנהב" and calls[0].registry == "לבן"
    owner = client.get(path).json()
    first_photo = owner["photos"][0]["id"]
    with TestClient(app) as buyer:
        assert buyer.get(path).json()["colour_check"] == owner["colour_check"]
    assert owner["colour_check"]["status"] == "clear"
    assert owner["colour_check"]["photos"]["photo_ids"] == [first_photo]
    assert owner["badges"] == badges_without_vision
    assert next(b for b in owner["badges"] if b["badge"] == "seller")["colour"] == "yellow"

    added = add_photo(client, listing_id, png_bytes(seed=123)).json()["id"]
    assert client.delete(f"{path}/photos/{first_photo}").status_code == 204
    assert client.get(path).json()["colour_check"]["photos"] == {"label": None, "photo_ids": []}
    assert (
        len(db.scalars(select(Outbox).where(Outbox.event_type == "listing.photos_changed")).all())
        == 2
    )
    _evaluate(client, listing_id, review=False)
    assert len(calls) == 1
    _evaluate(client, listing_id)
    assert client.get(path).json()["colour_check"]["photos"]["photo_ids"] == [added]

    assert client.delete(f"{path}/documents/{licence_id}").status_code == 204
    _evaluate(client, listing_id)
    assert calls[-1].licence is None
    assert client.get(path).json()["colour_check"]["status"] == "incomplete"


def test_c20_failure_is_incomplete_and_explicit_retry_after_cooldown(
    client, app, add_vehicle, monkeypatch, clock
) -> None:
    calls = 0

    def review(body: ColourReviewIn) -> ColourReviewOut:
        nonlocal calls
        calls += 1
        assert body.licence is None
        if calls == 1:
            raise AgentUnavailable("test outage")
        return observed("red")

    monkeypatch.setattr(app.state.agent_client, "review_colour", review)
    listing_id, _ = _submit(client, add_vehicle, with_licence=False)
    _evaluate(client, listing_id)
    assert transition(client, listing_id, "live").status_code == 200
    path = f"/api/v1/listings/{listing_id}"
    state = client.get(path).json()["colour_check"]
    assert (state["status"], state["photo_outcome"]) == ("incomplete", "unavailable")
    _evaluate(client, listing_id)
    assert calls == 1
    clock.set(clock() + timedelta(minutes=6))
    _evaluate(client, listing_id, review=False)
    assert calls == 1
    _evaluate(client, listing_id)
    state = client.get(path).json()
    assert state["colour_check"]["status"] == "discrepancy"
    identity = next(b for b in state["badges"] if b["badge"] == "seller")
    assert identity["colour"] == "yellow"
    assert any(r["rule_id"] == "seller.photo_colour_mismatch" for r in identity["reasons"])

    assert add_photo(client, listing_id, png_bytes(seed=42)).status_code == 201
    changed = client.get(path).json()
    assert changed["colour_check"]["photo_outcome"] == "pending"
    identity = next(b for b in changed["badges"] if b["badge"] == "seller")
    assert all(r["rule_id"] != "seller.photo_colour_mismatch" for r in identity["reasons"])
    assert calls == 2


def test_c20_replacing_photos_during_review_discards_stale_answer(
    client, app, add_vehicle, monkeypatch, db
) -> None:
    started, finish = Event(), Event()

    def review(_body: ColourReviewIn) -> ColourReviewOut:
        started.set()
        assert finish.wait(10)
        return observed("red")

    monkeypatch.setattr(app.state.agent_client, "review_colour", review)
    listing_id, _ = _submit(client, add_vehicle, with_licence=False)
    path = f"/api/v1/listings/{listing_id}"
    first_photo = client.get(path).json()["photos"][0]["id"]
    with ThreadPoolExecutor(max_workers=1) as pool:
        evaluation = pool.submit(_evaluate, client, listing_id)
        try:
            assert started.wait(10)
            assert add_photo(client, listing_id, png_bytes(seed=123)).status_code == 201
            assert client.delete(f"{path}/photos/{first_photo}").status_code == 204
        finally:
            finish.set()
        evaluation.result(timeout=10)
    assert transition(client, listing_id, "live").status_code == 200
    assert client.get(path).json()["colour_check"]["photo_outcome"] == "pending"
    assert (
        db.scalar(select(Outbox).where(Outbox.event_type == "listing.photos_changed")) is not None
    )
