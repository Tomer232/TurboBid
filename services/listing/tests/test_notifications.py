"""Spec 009a: notification records, their text in the recipient's language, the events the
worker needs, and the user's own list (NA-1 to NA-4, N-8.a, N-7.a, I-9; AC-1 to AC-3,
AC-13 to AC-15, AC-18)."""

from __future__ import annotations

import json
import re
import threading
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from listing import openapi
from listing.email_text import badge_lines, email_catalogue, format_date_time, render
from listing.listing_card import reason_text
from listing.models import Badge, Listing, Notification, Outbox, Question
from listing_testkit import (
    bid,
    close_now,
    create_listing,
    end_now,
    make_live,
    sign_up,
    transition,
)
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

NOTIFICATIONS = "/internal/v1/notifications"
SITE = "http://localhost:3000"
KINDS = (
    "listing_live",
    "check_failed",
    "outbid",
    "question_for_seller",
    "question_answered",
    "auction_won",
    "auction_sold",
    "auction_unsold",
    "bid_received",
    "listing_changed",
)
LISTING_CHANGES = {
    "documents_added": ["vehicle_licence"],
    "documents_removed": [],
    "badge_changes": [{"badge": "seller", "from": "yellow", "to": "green"}],
}


def outbox(db: Session, event_type: str) -> list[Outbox]:
    db.expire_all()
    return db.scalars(select(Outbox).where(Outbox.event_type == event_type)).all()


def create(
    client: TestClient, user_id: str, kind: str, listing_id: str, **extra: Any
) -> httpx.Response:
    body = {
        "event_id": extra.pop("event_id", str(uuid.uuid4())),
        "user_id": user_id,
        "kind": kind,
        "listing_id": listing_id,
        "params": extra.pop("params", {}),
    }
    return client.post(NOTIFICATIONS, json=body)


def add_badges(db: Session, listing_id: str) -> None:
    for badge, colour, rule in (
        ("seller", "green", "seller.complete"),
        ("car", "yellow", "car.claims_found"),
    ):
        db.add(
            Badge(
                listing_id=listing_id,
                badge=badge,
                colour=colour,
                reasons=[{"rule_id": rule, "level": "colour", "params": {}, "fact_ids": []}],
                coverage={},
                nudges=[],
                evaluated_at=datetime.now(UTC),
            )
        )
    db.commit()


def add_question(db: Session, listing_id: str, asker_id: str, text: str) -> str:
    question = Question(
        id=uuid.uuid4(),
        listing_id=listing_id,
        asker_id=asker_id,
        text=text,
        language="en",
        status="not_provided",
        sentences=[],
    )
    db.add(question)
    db.commit()
    return str(question.id)


@pytest.fixture
def sold(client, make_client, add_vehicle, db, engine):
    """A seller and a buyer in the given locales, and a listing the buyer won for 65,000."""

    def _make(seller_locale: str = "en", buyer_locale: str = "en") -> dict:
        add_vehicle()
        seller = sign_up(
            client, email="seller@example.com", display_name="Dana", locale=seller_locale
        )
        listing = make_live(client)
        add_badges(db, listing["id"])
        buyer_client = make_client()
        buyer = sign_up(
            buyer_client, email="buyer@example.com", display_name="Amir", locale=buyer_locale
        )
        assert bid(buyer_client, listing["id"], 65000).status_code == 201
        return {"seller": seller, "buyer": buyer, "listing": listing, "buyer_client": buyer_client}

    return _make


# ---------- events (AC-1, AC-18) ----------


def test_ac1_sign_up_writes_one_user_created_row(client, db):
    """AC-1 / NA-1: sign-up leaves one `user.created` outbox row with the user's id."""
    user = sign_up(client)
    rows = outbox(db, "user.created")
    assert len(rows) == 1
    assert rows[0].payload["user_id"] == user["id"]
    assert set(rows[0].payload) >= {"event_id", "user_id", "occurred_at"}


