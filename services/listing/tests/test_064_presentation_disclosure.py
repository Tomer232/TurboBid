"""Spec 064: simulated Seller disclosure stages on presentation demo listings, through HTTP,
real Postgres and a mocked search agent. No model is called."""

import uuid
from collections.abc import Callable
from dataclasses import replace
from datetime import timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from find_testkit import FakeFindAgent
from listing import badge_actions
from listing.agent_client import AgentClient
from listing.disclosure_text import description, heading
from listing.models import Listing, Outbox, Publication, User, UserIdentity
from listing.presentation_disclosure import title_stage
from listing.schemas import BadgeOut, ReasonOut
from listing_testkit import FakeClock, create_listing, sign_up, transition
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from test_vehicle_history import NOW, VIN

API = "/api/v1/listings"
DISCLOSED = {
    "en": "Simulated demo listing. Not a real offer; no documents were checked.",
    "he": "מודעת הדמיה. זו אינה הצעת מכירה אמיתית; לא נבדקו מסמכים.",
}
SIMULATED = "simulated_disclosure"


def demo_titles(stage: int) -> dict[str, str]:
    return {
        "en": f"Toyota Corolla 2019 · Demo S{stage}/3",
        "he": f"טויוטה קורולה 2019 · הדמיה S{stage}/3",
    }


@pytest.fixture
def presentation(app: FastAPI, monkeypatch: pytest.MonkeyPatch, clock: FakeClock) -> FakeFindAgent:
    clock.set(NOW)
    settings = replace(
        app.state.settings, history_origin="presentation", disclosure_publication="live"
    )
    monkeypatch.setitem(app.state._state, "settings", settings)
    fake = FakeFindAgent()
    monkeypatch.setitem(
        app.state._state,
        "agent_client",
        AgentClient("http://agent.test", 5, transport=httpx.MockTransport(fake)),
    )
    return fake


def importer_seller(db: Session, email: str | None = None, *, password: str | None = None) -> User:
    """A seller as the batch importer writes one: no password and no external identity."""
    user = User(
        id=uuid.uuid4(),
        email=email or f"batch300-seller-{uuid.uuid4().int % 1000:03d}@example.com",
        display_name="Demo seller",
        password_hash=password,
        locale="he",
    )
    db.add(user)
    db.commit()
    return user


def live_listing(
    client: TestClient,
    add_vehicle: Callable,
    plate: str,
    *,
    titles: dict[str, str],
    descriptions: dict[str, str] = DISCLOSED,
) -> str:
    sign_up(client)
    add_vehicle(plate, vin=VIN)
    key = create_listing(client, plate, title=titles, description=descriptions)["id"]
    assert client.post(f"{API}/{key}/submit").status_code == 202
    assert transition(client, key, "live").is_success
    return key


def hand_to(db: Session, key: str, seller: User) -> None:
    db.get(Listing, UUID(key)).seller_id = seller.id
    db.commit()


def evaluate(client: TestClient, key: str) -> dict[str, Any]:
    response = client.post(f"/internal/v1/listings/{key}/evaluate")
    assert response.is_success, response.text
    return response.json()


def badges(client: TestClient, key: str) -> list[dict[str, Any]]:
    return client.get(f"{API}/{key}").json()["badges"]


def demo_listing(
    client: TestClient, add_vehicle: Callable, db: Session, plate: str, stage: int
) -> str:
    key = live_listing(client, add_vehicle, plate, titles=demo_titles(stage))
    hand_to(db, key, importer_seller(db, f"batch300-seller-{stage:03d}@example.com"))
    evaluate(client, key)
    return key


# ---------- the title marker (C-9) ----------


@pytest.mark.parametrize("stage", [0, 1, 2, 3])
def test_c9_both_titles_carry_the_same_stage(stage: int) -> None:
    titles = demo_titles(stage)
    assert title_stage(titles["en"], titles["he"]) == stage


