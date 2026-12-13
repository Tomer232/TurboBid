"""Per-model statistics chunks: G-13 (AC-13, AC-14), with spec 060's published comparison."""

from __future__ import annotations

import uuid

import pytest
from agent.answer_sources import MODEL_STATS_TEXT_LIMIT, chunk_source
from agent.models import Chunk, ChunkKind
from agent.registry_client import ModelStatsRow
from agent_testkit import STATS_DATE, STATS_REVISION, search, seed_document_chunks, stats_row
from sqlalchemy import select
from sqlalchemy.orm import Session

KEY = {"make_code": "413", "model_code": "1092", "year": 2019}
OTHER_KEY = {"make_code": "481", "model_code": "0077", "year": 2021}
# A second successful publication of the same load date (spec 060 Decided in review).
CORRECTED = "7e57a000-0000-4000-8000-000000000002"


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
    key; the chunk keeps the publication revision."""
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
    assert chunk.stats_revision == uuid.UUID(STATS_REVISION)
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
    listing_service.add(
        stats_row(**KEY, recall_campaigns=4, data_date="2026-12-13", revision=CORRECTED)
    )
    listing_service.remove(**OTHER_KEY)

    resp = client.post("/internal/v1/chunks/model-stats/refresh")

    assert resp.status_code == 200
    assert resp.json() == {"refreshed": 1, "removed": 1}
    (chunk,) = stats_chunks(engine)
    assert chunk.model_code == "1092" and "4 distinct open campaigns" in chunk.text
    assert chunk.stats_revision == uuid.UUID(CORRECTED)


def test_060_same_text_on_a_new_load_date_is_re_embedded(client, engine, listing_service):
    """060 RI-5: the load date is in the text, so a new publication with the same figures still
    replaces the chunk and its revision."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    listing_service.add(stats_row(**KEY, data_date="2026-12-13", revision=CORRECTED))

    assert put_stats(client, KEY).json() == {"stored": True, "embedded": True}
    (chunk,) = stats_chunks(engine)
    assert chunk.stats_revision == uuid.UUID(CORRECTED) and "2026-12-13" in chunk.text


def test_060_unchanged_same_day_retry_moves_the_revision_without_embedding(
    client, engine, bedrock, listing_service
):
    """060 Decided in review: a same-day retry with the same figures is a new publication;
    the chunk takes its revision with no new embedding call."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    calls = len(bedrock.calls)
    listing_service.add(stats_row(**KEY, revision=CORRECTED))

    assert put_stats(client, KEY).json() == {"stored": True, "embedded": False}
    assert len(bedrock.calls) == calls
    (chunk,) = stats_chunks(engine)
    assert chunk.stats_revision == uuid.UUID(CORRECTED)


def stats_kinds(client, listing_id: uuid.UUID, revision: str | None) -> list[str]:
    """The statistics chunk texts a question for this listing may use under `revision`."""
    body = {"query": "model statistics", "listing_id": listing_id, "model": KEY, "top_k": 20}
    if revision is not None:
        body["model_stats_revision"] = revision
    return [r["text"] for r in search(client, **body) if r["kind"] == "model_stats"]


def test_060_same_day_correction_withdrawing_mileage_before_and_after_refresh(
    client, listing_service
):
    """060 Decided in review: a corrected same-day publication withdraws the median. Before
    the refresh no question may use the old chunk, whose median is no longer served; after it
    the chunk says the median is withheld."""
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Brakes replaced."])
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    assert "87250" in stats_kinds(client, listing_id, STATS_REVISION)[0]

    corrected = stats_row(
        **KEY,
        revision=CORRECTED,
        mileage_withheld_reason="insufficient_comparable_readings",
        median_last_test_km=None,
        median_test_age_months=None,
    )
    listing_service.add(corrected)
    assert stats_kinds(client, listing_id, CORRECTED) == []

    client.post("/internal/v1/chunks/model-stats/refresh")
    (text,) = stats_kinds(client, listing_id, CORRECTED)
    assert "87250" not in text and "too few comparable readings" in text
    assert stats_kinds(client, listing_id, STATS_REVISION) == []


def refresh(client, *live_keys: dict):
    resp = client.post("/internal/v1/chunks/model-stats/refresh", json={"live_keys": live_keys})
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_060_live_key_absent_at_first_then_restored_without_listing_live(
    client, engine, listing_service
):
    """060 RI-5: a live listing's model with no figures yet gets no chunk and counts as
    neither; once it qualifies, the nightly refresh stores it with no new listing.live."""
    assert refresh(client, KEY) == {"refreshed": 0, "removed": 0}
    assert stats_chunks(engine) == []

    listing_service.add(stats_row(**KEY))
    assert refresh(client, KEY) == {"refreshed": 1, "removed": 0}
    (chunk,) = stats_chunks(engine)
    assert chunk.stats_revision == uuid.UUID(STATS_REVISION)


def test_060_expired_chunk_is_removed_then_restored_when_it_qualifies_again(
    client, engine, listing_service
):
    """060 RI-5: figures that expire or stop qualifying remove the chunk; the next refresh
    with the still-live key restores it once listing-service serves figures again."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    listing_service.remove(**KEY)

    assert refresh(client, KEY) == {"refreshed": 0, "removed": 1}
    assert stats_chunks(engine) == []

    listing_service.add(stats_row(**KEY, data_date="2026-12-14", revision=CORRECTED))
    assert refresh(client, KEY) == {"refreshed": 1, "removed": 0}
    (chunk,) = stats_chunks(engine)
    assert chunk.stats_revision == uuid.UUID(CORRECTED)