def test_ac1_check_failed_transition_writes_one_row(client, add_vehicle, db):
    """AC-1 / NA-2: the move to `check_failed` leaves one `listing.check_failed` row with
    the reason; repeating the transition adds none."""
    add_vehicle()
    seller = sign_up(client)
    listing_id = create_listing(client)["id"]
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert transition(client, listing_id, "check_failed", "licence_mismatch").status_code == 200
    assert transition(client, listing_id, "check_failed", "licence_mismatch").status_code == 200
    rows = outbox(db, "listing.check_failed")
    assert len(rows) == 1
    payload = rows[0].payload
    assert payload["listing_id"] == listing_id
    assert payload["seller_id"] == seller["id"]
    assert payload["reason"] == {"code": "licence_mismatch", "message": ""}
    assert set(payload) >= {"event_id", "occurred_at"}


def test_ac18_auction_closed_rows_carry_request_id(client, sold, engine, db):
    """AC-18 / E-1: `auction.closed` carries the request id of the close call."""
    world = sold()
    listing_id = world["listing"]["id"]
    end_now(engine, listing_id)
    resp = client.post(
        f"/internal/v1/listings/{listing_id}/close", headers={"X-Request-Id": "req-close-1"}
    )
    assert resp.status_code == 200
    rows = outbox(db, "auction.closed")
    assert [r.payload["request_id"] for r in rows] == ["req-close-1"]


# ---------- the record (AC-2, NA-3) ----------


def test_ac2_creating_twice_returns_the_same_record(client, sold, db):
    """AC-2 / N-8.a: 201 then 200 with the same id; `sent` stays false until marked."""
    world = sold()
    event_id = str(uuid.uuid4())
    args = (client, world["buyer"]["id"], "auction_won", world["listing"]["id"])
    close_now(client, db.get_bind(), world["listing"]["id"])
    first = create(*args, event_id=event_id)
    second = create(*args, event_id=event_id)
    assert first.status_code == 201, first.text
    assert second.status_code == 200
    assert first.json() == second.json()
    assert first.json()["sent"] is False


def test_ac2_simultaneous_creates_leave_one_row(app, sold, db):
    """AC-2: two creates at the same moment leave one row and both get it."""
    world = sold()
    event_id = str(uuid.uuid4())
    results: list[dict] = []
    barrier = threading.Barrier(2)

    def worker() -> None:
        with TestClient(app) as c:
            barrier.wait()
            resp = create(
                c, world["seller"]["id"], "listing_live", world["listing"]["id"], event_id=event_id
            )
            results.append({"status": resp.status_code, **resp.json()})

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(r["status"] for r in results) == [200, 201]
    assert results[0]["id"] == results[1]["id"]
    assert db.scalar(select(func.count()).select_from(Notification)) == 1


def test_na3_mark_sent_twice_is_harmless(client, sold):
    """NA-3: marking sent returns `sent: true`; a second mark keeps it; the next create
    returns the record as sent."""
    world = sold()
    event_id = str(uuid.uuid4())
    created = create(
        client, world["seller"]["id"], "listing_live", world["listing"]["id"], event_id=event_id
    ).json()
    for _ in range(2):
        resp = client.put(f"{NOTIFICATIONS}/{created['id']}/sent")
        assert resp.status_code == 200
        assert resp.json()["sent"] is True
    again = create(
        client, world["seller"]["id"], "listing_live", world["listing"]["id"], event_id=event_id
    )
    assert again.status_code == 200
    assert again.json()["sent"] is True
    assert client.put(f"{NOTIFICATIONS}/{uuid.uuid4()}/sent").status_code == 404


def test_n8a_unknown_user_listing_and_params_that_do_not_fit_the_kind(client, sold):
    """N-8.a: unknown user or listing is 404; params must fit the kind (I-9.b)."""
    world = sold()
    seller_id, listing_id = world["seller"]["id"], world["listing"]["id"]
    assert create(client, str(uuid.uuid4()), "listing_live", listing_id).json()["code"] == (
        "user_not_found"
    )
    assert create(client, seller_id, "listing_live", str(uuid.uuid4())).json()["code"] == (
        "listing_not_found"
    )
    for kind, params in (
        ("outbid", {}),
        ("outbid", {"amount": "a lot"}),
        ("listing_live", {"amount": 5}),
        ("auction_unsold", {"outcome": "sold"}),
        ("question_for_seller", {"question_id": "nope"}),
        ("bid_received", {"amount": 50000, "bidder_id": "nope"}),
        ("listing_changed", {**LISTING_CHANGES, "documents_added": ["not_a_document"]}),
        (
            "listing_changed",
            {**LISTING_CHANGES, "badge_changes": [{"badge": "seller", "to": "green"}]},
        ),
        ("listing_changed", {**LISTING_CHANGES, "other_email": "other@example.com"}),
    ):
        resp = create(client, seller_id, kind, listing_id, params=params)
        assert resp.status_code == 422, (kind, params)
        assert resp.json()["code"] == "validation_error"


