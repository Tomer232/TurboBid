"""Per-model statistics chunks: G-13 (AC-13, AC-14), with spec 060's dated comparison."""

from __future__ import annotations

from datetime import date

import pytest
from agent.models import Chunk, ChunkKind
from agent.registry_client import ModelStatsRow
from agent_testkit import STATS_DATE, stats_row
from sqlalchemy import select
from sqlalchemy.orm import Session

KEY = {"make_code": "413", "model_code": "1092", "year": 2019}
OTHER_KEY = {"make_code": "481", "model_code": "0077", "year": 2021}


def stats_chunks(engine) -> list[Chunk]:
    with Session(engine) as s:
        return list(
            s.scalars(
                select(Chunk).where(Chunk.kind == ChunkKind.model_stats).order_by(Chunk.make_code)
            )
        )


def put_stats(client, key: dict):
    return client.put("/internal/v1/chunks/model-stats", json=key)


def test_ac13_stores_every_number_in_hebrew_and_english(client, engine, listing_service):
    """AC-13 / G-13.b, 060 RI-5: one chunk whose text carries every figure of the row with its
    denominator, scope and load date, in both languages, read from listing-service by the model
    key; the chunk keeps the load date."""
    listing_service.add(stats_row(**KEY))

    resp = put_stats(client, KEY)

    assert resp.json() == {"stored": True, "embedded": True}
    (chunk,) = stats_chunks(engine)
    assert (chunk.make_code, chunk.model_code, chunk.year, chunk.listing_id) == (
        "413",
        "1092",
        2019,
        None,
    )
    assert chunk.stats_data_date == date.fromisoformat(STATS_DATE)
    english, hebrew = chunk.text.split("\n")
    assert "About the model, not this car" in english and "על הדגם, לא על הרכב הזה" in hebrew
    for line in (english, hebrew):
        for figure in (
            "COROLLA",
            "413",
            "2019",
            STATS_DATE,
            "4821",
            "3100",
            "4100",
            "87250",
            "61.5",
            "4700",
            "2.5",
            "1702",
            "4600",
            "37%",
            "812",
            "2300",
            "4790",
            "2026-12-11",
            "-3",
        ):
            assert figure in line, (figure, line)
    assert "of 4821 cars have a valid reading" in english
    assert "not the number of owners" in english and "white: 2300 of 4790" in english
    assert chunk.embedded_text == chunk.text
    (request,) = listing_service.requests
    assert dict(request.url.params) == {"make_code": "413", "model_code": "1092", "year": "2019"}
    assert "x-request-id" in request.headers


def test_ac13_same_row_not_embedded_again_changed_row_replaced(
    client, engine, bedrock, listing_service
):
    """AC-13 / NF-6: the same row again makes no embedding call; a changed row replaces the
    chunk."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    calls = len(bedrock.calls)

    assert put_stats(client, KEY).json() == {"stored": True, "embedded": False}
    assert len(bedrock.calls) == calls

    listing_service.add(stats_row(**KEY, car_count=5012))
    assert put_stats(client, KEY).json() == {"stored": True, "embedded": True}
    (chunk,) = stats_chunks(engine)
    assert "5012" in chunk.text and "4821" not in chunk.text


def test_ac13_no_stats_removes_the_chunk(client, engine, listing_service):
    """AC-13 / G-13.c: 404 no_stats removes the chunk and reports stored false; with no chunk
    it is not an error either."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    listing_service.remove(**KEY)

    assert put_stats(client, KEY).json() == {"stored": False, "embedded": False}
    assert stats_chunks(engine) == []
    assert put_stats(client, KEY).json() == {"stored": False, "embedded": False}