def test_060_duplicate_live_keys_and_stored_keys_are_refreshed_once(
    client, engine, listing_service
):
    """060 RI-5: a key sent twice and also stored is read from listing-service once."""
    listing_service.add(stats_row(**KEY))
    put_stats(client, KEY)
    listing_service.requests.clear()

    assert refresh(client, KEY, KEY) == {"refreshed": 1, "removed": 0}
    assert len(listing_service.requests) == 1
    assert len(stats_chunks(engine)) == 1


def render(**overrides) -> tuple[str, str]:
    from agent.model_stats import render_model_stats

    english, hebrew = render_model_stats(ModelStatsRow.from_json(stats_row(**overrides))).split(
        "\n"
    )
    return english, hebrew


def model_source_text(**overrides) -> str:
    """The source the assistant is given for a statistics chunk rendered from this row."""
    from agent.model_stats import render_model_stats

    text = render_model_stats(ModelStatsRow.from_json(stats_row(**overrides)))
    return chunk_source(uuid.uuid4(), ChunkKind.model_stats, text, text, None, None).text


@pytest.mark.nodb
def test_060_prepared_source_keeps_every_figure_in_both_languages():
    """060 Decided in review: the source of a populated row is not cut, so the Hebrew half
    keeps the periods, leasing, open records, colour and change with their denominators."""
    english, hebrew = model_source_text().split("\n")
    assert "change since 2026-12-11: -3 cars." in english
    for figure in (
        "חציון תקופות בעלות רשומות 2.5",
        "1702 מתוך 4600",
        "812 מתוך 4821",
        "2300 מתוך 4790",
        "שינוי מאז 2026-12-11: -3 רכבים.",
    ):
        assert figure in hebrew, figure


@pytest.mark.nodb
def test_060_largest_row_stays_within_the_source_limit():
    """060 RI-5: the template's longest realistic text fits the model statistics limit."""
    text = model_source_text(
        commercial_name="X" * 40,
        make_code="9" * 20,
        model_code="9" * 20,
        car_count=999999,
        variant_car_count=999999,
        car_count_change=-999999,
        km_reading_count=999999,
        no_test_count=999999,
        median_last_test_km=9999999,
        median_test_age_months=999.5,
        timeline_count=999999,
        median_owner_count=99.5,
        mileage_row_count=999999,
        leasing_or_rental_count=999999,
        leasing_or_rental_share=0.333,
        open_recall_vehicles=999999,
        recall_campaigns=99999,
        colour_code="yellow",
        colour_count=999999,
        colour_recognized=999999,
    )
    assert len(text) <= MODEL_STATS_TEXT_LIMIT
    assert text.endswith("רכבים.")


def test_060_text_over_the_limit_is_withheld_not_cut(client, engine, listing_service):
    """060 RI-5: a text that would not fit the source limit is never stored cut."""
    listing_service.add(stats_row(**KEY, commercial_name="X" * 2000))

    assert put_stats(client, KEY).json() == {"stored": False, "embedded": False}
    assert stats_chunks(engine) == []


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