def test_spec033_nf24_a_removed_question_is_never_written_into_an_email(client, sold, db):
    """Spec 033 NF-24 / QM-4: once removed, a question_for_seller record about it is not
    created, so its text reaches no email."""
    world = sold()
    listing_id, seller_id = world["listing"]["id"], world["seller"]["id"]
    question_id = add_question(db, listing_id, world["buyer"]["id"], "Was it ever in a flood?")
    db.execute(
        update(Question)
        .where(Question.id == question_id)
        .values(removed_at=datetime.now(UTC), removed_by=seller_id)
    )
    db.commit()
    params = {"question_id": question_id}
    resp = create(client, seller_id, "question_for_seller", listing_id, params=params)
    assert (resp.status_code, resp.json()["code"]) == (404, "question_not_found")


def test_nb4_other_party_email_only_to_the_two_parties(client, sold, db, make_client):
    """NB-4: `auction_won` goes to the winner and `auction_sold` to the seller, and only for
    a sold listing; any other recipient is refused."""
    world = sold()
    listing_id = world["listing"]["id"]
    seller_id, buyer_id = world["seller"]["id"], world["buyer"]["id"]
    assert create(client, buyer_id, "auction_won", listing_id).json()["code"] == (
        "listing_not_sold"
    )
    close_now(client, db.get_bind(), listing_id)
    stranger = sign_up(make_client())
    for user_id, kind in (
        (seller_id, "auction_won"),
        (buyer_id, "auction_sold"),
        (stranger["id"], "auction_won"),
    ):
        resp = create(client, user_id, kind, listing_id)
        assert resp.status_code == 422
        assert resp.json()["code"] == "wrong_recipient"


# ---------- the text (AC-14, AC-15) ----------


def render_every_kind(client: TestClient, db: Session, world: dict[str, Any]) -> dict[str, dict]:
    """One record of every kind, each to its natural recipient."""
    listing_id = world["listing"]["id"]
    seller_id, buyer_id = world["seller"]["id"], world["buyer"]["id"]
    question_id = add_question(db, listing_id, buyer_id, "Was the timing belt changed?")
    before_close = {
        "listing_live": create(client, seller_id, "listing_live", listing_id),
        "outbid": create(client, buyer_id, "outbid", listing_id, params={"amount": 1234567}),
        "bid_received": create(
            client,
            seller_id,
            "bid_received",
            listing_id,
            params={"amount": 65000, "bidder_id": buyer_id},
        ),
        "listing_changed": create(
            client, buyer_id, "listing_changed", listing_id, params=LISTING_CHANGES
        ),
        "question_for_seller": create(
            client,
            seller_id,
            "question_for_seller",
            listing_id,
            params={"question_id": question_id},
        ),
        "question_answered": create(client, buyer_id, "question_answered", listing_id),
        "auction_unsold": create(
            client, seller_id, "auction_unsold", listing_id, params={"outcome": "no_bids"}
        ),
    }
    db.execute(
        update(Listing)
        .where(Listing.id == listing_id)
        .values(status_reason={"code": "licence_mismatch", "message": "", "details": {}})
    )
    db.commit()
    before_close["check_failed"] = create(client, seller_id, "check_failed", listing_id)
    close_now(client, db.get_bind(), listing_id)
    after_close = {
        "auction_won": create(client, buyer_id, "auction_won", listing_id),
        "auction_sold": create(client, seller_id, "auction_sold", listing_id),
    }
    texts = {}
    for kind, resp in {**before_close, **after_close}.items():
        assert resp.status_code == 201, (kind, resp.text)
        texts[kind] = resp.json()
    return texts