@pytest.mark.parametrize(
    ("title_en", "title_he"),
    [
        ("Corolla · Demo S2/3", "קורולה"),  # Hebrew marker missing
        ("Corolla", "קורולה · הדמיה S2/3"),  # English marker missing
        ("Corolla · Demo S2/3", "קורולה · הדמיה S1/3"),  # stages differ
        ("Corolla · Demo S4/3", "קורולה · הדמיה S4/3"),  # no such stage
        ("Corolla · Demo S2/3 extra", "קורולה · הדמיה S2/3"),  # not at the end
        ("Corolla · Demo S2/3\n", "קורולה · הדמיה S2/3"),  # trailing newline
        ("Corolla · demo s2/3", "קורולה · הדמיה S2/3"),  # wrong case
        ("Corolla - Demo S2/3", "קורולה · הדמיה S2/3"),  # wrong separator
        ("Corolla · Demo S2/3", "קורולה · Demo S2/3"),  # English marker in Hebrew title
    ],
)
def test_c9_a_partial_or_altered_marker_has_no_stage(title_en: str, title_he: str) -> None:
    assert title_stage(title_en, title_he) is None


# ---------- stages 0-3 across detail, browse, Find and card text (C-10, U-1, L-10) ----------


def test_c10_each_stage_publishes_a_labelled_simulated_level(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    make_client: Callable,
) -> None:
    keys = {
        stage: demo_listing(make_client(), add_vehicle, db, f"{stage + 1}111111", stage)
        for stage in range(4)
    }
    for stage, key in keys.items():
        seller, car = badges(client, key)
        assert seller["headline_code"] == SIMULATED
        assert seller["seller_level"] == (stage or None)
        assert seller["colour"] == ("green" if stage else "grey")
        assert seller["completed_groups"] == ["basics", "service", "claims"][:stage]
        assert [r["rule_id"] for r in seller["reasons"]] == ["seller.simulated_disclosure"]
        assert all(r["fact_ids"] == [] for r in seller["reasons"])
        # The Car badge stays genuine: no documents, so the registry alone.
        assert car["headline_code"] == "no_history" and car["colour"] == "grey"
    cards = {item["id"]: item for item in client.get(API).json()["items"]}
    for stage, key in keys.items():
        card = cards[key]["badges"][0]
        assert (card["headline_code"], card.get("seller_level")) == (SIMULATED, stage or None)
    level_two = client.get(API, params={"min_seller_level": 2, "green": ["seller"]}).json()
    assert {item["id"] for item in level_two["items"]} == {keys[2], keys[3]}
    # Browse orders by the same trust rank: the higher simulated level first.
    assert [item["id"] for item in level_two["items"]] == [keys[3], keys[2]]
    presentation.filters = {"min_seller_level": 2}
    presentation.cards_status = 503
    found = client.post(API + "/find", json={"text": "documented seller"}).json()["results"]
    assert [result["listing"]["id"] for result in found] == [keys[3], keys[2]]
    assert all(r["listing"]["badges"][0]["headline_code"] == SIMULATED for r in found)


