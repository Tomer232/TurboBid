"""Listing text route: spec 021a, AC-1 to AC-7 (LT-1 to LT-7).

Bedrock and Langfuse are fakes (NF-34); nothing is stored, so no table is read. The cars are
made up: no real plate or VIN appears here.
"""

from __future__ import annotations

import json
import re
from dataclasses import replace
from datetime import date
from typing import Any

import pytest
from agent.app import create_app
from agent.listing_text import SYSTEM_PROMPT, AgeBand, age_band
from agent.schemas import ListingTextCar
from agent.tracing import Tracer
from agent_testkit import (
    DOCUMENT_MODEL_ID,
    NOT_JSON,
    REFUSAL,
    BrokenLangfuse,
    FakeLangfuse,
    throttling_error,
)
from botocore.exceptions import ClientError

URL = "/internal/v1/listing-texts"
TODAY = "2026-12-07"
MILEAGE = 118000


def car(**overrides: Any) -> dict[str, Any]:
    """A made-up 2018 compact SUV, as the lookup's card gives it minus plate, VIN, owners."""
    card: dict[str, Any] = {
        "make_code": "999",
        "make_en": "Kia",
        "make_he": "קיה ד. קוריאה",
        "model_code": "9999",
        "commercial_name": "NIRO",
        "trim": "EX",
        "year": 2018,
        "first_registration": "2018-04",
        "test_valid_until": "2027-04-30",
        "colour_he": "לבן",
        "fuel": "hybrid_petrol",
        "fuel_he": "בנזין היברידי",
        "owner_type": "private",
        "owner_count": 1,
        "last_test_km": 111895,
        "never_tested": False,
        "specs": {
            "horsepower": 141,
            "engine_cc": 1580,
            "gearbox": "automatic",
            "body_type_he": "רב תכליתי",
            "airbags": 7,
            "safety_systems": ["lane_departure", "adaptive_cruise"],
            "weight_kg": 1500,
            "drive_technology_he": "הנעה קדמית",
        },
        "data_date": "2026-12-01",
    }
    card.update(overrides)
    return card


def request_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"car": car(), "mileage": MILEAGE, "today": TODAY}
    body.update(overrides)
    return body


TITLE_HE = "קיה NIRO EX 2018, יד ראשונה פרטית"
TITLE_EN = "Kia NIRO EX 2018, one private owner"
DESCRIPTION_HE = (
    'קרוסאובר היברידי בשיא שלו, עם 118,000 ק"מ ויד ראשונה פרטית. '
    "תיבה אוטומטית, 141 כוחות סוס ושבע כריות אוויר. טסט בתוקף עד אפריל 2027."
)
DESCRIPTION_EN = (
    "A hybrid crossover in its prime, with 118,000 km and one private owner. "
    "Automatic gearbox, 141 hp and seven airbags. Test valid until April 2027."
)


def model_reply(**overrides: str) -> dict[str, Any]:
    texts = {
        "title_he": TITLE_HE,
        "title_en": TITLE_EN,
        "description_he": DESCRIPTION_HE,
        "description_en": DESCRIPTION_EN,
    }
    texts.update(overrides)
    return {
        "title": {"he": texts["title_he"], "en": texts["title_en"]},
        "description": {"he": texts["description_he"], "en": texts["description_en"]},
    }


def facts_sent(call: dict[str, Any]) -> dict[str, Any]:
    """The facts JSON from the user message of one model call."""
    (message,) = call["messages"]
    assert message["role"] == "user"
    text = message["content"][0]["text"]
    match = re.fullmatch(r"<facts>\n(.*)\n</facts>", text, re.DOTALL)
    assert match, text
    return json.loads(match.group(1))


def write(client, body: dict[str, Any] | None = None) -> dict[str, Any]:
    resp = client.post(URL, json=body or request_body())
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------- AC-1, LT-1 ----------


def test_ac1_a_valid_answer_returns_the_four_texts(client, bedrock):
    """AC-1: a valid model answer is 200 with the title and description in both languages."""
    bedrock.replies = [model_reply()]

    result = write(client)

    assert result == model_reply()
    assert all(result[part][language] for part in result for language in ("he", "en"))


def test_lt1_one_structured_output_call(client, bedrock):
    """LT-1: one InvokeModel Messages call with the reply schema, capped at 1,000 tokens,
    with no forced tool and no sampling parameters."""
    bedrock.replies = [model_reply()]

    write(client)

    (call,) = bedrock.message_calls
    (schema,) = bedrock.reply_schemas()
    assert schema["required"] == ["title", "description"]
    assert schema["additionalProperties"] is False
    for part in ("title", "description"):
        assert schema["properties"][part]["required"] == ["he", "en"]
    assert call["max_tokens"] == 1000
    assert "tool_choice" not in call and "tools" not in call
    assert "temperature" not in call and "top_p" not in call and "thinking" not in call