@pytest.mark.parametrize("locale", ["he", "en"])
def test_035_ac17_every_kind_renders_in_both_locales(
    client: TestClient, sold: Callable[..., dict], db: Session, locale: str
) -> None:
    """035 AC-17 / 009 AC-15: each kind renders with no raw key and no unfilled
    placeholder; the body starts with the subject; the subject is one line under 100
    characters, as SNS requires (I-9.e)."""
    world = sold(seller_locale=locale, buyer_locale=locale)
    texts = render_every_kind(client, db, world)
    assert set(email_catalogue("he")) == set(email_catalogue("en"))
    assert set(texts) == set(KINDS)
    for kind, text in texts.items():
        for value in (text["subject"], text["body"]):
            assert not re.search(r"\{\w+\}", value), (kind, value)
            assert f"{kind}." not in value
        assert text["body"].startswith(text["subject"] + "\n\n")
        assert len(text["subject"]) < 100 and "\n" not in text["subject"]
        link_prefix = f"{SITE}/{locale}/"
        assert link_prefix in text["body"], kind


def test_ac15_dates_prices_and_links_follow_the_locale(client, sold, db):
    """AC-15 / I-9.c / I-9.d: Israel time with numeric fields only, NIS with the locale's
    grouping, and links to pages that exist in the recipient's language."""
    world = sold(seller_locale="he", buyer_locale="en")
    texts = render_every_kind(client, db, world)
    listing_id = world["listing"]["id"]
    assert re.search(r"\d{1,2}\.\d{1,2}\.\d{4}, \d{2}:\d{2}", texts["listing_live"]["body"])
    assert "1,234,567" in texts["outbid"]["body"] and "₪" in texts["outbid"]["body"]
    assert f"{SITE}/en/listings/{listing_id}" in texts["outbid"]["body"]
    assert f"{SITE}/he/sell/{listing_id}" in texts["check_failed"]["body"]
    assert (
        f"{SITE}/he/listings/{listing_id}#questions-heading"
        in (texts["question_for_seller"]["body"])
    )
    assert "Was the timing belt changed?" in texts["question_for_seller"]["body"]


def test_ac15_english_date_pattern(client, sold, db):
    """I-9.c: English dates read `05/12/2026, 17:09`."""
    world = sold(seller_locale="en")
    text = create(client, world["seller"]["id"], "listing_live", world["listing"]["id"]).json()
    assert re.search(r"\d{2}/\d{2}/\d{4}, \d{2}:\d{2}", text["body"])


@pytest.mark.parametrize(
    ("locale", "seller", "car"),
    [
        ("he", "שקיפות: ירוק", "הרכב: צהוב"),
        ("en", "Seller: Green", "Car: Yellow"),
    ],
)
def test_037b_ac18_live_email_lists_badges_and_reasons(
    client, sold, locale: str, seller: str, car: str
) -> None:
    world = sold(seller_locale=locale)
    text = create(client, world["seller"]["id"], "listing_live", world["listing"]["id"]).json()
    assert seller in text["body"]
    assert car in text["body"]
    assert reason_text(locale, "seller.complete", {}) in text["body"]
    assert reason_text(locale, "car.claims_found", {}) in text["body"]


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("locale", "no_licence", "inspection_expired"),
    [
        ("en", "No readable vehicle licence", "No inspection dated within the last 90 days"),
        ("he", "אין רישיון רכב קריא", "אין בדיקת רכב מ־90 הימים האחרונים"),
    ],
)
def test_037b_ac18_email_explains_missing_readable_licence_and_recent_inspection(
    locale: str, no_licence: str, inspection_expired: str
) -> None:
    seller = Badge(
        badge="seller",
        colour="yellow",
        reasons=[
            {"rule_id": "seller.no_licence", "params": {}},
            {"rule_id": "seller.inspection_expired", "params": {}},
        ],
    )
    body = badge_lines(locale, [seller])
    assert no_licence in body
    assert inspection_expired in body


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("locale", "window_start", "window_end", "repair_date"),
    [
        ("en", "01/07/2024", "09/11/2026", "02/03/2026"),
        ("he", "1.7.2024", "9.11.2026", "2.3.2026"),
    ],
)
def test_037b_ac18_badge_reason_email_dates_follow_the_recipient_locale(
    locale: str, window_start: str, window_end: str, repair_date: str
) -> None:
    period = {"from": "2024-07-01", "to": "2026-11-09"}
    seller = Badge(
        badge="seller",
        colour="yellow",
        reasons=[
            {"rule_id": "seller.claims_not_covered", "params": period},
        ],
    )
    car = Badge(
        badge="car",
        colour="yellow",
        reasons=[
            {"rule_id": "car.body_repair", "params": {"date": "2026-03-02"}},
        ],
    )
    body = badge_lines(locale, [seller, car])
    assert (
        reason_text(
            locale,
            "seller.claims_not_covered",
            {
                "from": window_start,
                "to": window_end,
            },
        )
        in body
    )
    assert reason_text(locale, "car.body_repair", {"date": repair_date}) in body
    assert period == {"from": "2024-07-01", "to": "2026-11-09"}


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("locale", "licence", "gaps"),
    [
        (
            "en",
            "The licence's validity date and year could not be confirmed. The licence's model "
            "is A4; the registry has A6. Re-check the licence or upload a clearer copy.",
            "Claims history not shown for 01/07/2024 – 31/07/2026.",
        ),
        (
            "he",
            "לא ניתן היה לאמת ברישיון את תאריך התוקף ושנת הייצור. הדגם ברישיון: A4. "
            "במאגר משרד התחבורה: A6. יש לבדוק את הרישיון שוב או להעלות עותק ברור יותר.",
            "היסטוריית התביעות לא הוצגה מ־1.7.2024 עד 31.7.2026.",
        ),
    ],
)
def test_045_tx1_seller_email_names_licence_fields_and_claims_gaps(
    locale: str, licence: str, gaps: str
) -> None:
    """045 LI-2, GP-1, TX-1: the listing_live email is the seller's, with the seller's text."""
    seller = Badge(
        badge="seller",
        colour="yellow",
        reasons=[
            {
                "rule_id": "seller.licence_incomplete",
                "params": {
                    "unconfirmed": ["validity_date", "year"],
                    "different": [{"field": "model", "licence": "A4", "registry": "A6"}],
                },
            },
            {
                "rule_id": "seller.claims_not_covered",
                "params": {
                    "from": "2024-07-01",
                    "to": "2026-11-09",
                    "gaps": [{"from": "2024-07-01", "to": "2026-07-31"}],
                },
            },
        ],
    )
    body = badge_lines(locale, [seller])
    assert licence in body
    assert gaps in body