def test_c9_mileage_conflict_removes_all_simulated_groups(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    key = demo_listing(client, add_vehicle, db, "4111111", 3)
    conflict = badge_actions.mileage_contradiction(50000, 51000, "current")
    assert conflict is not None
    monkeypatch.setattr(badge_actions, "actions_for", lambda inputs: [conflict])
    evaluate(client, key)
    seller = badges(client, key)[0]
    assert seller["colour"] == "red"
    assert seller["seller_level"] is None
    assert seller["completed_groups"] == []
    assert all(r["rule_id"] != "seller.simulated_disclosure" for r in seller["reasons"])


def test_c10_re_evaluation_and_nightly_roll_keep_the_stage(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    clock: FakeClock,
) -> None:
    key = demo_listing(client, add_vehicle, db, "2222222", 2)
    first = badges(client, key)[0]
    revision = evaluate(client, key)["evaluation_revision"]
    assert evaluate(client, key)["evaluation_revision"] == revision
    rank = db.get(Publication, UUID(key)).rank_key
    changes = db.scalar(
        select(func.count()).select_from(Outbox).where(Outbox.event_type == "listing.changed")
    )
    for _ in range(3):
        clock.advance(timedelta(days=1))
        evaluate(client, key)
        assert badges(client, key)[0] == first
    db.expire_all()
    assert db.get(Publication, UUID(key)).rank_key == rank
    assert (
        db.scalar(
            select(func.count()).select_from(Outbox).where(Outbox.event_type == "listing.changed")
        )
        == changes
    )


# ---------- gates: nothing short of every gate opts in (C-9) ----------


def genuine_seller_badge(client: TestClient, key: str) -> None:
    seller = badges(client, key)[0]
    assert seller["headline_code"] != SIMULATED
    assert seller["seller_level"] is None
    assert "seller.simulated_disclosure" not in {r["rule_id"] for r in seller["reasons"]}


def test_c9_a_user_marker_alone_never_opts_in(
    presentation: FakeFindAgent, client: TestClient, add_vehicle: Callable
) -> None:
    """A signed-up seller can type the exact marker and disclosure; it stays genuine."""
    key = live_listing(client, add_vehicle, "3333333", titles=demo_titles(3))
    evaluate(client, key)
    genuine_seller_badge(client, key)


@pytest.mark.parametrize(
    "email",
    [
        "batch300-seller-01@example.com",
        "batch300-seller-0001@example.com",
        "xbatch300-seller-001@example.com",
        "batch300-seller-001@example.com.evil",
        "batch300-seller-001@Example.com",
        "batch300-seller-abc@example.com",
    ],
)
def test_c9_only_the_exact_importer_address_opts_in(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    email: str,
) -> None:
    key = live_listing(client, add_vehicle, "4444444", titles=demo_titles(3))
    hand_to(db, key, importer_seller(db, email))
    evaluate(client, key)
    genuine_seller_badge(client, key)


def test_c9_an_importer_account_someone_can_sign_in_to_stays_genuine(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
) -> None:
    with_password = importer_seller(db, "batch300-seller-101@example.com", password="x")
    key = live_listing(client, add_vehicle, "5555555", titles=demo_titles(3))
    hand_to(db, key, with_password)
    evaluate(client, key)
    genuine_seller_badge(client, key)

    with_google = importer_seller(db, "batch300-seller-102@example.com")
    db.add(
        UserIdentity(
            provider="google", subject="subject-102", user_id=with_google.id, created_at=NOW
        )
    )
    db.commit()
    hand_to(db, key, with_google)
    evaluate(client, key)
    genuine_seller_badge(client, key)


@pytest.mark.parametrize(
    "descriptions",
    [
        {"en": "A lovely car.", "he": DISCLOSED["he"]},
        {"en": DISCLOSED["en"], "he": "רכב מטופל."},
        {"en": "A lovely car. " + DISCLOSED["en"], "he": DISCLOSED["he"]},
    ],
)
def test_c9_both_descriptions_must_open_with_the_disclosure(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    descriptions: dict[str, str],
) -> None:
    key = live_listing(
        client, add_vehicle, "6666666", titles=demo_titles(2), descriptions=descriptions
    )
    hand_to(db, key, importer_seller(db, "batch300-seller-201@example.com"))
    evaluate(client, key)
    genuine_seller_badge(client, key)


def test_c9_genuine_history_origin_never_simulates(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    app: FastAPI,
) -> None:
    key = live_listing(client, add_vehicle, "7777777", titles=demo_titles(3))
    hand_to(db, key, importer_seller(db, "batch300-seller-301@example.com"))
    app.state.settings = replace(
        app.state.settings, history_origin="genuine", history_key_v1="k" * 32
    )
    evaluate(client, key)
    genuine_seller_badge(client, key)


def test_c9_removing_the_marker_restores_the_genuine_badge(
    presentation: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
) -> None:
    key = demo_listing(client, add_vehicle, db, "8888888", 3)
    assert badges(client, key)[0]["seller_level"] == 3
    listing = db.get(Listing, UUID(key))
    listing.title_en = "Toyota Corolla 2019"
    db.commit()
    evaluate(client, key)
    genuine_seller_badge(client, key)


# ---------- the words in both languages (U-1, L-10) ----------


@pytest.mark.parametrize(
    ("locale", "level", "expected"),
    [
        ("en", 2, "Simulated seller disclosure 2 (demo)"),
        ("he", 2, "רמת גילוי מדומה 2 (הדמיה)"),
        ("en", None, "Simulated seller disclosure – (demo)"),
        ("he", None, "רמת גילוי מדומה – (הדמיה)"),
    ],
)
def test_u1_text_names_the_level_as_simulated(
    locale: str, level: int | None, expected: str
) -> None:
    reason = ReasonOut(
        rule_id="seller.simulated_disclosure",
        severity="disclosure",
        level="colour",
        params={},
        fact_ids=[],
    )
    badge = BadgeOut(
        badge="seller",
        colour="green" if level else "grey",
        seller_level=level,
        headline_code=SIMULATED,
        reasons=[reason],
        coverage={"present": 0, "possible": 5, "missing": []},
    )
    assert heading(locale, badge) == expected
    text = description(locale, reason)
    assert ("no documents were checked" if locale == "en" else "לא נבדקו מסמכים") in text