def test_lt1_listing_text_model_falls_back_to_the_document_model(settings):
    """LT-1: LISTING_TEXT_MODEL_ID, else DOCUMENT_MODEL_ID (not the answer model)."""
    apps = [
        create_app(replace(settings, **overrides), configure_logs=False)
        for overrides in (
            {"answer_model_id": "test.answer-model"},
            {"listing_text_model_id": "test.listing-text-model"},
        )
    ]
    try:
        model_ids = [app.state.listing_text_model_id for app in apps]
    finally:
        for app in apps:
            app.state.engine.dispose()

    assert model_ids == [DOCUMENT_MODEL_ID, "test.listing-text-model"]


def test_lt1_call_goes_to_the_listing_text_model(client, bedrock, app):
    original = app.state.listing_text_model_id
    app.state.listing_text_model_id = "test.listing-text-model"
    bedrock.replies = [model_reply()]
    try:
        write(client)
    finally:
        app.state.listing_text_model_id = original

    assert bedrock.message_calls[0]["modelId"] == "test.listing-text-model"


# ---------- AC-2, LT-2, LT-3 ----------


def test_ac2_system_prompt_is_the_house_rules_file(client, bedrock):
    """AC-2 / LT-2: the system prompt is listing_text.md, and it holds no car facts."""
    bedrock.replies = [model_reply()]

    write(client)

    (call,) = bedrock.message_calls
    assert call["system"] == SYSTEM_PROMPT
    assert "NIRO EX" not in call["system"] and str(MILEAGE) not in call["system"]


def test_ac2_user_message_holds_the_facts_and_the_age_band(client, bedrock):
    """AC-2 / LT-3: the facts are the car, the mileage and the age; no plate or VIN key."""
    bedrock.replies = [model_reply()]

    write(client)

    facts = facts_sent(bedrock.message_calls[0])
    assert facts["mileage_km"] == MILEAGE
    assert facts["age_band"] == "mid"
    assert facts["age_years"] == 8
    assert facts["today"] == TODAY
    assert facts["car"]["commercial_name"] == "NIRO"
    assert facts["car"]["specs"]["engine_cc"] == 1580
    serialized = json.dumps(facts)
    assert '"plate"' not in serialized and '"vin"' not in serialized
    assert '"owners"' not in serialized


def test_lt3_card_fields_the_text_does_not_use_are_left_out(client, bedrock):
    """LT-3: extra card fields are accepted but never reach the model (no registry mileage,
    no recalls, no list price)."""
    bedrock.replies = [model_reply()]
    extra = {
        "recalls": [{"recall_id": 1}],
        "list_price": {"price_nis": 150000, "importer": "Test Importer"},
    }

    write(client, request_body(car=car(**extra)))

    car_facts = facts_sent(bedrock.message_calls[0])["car"]
    assert {"recalls", "list_price", "last_test_km", "data_date", "make_code"}.isdisjoint(car_facts)
    assert "weight_kg" not in car_facts["specs"]


def test_lt3_zero_owners_reaches_the_model_as_no_owner_count(client, bedrock):
    """LT-3: the lookup's `owner_count` 0 means no ownership rows (unknown), so the facts
    hold no `owner_count` and the text cannot claim "no previous owners"."""
    bedrock.replies = [model_reply()]

    write(client, request_body(car=car(owner_count=0)))

    assert "owner_count" not in facts_sent(bedrock.message_calls[0])["car"]


@pytest.mark.parametrize(
    "key, value",
    [
        ("plate", "0000000"),
        ("vin", "TESTVIN0000000000"),
        ("owners", [{"owner_type": "private", "start_month": "2018-04"}]),
    ],
)
def test_lt3_a_car_with_identifying_keys_is_refused(client, bedrock, key, value):
    """LT-3: the request carries no plate, VIN or owners; one that does is 422 with no call."""
    resp = client.post(URL, json=request_body(car=car(**{key: value})))

    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    assert bedrock.message_calls == []


@pytest.mark.parametrize(
    "body",
    [
        {"car": car(), "today": TODAY},
        request_body(mileage=-1),
        request_body(mileage="118000"),
        request_body(today="07/12/2026"),
        request_body(car=car(year=None)),
        request_body(car=car(first_registration="2018-13")),
        request_body(seller_id="u1"),
    ],
    ids=[
        "no_mileage",
        "negative_mileage",
        "mileage_string",
        "bad_date",
        "no_year",
        "bad_month",
        "extra_field",
    ],
)
def test_lt1_request_validation(client, bedrock, body):
    resp = client.post(URL, json=body)

    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    assert bedrock.message_calls == []