def test_035_ac5_ac16_account_emails_only_in_sale_messages(
    client: TestClient, sold: Callable[..., dict], db: Session
) -> None:
    """035 AC-5, AC-16 / 009 NB-4: sale emails include the other party's name and email."""
    world = sold()
    texts = render_every_kind(client, db, world)
    assert "Dana (seller@example.com)" in texts["auction_won"]["body"]
    assert "Amir (buyer@example.com)" in texts["auction_sold"]["body"]
    for kind in set(KINDS) - {"auction_won", "auction_sold"}:
        assert "@" not in texts[kind]["body"], kind


@pytest.mark.parametrize(
    ("reserve", "amount", "reserve_line"),
    [
        (50000, 49000, "This bid is below your reserve price."),
        (50000, 50000, "This bid meets your reserve price."),
        (None, 49000, "You did not set a reserve price for this listing."),
    ],
)
def test_035_ac4_bid_receipt_describes_its_event_after_a_later_bid(
    client: TestClient,
    make_client: Callable[[], TestClient],
    add_vehicle: Callable[..., dict],
    db: Session,
    reserve: int | None,
    amount: int,
    reserve_line: str,
) -> None:
    add_vehicle()
    seller = sign_up(client, locale="en")
    listing = make_live(client, starting_price=40000, reserve_price=reserve)
    bidder = make_client()
    sign_up(bidder, display_name="Amir", email="amir@example.com")
    assert bid(bidder, listing["id"], amount).status_code == 201
    [event] = outbox(db, "bid.placed")
    later = make_client()
    sign_up(later, display_name="Dana")
    assert bid(later, listing["id"], 52000).status_code == 201

    response = create(
        client,
        seller["id"],
        "bid_received",
        listing["id"],
        event_id=str(event.id),
        params={key: event.payload[key] for key in ("amount", "bidder_id")},
    )
    assert response.status_code == 201, response.text
    body = response.json()["body"]
    assert f"Amir placed a bid of ₪{amount:,}." in body
    assert reserve_line in body
    assert "52,000" not in body and "amir@example.com" not in body
    assert format_date_time("en", datetime.fromisoformat(listing["ends_at"])) in body
    assert body.endswith(f"{SITE}/en/listings/{listing['id']}")


