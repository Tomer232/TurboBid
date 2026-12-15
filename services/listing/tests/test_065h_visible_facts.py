"""065H: the public facts of the cars a buyer has on screen, read in one bounded request."""

from __future__ import annotations

import uuid

import pytest
from listing import visible_facts
from listing.colour_checks import ColourEvidence, assess_colour
from listing_testkit import create_listing, make_live, sign_up
from tb_common.colour_review import ColourReviewOut, PairJudgements

PATH = "/api/v1/listings/visible-facts"
UNSURE = PairJudgements(
    photos_licence="uncertain", photos_registry="uncertain", licence_registry="uncertain"
)


def reviewed(paint: str | None, registry: str, outcome: str = "usable"):
    evidence = ColourEvidence((uuid.uuid4(),), None, None, registry)
    review = ColourReviewOut(outcome=outcome, paint=paint, photo_indices=[1], pairs=UNSURE)
    return assess_colour(evidence, review if outcome == "usable" else None, outcome)


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("check", "colour"),
    [
        (reviewed("blue", "לבן"), "blue"),
        (reviewed("white", "לבן"), None),
        (reviewed(None, "לבן", "unreadable"), None),
    ],
)
def test_only_a_photo_colour_in_conflict_with_the_registry_is_shared(check, colour) -> None:
    assert visible_facts.photo_colour_in_conflict(check) == colour


def test_live_cars_only_with_public_facts(client, make_client, add_vehicle) -> None:
    for plate in ("1111111", "2222222"):
        add_vehicle(plate)
    sign_up(client)
    live = make_live(client, "1111111")
    draft = create_listing(client, "2222222")
    unknown = str(uuid.uuid4())

    response = make_client().post(PATH, json={"listing_ids": [live["id"], draft["id"], unknown]})

    assert response.status_code == 200, response.text
    assert response.json() == {
        "listings": [
            {
                "id": live["id"],
                "names": ["Toyota", "טויוטה יפן", "COROLLA", "ZRE211L"],
                "year": 2019,
                "colour_he": "לבן",
                "price": live["starting_price"],
                "conflicting_photo_colour": None,
            }
        ]
    }


def test_photo_colour_from_the_cached_review(client, make_client, add_vehicle, monkeypatch) -> None:
    add_vehicle("1111111")
    sign_up(client)
    live = make_live(client, "1111111")
    monkeypatch.setattr(visible_facts, "current_check", lambda *_args: reviewed("blue", "לבן"))

    response = make_client().post(PATH, json={"listing_ids": [live["id"]]})

    assert response.json()["listings"][0]["conflicting_photo_colour"] == "blue"


@pytest.mark.parametrize(
    "listing_ids",
    [
        [],
        [str(uuid.uuid4()) for _ in range(33)],
        ["00000000-0000-4000-8000-000000000001"] * 2,
        ["not-a-listing"],
    ],
)
def test_bounded_distinct_listing_ids(client, listing_ids) -> None:
    response = client.post(PATH, json={"listing_ids": listing_ids})
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