# ---------- AC-3, LT-4 ----------


@pytest.mark.parametrize(
    "overrides, expected",
    [
        ({"never_tested": True, "first_registration": "2012-01", "year": 2012}, AgeBand.new),
        ({"first_registration": "2024-12", "year": 2024}, AgeBand.new),
        ({"first_registration": "2024-01", "year": 2024}, AgeBand.new),
        ({"first_registration": "2023-12", "year": 2023}, AgeBand.mid),
        ({"first_registration": "2018-12", "year": 2018}, AgeBand.mid),
        ({"first_registration": "2017-12", "year": 2017}, AgeBand.older),
        ({"first_registration": None, "year": 2021}, AgeBand.mid),
    ],
    ids=[
        "never_tested",
        "2_years",
        "2_years_11_months",
        "3_years",
        "8_years",
        "9_years",
        "no_registration_month_uses_the_year",
    ],
)
def test_ac3_age_band(overrides, expected):
    """AC-3 / LT-4: never tested or under 3 years is new, 3 to 8 is mid, 9 and up older,
    counted from first registration to today."""
    assert age_band(ListingTextCar(**car(**overrides)), date(2026, 12, 7)) == expected


def test_ac3_the_band_reaches_the_model_as_a_fact(client, bedrock):
    title = "Kia NIRO EX 2013, one private owner"
    description = "A hybrid crossover with 118,000 km and one private owner, ready to go."
    bedrock.replies = [
        model_reply(
            title_he=TITLE_HE.replace("2018", "2013"), title_en=title, description_en=description
        )
    ]

    write(client, request_body(car=car(first_registration="2013-02", year=2013)))

    assert facts_sent(bedrock.message_calls[0])["age_band"] == "older"


# ---------- AC-4, LT-5 ----------

A_DESCRIPTION_OF_451 = DESCRIPTION_EN + " " + "x" * (450 - len(DESCRIPTION_EN))


@pytest.mark.parametrize(
    "overrides",
    [
        {"title_en": "Kia NIRO EX 2018, " + "a" * 53},
        {"description_he": A_DESCRIPTION_OF_451},
        {"title_he": "Kia"},
        {"description_en": "A hybrid crossover."},
        {"title_en": "Kia NIRO EX 2018, one private owner!"},
        {"description_en": DESCRIPTION_EN + " \U0001f697"},
        {"description_he": DESCRIPTION_HE + " ⭐"},
        {"description_en": DESCRIPTION_EN + " Priced at ₪95."},
        {"description_en": DESCRIPTION_EN + " Priced at $95."},
        {"description_en": DESCRIPTION_EN + " Call 0501234."},
        {"description_en": DESCRIPTION_EN.replace("118,000", "95,000")},
        {"description_he": DESCRIPTION_HE.replace("118,000", "95000")},
        {"title_en": "Kia NIRO EX 2019, one private owner"},
    ],
    ids=[
        "title_of_71",
        "description_of_451",
        "title_of_3",
        "description_of_19",
        "exclamation_mark",
        "emoji",
        "star_symbol",
        "shekel_sign",
        "dollar_sign",
        "seven_digit_run",
        "mileage_not_in_the_facts",
        "unseparated_number_not_in_the_facts",
        "year_not_in_the_facts",
    ],
)
def test_ac4_an_answer_breaking_a_rule_is_rejected(client, bedrock, overrides):
    """AC-4 / LT-5: each of these answers fails validation, twice is 502."""
    bad = model_reply(**overrides)
    bedrock.replies = [bad, bad]

    resp = client.post(URL, json=request_body())

    assert resp.status_code == 502, resp.text
    assert resp.json()["code"] == "listing_text_invalid"


def test_ac4_the_length_limits_themselves_are_accepted(client, bedrock):
    """LT-5: a 70-character title and a 450-character description pass."""
    title = "Kia NIRO EX 2018, " + "a" * 52
    description = DESCRIPTION_EN + " " + "x" * (449 - len(DESCRIPTION_EN))
    assert (len(title), len(description)) == (70, 450)
    bedrock.replies = [model_reply(title_en=title, description_en=description)]

    write(client)


def test_lt5_numbers_the_facts_hold_are_accepted(client, bedrock):
    """LT-5: the year, the mileage with or without separators, the engine size and a test
    date's year all come from the facts; short numbers are not checked."""
    description = (
        "A 2018 crossover with 118000 km, a 1,580 cc engine and 141 hp, tested until 2027."
    )
    bedrock.replies = [model_reply(description_en=description)]

    write(client)


# ---------- AC-5, LT-6 ----------