@pytest.mark.parametrize(
    ("locale", "added", "badge", "removed_heading"),
    [
        (
            "en",
            "Documents added:\nVehicle licence",
            "Seller: was Yellow, now Green",
            "Documents removed",
        ),
        ("he", "מסמכים שנוספו:\nרישיון רכב", "שקיפות: קודם צהוב, עכשיו ירוק", "מסמכים שהוסרו"),
    ],
)
def test_035_ac13_change_email_uses_localized_nonempty_sections(
    client: TestClient,
    sold: Callable[..., dict],
    locale: str,
    added: str,
    badge: str,
    removed_heading: str,
) -> None:
    world = sold(buyer_locale=locale)
    listing_id = world["listing"]["id"]
    response = create(
        client, world["buyer"]["id"], "listing_changed", listing_id, params=LISTING_CHANGES
    )
    assert response.status_code == 201, response.text
    body = response.json()["body"]
    assert added in body and badge in body
    assert removed_heading not in body
    assert body.endswith(f"{SITE}/{locale}/listings/{listing_id}")


def test_037b_ac18_legacy_badge_events_and_saved_email_drop_the_old_line(client, sold, db) -> None:
    world = sold(buyer_locale="en")
    listing_id = world["listing"]["id"]
    event_id = str(uuid.uuid4())
    changed = {"badge": "history", "from": "yellow", "to": "green"}
    params = {**LISTING_CHANGES, "badge_changes": [changed, *LISTING_CHANGES["badge_changes"]]}
    arguments = (client, world["buyer"]["id"], "listing_changed", listing_id)
    response = create(*arguments, event_id=event_id, params=params)
    assert response.status_code == 201
    assert "History:" not in response.json()["body"]
    assert "Seller: was Yellow, now Green" in response.json()["body"]
    stored = db.get(Notification, uuid.UUID(response.json()["id"]))
    stored.body = stored.body.replace("Seller: was", "History: was Yellow, now Green\nSeller: was")
    db.commit()
    retry = create(*arguments, event_id=event_id, params=params)
    assert retry.status_code == 200
    assert "History:" not in retry.json()["body"]


@pytest.mark.parametrize(
    ("locale", "heading", "names"),
    [
        (
            "en",
            "Documents that could improve your listing",
            ["Garage invoice", "Odometer photo", "Insurance claims report"],
        ),
        (
            "he",
            "מסמכים שכדאי להוסיף למודעה",
            ["חשבונית מוסך", "צילום מד הקילומטראז׳", "דוח תביעות ביטוח"],
        ),
    ],
)
def test_035_ac14_listing_live_combines_nudges_without_repeating_documents(
    client: TestClient,
    sold: Callable[..., dict],
    db: Session,
    locale: str,
    heading: str,
    names: list[str],
) -> None:
    world = sold(seller_locale=locale)
    listing_id = world["listing"]["id"]
    args = (client, world["seller"]["id"], "listing_live", listing_id)
    assert heading not in create(*args).json()["body"]
    db.execute(
        update(Listing).where(Listing.id == listing_id).values(mileage_label="seller_reported")
    )
    db.execute(
        update(Badge)
        .where(Badge.listing_id == listing_id)
        .values(nudges=["garage_invoice", "claims_report"])
    )
    db.commit()
    body = create(*args).json()["body"]
    assert heading in body
    for name in names:
        assert body.count(name) == 1


def test_035_ac15_outbid_has_the_minimum_next_bid_and_end_time(
    client: TestClient, sold: Callable[..., dict]
) -> None:
    world = sold(buyer_locale="en")
    listing = world["listing"]
    response = create(
        client, world["buyer"]["id"], "outbid", listing["id"], params={"amount": 40000}
    )
    assert response.status_code == 201, response.text
    body = response.json()["body"]
    assert "Minimum next bid: ₪40,500." in body
    assert format_date_time("en", datetime.fromisoformat(listing["ends_at"])) in body


def test_ac14_language_follows_the_recipient_and_is_stored(client, sold):
    """AC-14: `he` gets Hebrew and `en` English; once created, the record keeps its text even
    after the user changes language."""
    world = sold(seller_locale="he", buyer_locale="en")
    listing_id = world["listing"]["id"]
    event_id = str(uuid.uuid4())
    hebrew = create(client, world["seller"]["id"], "listing_live", listing_id, event_id=event_id)
    english = create(client, world["buyer"]["id"], "outbid", listing_id, params={"amount": 70000})
    assert re.search("[א-ת]", hebrew.json()["subject"])
    assert english.json()["subject"].startswith("You were outbid")
    assert client.patch("/api/v1/users/me", json={"locale": "en"}).status_code == 200
    again = create(client, world["seller"]["id"], "listing_live", listing_id, event_id=event_id)
    assert again.status_code == 200
    assert again.json()["subject"] == hebrew.json()["subject"]