def test_ac13_listing_service_unreachable_leaves_the_chunk(client, engine, listing_service):
    """AC-13: listing-service unreachable is 503 registry_unavailable; the chunk stays."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    (before,) = stats_chunks(engine)
    listing_service.add(stats_row(**KEY, car_count=1))
    listing_service.down = True

    resp = put_stats(client, KEY)

    assert resp.status_code == 503
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "registry_unavailable"
    (after,) = stats_chunks(engine)
    assert (after.id, after.text) == (before.id, before.text)


def test_ac14_refresh_counts_refreshed_and_removed(client, engine, listing_service):
    """AC-14 / G-13.d: two stored keys, one now changed and one now no_stats."""
    listing_service.add(stats_row(**KEY))
    listing_service.add(stats_row(**OTHER_KEY))
    put_stats(client, KEY)
    put_stats(client, OTHER_KEY)
    listing_service.add(stats_row(**KEY, recall_campaigns=4, data_date="2026-12-13"))
    listing_service.remove(**OTHER_KEY)

    resp = client.post("/internal/v1/chunks/model-stats/refresh")

    assert resp.status_code == 200
    assert resp.json() == {"refreshed": 1, "removed": 1}
    (chunk,) = stats_chunks(engine)
    assert chunk.model_code == "1092" and "4 distinct open campaigns" in chunk.text
    assert chunk.stats_data_date == date(2026, 12, 13)


def test_060_same_text_on_a_new_load_date_is_re_embedded(client, engine, listing_service):
    """060 RI-5: the load date is in the text, so a new publication with the same figures still
    replaces the chunk and its date."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    listing_service.add(stats_row(**KEY, data_date="2026-12-13"))

    assert put_stats(client, KEY).json() == {"stored": True, "embedded": True}
    (chunk,) = stats_chunks(engine)
    assert chunk.stats_data_date == date(2026, 12, 13) and "2026-12-13" in chunk.text


def render(**overrides) -> tuple[str, str]:
    from agent.model_stats import render_model_stats

    english, hebrew = render_model_stats(ModelStatsRow.from_json(stats_row(**overrides))).split(
        "\n"
    )
    return english, hebrew


@pytest.mark.nodb
def test_060_young_cohort_says_why_with_coverage_and_never_estimates():
    """060 AC2: 8 of 239 readings: the median is said to be withheld, with its coverage; no
    km figure, no colour, no small version count and no change line."""
    english, hebrew = render(
        car_count=239,
        variant_car_count=None,
        km_reading_count=8,
        mileage_withheld_reason="too_few_readings",
        median_last_test_km=None,
        median_test_age_months=None,
        colour_code=None,
        colour_count=None,
        previous_data_date=None,
        car_count_change=None,
    )
    assert "8 of 239 cars have a valid reading" in english
    assert "median withheld: too few valid readings" in english
    assert "מעט מדי קריאות תקפות" in hebrew and "ל-8 מתוך 239" in hebrew
    for line in (english, hebrew):
        assert " km" not in line and 'ק"מ' not in line
        assert "model code" not in line and "קוד דגם" not in line
        assert "2026-12-11" not in line


@pytest.mark.nodb
def test_060_skewed_readings_give_the_neutral_reason():
    """060 RI-2: readings skewed by fleet use withhold the median with the neutral reason."""
    english, hebrew = render(
        mileage_withheld_reason="insufficient_comparable_readings",
        median_last_test_km=None,
        median_test_age_months=None,
    )
    assert "median withheld: too few comparable readings" in english
    assert "אין מספיק קריאות ברות השוואה" in hebrew


@pytest.mark.nodb
def test_060_withheld_periods_and_leasing_keep_their_denominators():
    """060 RI-2: a withheld periods median or leasing marker still names the cars it rests on."""
    english, hebrew = render(
        median_owner_count=None, leasing_or_rental_count=None, leasing_or_rental_share=None
    )
    assert "4700 cars have an ownership timeline; median recorded ownership periods withheld" in (
        english
    )
    assert "originally leasing or rental: withheld (4600 cars with a mileage row)" in english
    assert "לא מוצג" in hebrew