def test_ac5_an_invalid_then_valid_answer_is_200_after_two_calls(client, bedrock):
    """AC-5 / LT-6: one retry, which tells the model why the first answer was rejected."""
    bedrock.replies = [model_reply(title_en="Kia NIRO EX 2018, one private owner!"), model_reply()]

    result = write(client)

    assert result == model_reply()
    first, second = (call["messages"][0]["content"] for call in bedrock.message_calls)
    assert second[0] == first[0]
    assert "title.en has an exclamation mark" in second[1]["text"]


@pytest.mark.parametrize(
    "first",
    [NOT_JSON, REFUSAL, {"title": "Kia NIRO", "description": "A car."}, {"title": {"he": "x"}}],
    ids=["not_json", "refusal", "strings_not_objects", "missing_fields"],
)
def test_ac5_an_answer_outside_the_schema_is_retried(client, bedrock, first):
    """LT-6: a reply that is not valid structured output counts as invalid too."""
    bedrock.replies = [first, model_reply()]

    write(client)

    assert len(bedrock.message_calls) == 2


def test_ac5_two_invalid_answers_are_502_after_two_calls(client, bedrock):
    """AC-5 / LT-6: a second failure is 502 listing_text_invalid, with no third call."""
    bedrock.replies = [NOT_JSON, model_reply(title_he="Kia")]

    resp = client.post(URL, json=request_body())

    assert resp.status_code == 502
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "listing_text_invalid"
    assert len(bedrock.message_calls) == 2


# ---------- AC-6 ----------


def test_ac6_bedrock_down_gives_model_unavailable(client, bedrock):
    """AC-6 / LT-6: after the client's retries, 503 model_unavailable with Retry-After."""
    bedrock.messages_fail_always = throttling_error()

    resp = client.post(URL, json=request_body())

    assert resp.status_code == 503
    assert resp.json()["code"] == "model_unavailable"
    assert resp.headers["Retry-After"] == "10"
    assert len(bedrock.message_calls) == 4


def test_ac6_a_refused_bedrock_request_gives_model_unavailable(client, bedrock):
    """AC-6: a Bedrock error that is not retried is also 503 model_unavailable."""
    bedrock.replies = [
        ClientError(
            {
                "Error": {"Code": "ValidationException", "Message": "bad request"},
                "ResponseMetadata": {"HTTPStatusCode": 400},
            },
            "InvokeModel",
        )
    ]

    resp = client.post(URL, json=request_body())

    assert resp.status_code == 503
    assert resp.json()["code"] == "model_unavailable"
    assert len(bedrock.message_calls) == 1


def test_ac6_bedrock_down_on_the_retry_gives_model_unavailable(client, bedrock):
    """LT-6: an error on the second call is still 503, not 502."""
    # The second call is throttled on its first try and on each of the client's 3 retries.
    bedrock.replies = [NOT_JSON] + [throttling_error() for _ in range(4)]

    resp = client.post(URL, json=request_body())

    assert resp.status_code == 503
    assert resp.json()["code"] == "model_unavailable"
    assert len(bedrock.message_calls) == 5


# ---------- AC-7, LT-7 ----------


def test_ac7_one_listing_text_trace_with_the_age_band(client, bedrock, install_bedrock):
    """AC-7 / LT-7: one trace `listing_text` with the request id and the age band; each
    model call is a generation inside it with its tokens."""
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    bedrock.replies = [NOT_JSON, model_reply()]

    resp = client.post(URL, json=request_body(), headers={"X-Request-Id": "req-021a-test"})

    assert resp.status_code == 200
    (trace,) = langfuse.observations
    assert trace.started["name"] == "listing_text"
    assert trace.started["metadata"] == {"request_id": "req-021a-test", "age_band": "mid"}
    assert '"mileage_km": 118000' in trace.started["input"]
    (output_update,) = [u for u in trace.updates if "output" in u]
    assert output_update["output"] == model_reply()
    first, second = trace.children
    assert first.started["as_type"] == "generation"
    assert first.started["model"] == DOCUMENT_MODEL_ID
    assert {"usage_details": {"input": 1200, "output": 300}} in second.updates
    assert first.ended and second.ended and trace.ended


def test_ac7_two_invalid_answers_end_the_trace_with_an_error(client, bedrock, install_bedrock):
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    bedrock.replies = [NOT_JSON, NOT_JSON]

    client.post(URL, json=request_body())

    (trace,) = langfuse.observations
    assert {"level": "ERROR", "status_message": "listing_text_invalid"} in trace.updates
    assert trace.ended


@pytest.mark.parametrize("bedrock", [BrokenLangfuse()], indirect=True, ids=["raising"])
def test_ac7_a_failing_tracer_does_not_change_the_result(client, bedrock):
    """NF-20: a tracer that raises on every call does not change the text."""
    bedrock.replies = [model_reply()]

    assert write(client) == model_reply()