# ---------- contact details (AC-3, NA-4) ----------


def test_ac3_internal_user_route_returns_the_email(client):
    """AC-3 / NA-4: the internal route returns email and display name; unknown is 404."""
    user = sign_up(client, email="dana@example.com", display_name="Dana")
    resp = client.get(f"/internal/v1/users/{user['id']}")
    assert resp.status_code == 200
    assert resp.json() == {"id": user["id"], "email": "dana@example.com", "display_name": "Dana"}
    missing = client.get(f"/internal/v1/users/{uuid.uuid4()}")
    assert missing.status_code == 404
    assert missing.json()["code"] == "user_not_found"


def _schemas_with_email(spec: dict, ref: str, seen: set[str]) -> bool:
    name = ref.rsplit("/", 1)[-1]
    if name in seen:
        return False
    seen.add(name)
    schema = spec["components"]["schemas"][name]
    if "email" in schema.get("properties", {}):
        return True
    nested = re.findall(r'"\$ref": "([^"]+)"', str(schema).replace("'", '"'))
    return any(_schemas_with_email(spec, child, seen) for child in nested)


@pytest.mark.nodb
def test_ac3_no_public_route_returns_an_email_except_users_me():
    """AC-3: of the public routes, only GET /users/me has an email in its response."""
    spec = openapi.generate()
    with_email = set()
    for path, operations in spec["paths"].items():
        if not path.startswith("/api/v1"):
            continue
        for method, operation in operations.items():
            content = operation.get("responses", {}).get("200", {}).get("content", {})
            refs = re.findall(r"#/components/schemas/\w+", str(content))
            if any(_schemas_with_email(spec, r, set()) for r in refs):
                with_email.add(f"{method.upper()} {path}")
    assert with_email == {"GET /api/v1/users/me"}


# ---------- the user's own list (AC-13, N-7.a) ----------


def test_040_ac1_every_list_item_matches_its_email_link(
    client: TestClient, sold: Callable[..., dict], db: Session
) -> None:
    """Spec 040 NL-1, NL-2: every API destination matches its email and carries both titles."""
    world = sold(seller_locale="he", buyer_locale="en")
    texts = render_every_kind(client, db, world)
    listing_id = world["listing"]["id"]
    listing_path = f"listings/{listing_id}"
    expected_paths = {
        "check_failed": f"sell/{listing_id}",
        "question_for_seller": f"{listing_path}#questions-heading",
    }

    kinds_seen = set()
    for locale, recipient in (("he", client), ("en", world["buyer_client"])):
        response = recipient.get("/api/v1/users/me/notifications")
        assert response.status_code == 200
        for item in response.json()["items"]:
            kind = item["kind"]
            kinds_seen.add(kind)
            assert item["path"] == expected_paths.get(kind, listing_path)
            assert item["listing_title"] == world["listing"]["title"]
            assert texts[kind]["body"].split()[-1] == f"{SITE}/{locale}/{item['path']}"

    assert kinds_seen == set(KINDS)


def test_040_ac6a_mark_one_notification_read(
    client: TestClient,
    sold: Callable[..., dict],
    make_client: Callable[[], TestClient],
    db: Session,
) -> None:
    """NL-2.a: mark one owned notification, preserving the timestamp and privacy on retries."""
    world = sold()
    listing_id = world["listing"]["id"]
    seller_id, buyer_id = world["seller"]["id"], world["buyer"]["id"]
    own = create(client, seller_id, "listing_live", listing_id).json()["id"]
    another_own = create(client, seller_id, "listing_live", listing_id).json()["id"]
    other = create(client, buyer_id, "listing_live", listing_id).json()["id"]
    route = "/api/v1/users/me/notifications"

    assert make_client().post(f"{route}/{own}/read").status_code == 401
    for missing in (other, uuid.uuid4()):
        response = client.post(f"{route}/{missing}/read")
        assert (response.status_code, response.json()["code"]) == (404, "notification_not_found")

    marked = client.post(f"{route}/{own}/read")
    assert (marked.status_code, marked.json()) == (200, {"unread_count": 1})
    record = db.get(Notification, uuid.UUID(own))
    first_read = record.read_at
    assert first_read is not None
    assert client.post(f"{route}/{own}/read").json() == {"unread_count": 1}
    db.refresh(record)
    assert record.read_at == first_read
    for still_unread in (another_own, other):
        assert db.get(Notification, uuid.UUID(still_unread)).read_at is None


def test_ac13_list_shows_only_my_records_newest_first_with_unread_count(client, sold, make_client):
    """AC-13 / N-7.a: a user sees only their own records, newest first, with a correct
    unread count; marking read sets it to zero."""
    world = sold()
    listing_id = world["listing"]["id"]
    seller_id, buyer_id = world["seller"]["id"], world["buyer"]["id"]
    first = create(client, seller_id, "listing_live", listing_id).json()
    second = create(
        client, seller_id, "auction_unsold", listing_id, params={"outcome": "no_bids"}
    ).json()
    create(client, buyer_id, "outbid", listing_id, params={"amount": 70000})

    resp = client.get("/api/v1/users/me/notifications")  # the seller's session
    assert resp.status_code == 200
    page = resp.json()
    assert [item["id"] for item in page["items"]] == [second["id"], first["id"]]
    assert page["unread_count"] == 2 and page["total"] == 2
    assert all(item["read"] is False for item in page["items"])

    marked = client.post("/api/v1/users/me/notifications/read")
    assert marked.status_code == 200
    assert marked.json() == {"unread_count": 0}
    assert client.get("/api/v1/users/me/notifications").json()["unread_count"] == 0

    anonymous = make_client()
    assert anonymous.get("/api/v1/users/me/notifications").status_code == 401


@pytest.mark.nodb
@pytest.mark.parametrize("locale", ["he", "en"])
def test_i9e_a_long_subject_is_cut_to_one_line_under_100_characters(locale):
    """I-9.e: a 120-character title with a line break still gives an SNS-valid subject, cut
    with an ellipsis, and the body starts with that same subject."""
    title = "Family car\n" + "x" * 109
    text = render("check_failed", locale, {"title": title, "reason": "r", "link": "l"})
    assert len(text.subject) == 99
    assert text.subject.endswith("…")
    assert "\n" not in text.subject
    assert text.body.startswith(text.subject + "\n\n")


@pytest.mark.nodb
def test_i9e_a_short_subject_is_kept_whole():
    """I-9.e: a subject that fits is not cut."""
    text = render("check_failed", "en", {"title": "Mazda 3", "reason": "r", "link": "l"})
    assert text.subject == 'Your listing "Mazda 3" did not pass its checks'


# ---------- spec 043: no private detail reaches a buyer or bidder ----------

PLANTED = ("052-123-4567", "owner.planted@example.com", "123456782", "4455667788")
PLANTED_TEXT = "Phone 052-123-4567, owner.planted@example.com, ID 123456782, policy no. 4455667788"


def test_043_ac15_buyer_and_bidder_notifications_hold_no_private_detail(client, sold, db):
    """043 AC-15 / GD-4e: with private details in the buyer's question and its AI answer,
    no buyer or bidder notification carries any of them."""
    world = sold()
    listing_id, buyer_id = world["listing"]["id"], world["buyer"]["id"]
    question = db.get(Question, uuid.UUID(add_question(db, listing_id, buyer_id, PLANTED_TEXT)))
    question.status = "answered"
    question.sentences = [
        {"text": PLANTED_TEXT, "citations": [{"kind": "fact", "quote": PLANTED_TEXT}]}
    ]
    db.commit()
    texts = {
        "outbid": create(client, buyer_id, "outbid", listing_id, params={"amount": 70000}),
        "listing_changed": create(
            client, buyer_id, "listing_changed", listing_id, params=LISTING_CHANGES
        ),
        "question_answered": create(client, buyer_id, "question_answered", listing_id),
    }
    close_now(client, db.get_bind(), listing_id)
    texts["auction_won"] = create(client, buyer_id, "auction_won", listing_id)
    for kind, resp in texts.items():
        assert resp.status_code == 201, (kind, resp.text)
        body = json.dumps(resp.json(), ensure_ascii=False)
        assert not [value for value in PLANTED if value in body], kind
