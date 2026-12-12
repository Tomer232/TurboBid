"""Find me a car, the filters route: spec 015a, AC-3 to AC-5 (FA-1 to FA-5), and its
`intent`: spec 024a AC-1 (SA-1).

Bedrock and Langfuse are fakes (NF-34); nothing is stored, so no table is read.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest
from agent.app import create_app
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

URL = "/internal/v1/find/filters"
F1_FIELDS = {
    "max_price",
    "min_year",
    "body_type",
    "fuel",
    "gearbox",
    "min_seats",
    "max_owners",
    "make",
    "no_red",
    "green",
}
F1_NUMBERS = {"max_price", "min_year", "min_seats", "max_owners"}
SPEC_050_FIELDS = {
    "bounds",
    "makes",
    "exclude_makes",
    "models",
    "exclude_models",
    "trims",
    "exclude_fuel",
    "exclude_body_type",
    "powertrain",
    "category",
    "exclude_category",
    "prefer",
    "unsupported",
    "ambiguity",
}
ARRAY_FIELDS = (SPEC_050_FIELDS - {"category", "exclude_category", "prefer", "ambiguity"}) | {
    "body_type",
    "fuel",
    "green",
}


def optional_count(node: Any) -> int:
    """Bedrock counts optional properties in nested objects and array items too."""
    if isinstance(node, list):
        return sum(optional_count(item) for item in node)
    if not isinstance(node, dict):
        return 0
    count = 0
    if "properties" in node:
        count = len(set(node["properties"]) - set(node.get("required", [])))
    return count + sum(optional_count(value) for value in node.values())


def model_reply(
    query: str = "", language: str = "en", intent: str = "find", **filters: Any
) -> dict[str, Any]:
    return {**filters, "query": query, "language": language, "intent": intent}


def find(client, text: str = "family car, automatic, up to 80 thousand") -> dict[str, Any]:
    resp = client.post(URL, json={"text": text})
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_ac3_one_structured_output_call_with_the_f1_schema(client, bedrock):
    """AC-3 / FA-1, 024 AC-1: one InvokeModel Messages call whose structured output schema
    is F-1 plus `query`, `language` and `intent`, with no `tool_choice` and no sampling
    parameters. Spec 050.2 moves F-1's numbers (spec 038's `max_owners` included) into
    `bounds`, worded as the visitor worded them, and adds the conditions F-1 lacks."""
    bedrock.replies = [model_reply(gearbox="automatic")]

    find(client)

    (call,) = bedrock.message_calls
    (schema,) = bedrock.reply_schemas()
    assert set(schema["properties"]) == (F1_FIELDS - F1_NUMBERS) | SPEC_050_FIELDS | {
        "min_seller_level",
        "query",
        "language",
        "intent",
    }
    assert set(schema["required"]) == set(schema["properties"])
    assert optional_count(schema) == 0
    assert schema["properties"]["min_seller_level"] == {"type": "integer"}
    assert schema["properties"]["intent"]["enum"] == ["find", "sell"]
    bound = schema["properties"]["bounds"]["items"]["properties"]
    assert "owners" in bound["field"]["enum"] and bound["value"] == {"type": "number"}
    assert schema["additionalProperties"] is False
    assert "tool_choice" not in call and "tools" not in call
    assert "temperature" not in call and "top_p" not in call and "thinking" not in call
    assert call["max_tokens"] == 1000


def fixed_reply(language: str = "en") -> dict[str, Any]:
    return model_reply(
        language=language,
        **{name: [] for name in ARRAY_FIELDS},
        make="",
        gearbox="none",
        category="none",
        exclude_category="none",
        min_seller_level=-1,
        no_red=False,
        prefer={
            "make": "",
            "gearbox": "none",
            "fuel": [],
            "exclude_fuel": [],
            "powertrain": [],
            "body_type": [],
            "green": [],
            "bounds": [],
        },
        ambiguity={"kind": "none", "unit": "none", "value": 0, "thousands": False},
    )


@pytest.mark.parametrize(
    ("text", "language"), [("sports car\nunder 80k", "en"), ("רכב ספורט בפחות מ־80 אלף", "he")]
)
def test_fa3_empty_arrays_preserve_strict_bounds_and_cache(client, bedrock, text, language):
    reply = fixed_reply(language)
    reply["category"] = "sports"
    reply["bounds"] = [{"field": "price", "op": "lt", "value": 80000, "unit": "nis"}]
    bedrock.replies = [reply]

    expected = model_reply(
        language=language,
        filters={"max_price": 79999},
        constraints={"category": "sports"},
        dropped=[],
    )
    assert find(client, text) == expected
    assert find(client, text) == expected
    assert len(bedrock.message_calls) == 1


def test_fa3_empty_arrays_add_no_conditions(client, bedrock):
    bedrock.replies = [fixed_reply()]
    assert find(client, "anything") == model_reply(filters={}, dropped=[])


def test_fa3_fixed_reply_preserves_hard_and_soft_conditions(client, bedrock):
    reply = fixed_reply()
    reply.update(make="Toyota", min_seller_level=2, no_red=True, exclude_fuel=["diesel"])
    reply["prefer"].update(gearbox="automatic", fuel=["electric"])
    reply["ambiguity"].update(kind="bare_number", value=80, thousands=True)
    bedrock.replies = [reply]
    result = find(client)
    assert result["filters"] == {"make": "Toyota", "min_seller_level": 2, "no_red": True}
    assert result["constraints"] == {"exclude_fuel": ["diesel"]}
    assert result["preferences"] == {"gearbox": "automatic", "fuel": ["electric"]}
    assert result["ambiguity"]["amount"] == 80000
    assert result["dropped"] == []


def test_ac3_enums_in_the_schema_are_f1s_value_sets(client, bedrock):
    """AC-3 / F-1: the list and enum fields offer exactly F-1's values."""
    bedrock.replies = [model_reply()]

    find(client)

    properties = bedrock.reply_schemas()[0]["properties"]
    assert properties["body_type"]["items"]["enum"] == [
        "sedan", "hatchback", "station", "suv", "mpv",
        "coupe", "convertible", "pickup", "van", "other",
    ]  # fmt: skip
    assert properties["fuel"]["items"]["enum"] == [
        "petrol", "diesel", "electric", "hybrid_petrol", "hybrid_diesel", "lpg",
    ]  # fmt: skip
    assert properties["gearbox"]["enum"] == ["none", "automatic", "manual"]
    assert properties["green"]["items"]["enum"] == ["seller", "car"]
    assert sorted(properties["language"]["enum"]) == ["en", "he"]


def test_fa2_model_sees_only_the_visitors_text(client, bedrock):
    """FA-2 / NF-24: the prompt states the rules, and the only user content is the text."""
    bedrock.replies = [model_reply(language="he")]
    text = "רכב משפחתי אוטומטי עד 80 אלף"

    find(client, text)

    (call,) = bedrock.message_calls
    assert call["messages"] == [
        {"role": "user", "content": [{"type": "text", "text": f"<request>{text}</request>"}]}
    ]
    assert "80 אלף" in call["system"] and "80000" in call["system"]


def test_fa1_find_model_falls_back_to_answer_then_document_model(settings):
    """FA-1: FIND_MODEL_ID, else ANSWER_MODEL_ID, else DOCUMENT_MODEL_ID."""
    apps = [
        create_app(replace(settings, **overrides), configure_logs=False)
        for overrides in (
            {},
            {"answer_model_id": "test.answer-model"},
            {"answer_model_id": "test.answer-model", "find_model_id": "test.find-model"},
        )
    ]
    try:
        model_ids = [app.state.find_model_id for app in apps]
    finally:
        for app in apps:
            app.state.engine.dispose()

    assert model_ids == [DOCUMENT_MODEL_ID, "test.answer-model", "test.find-model"]


def test_fa1_call_goes_to_the_find_model(client, bedrock, app):
    """FA-1: the call uses the app's find model id."""
    original = app.state.find_model_id
    app.state.find_model_id = "test.find-model"
    bedrock.replies = [model_reply()]
    try:
        find(client)
    finally:
        app.state.find_model_id = original

    assert bedrock.message_calls[0]["modelId"] == "test.find-model"


def test_fa3_valid_filters_are_returned_as_given(client, bedrock):
    """FA-3 / F-1: every valid field passes through; absent fields stay absent."""
    filters = {
        "max_price": 80000,
        "min_year": 2018,
        "body_type": ["suv", "mpv"],
        "fuel": ["hybrid_petrol"],
        "gearbox": "automatic",
        "min_seats": 7,
        "max_owners": 2,
        "min_seller_level": 2,
        "make": "טויוטה",
        "no_red": True,
        "green": ["car", "seller"],
    }
    bedrock.replies = [model_reply("שקט ונוח", "he", **filters)]

    result = find(client)

    assert result == {
        "filters": filters,
        "query": "שקט ונוח",
        "language": "he",
        "intent": "find",
        "dropped": [],
    }


def test_fa3_no_filter_gives_empty_filters(client, bedrock):
    """FA-3: a request with nothing to filter returns empty filters, not nulls; a null
    filter counts as absent."""
    bedrock.replies = [model_reply("a reliable car", gearbox=None)]

    result = find(client, "a reliable car")

    assert result == {
        "filters": {},
        "query": "a reliable car",
        "language": "en",
        "intent": "find",
        "dropped": [],
    }


def test_ac4_invalid_field_is_dropped_and_named(client, bedrock, caplog):
    """AC-4 / FA-3: `gearbox: "cvt"` is dropped and named; the valid `max_price` stays."""
    bedrock.replies = [model_reply(max_price=80000, gearbox="cvt")]

    with caplog.at_level("WARNING", logger="agent.find_filters"):
        result = find(client)

    assert result["filters"] == {"max_price": 80000}
    assert result["dropped"] == [{"field": "gearbox", "value": "cvt"}]
    (record,) = [r for r in caplog.records if r.message == "find filter dropped"]
    assert (record.field, record.value) == ("gearbox", "cvt")


@pytest.mark.parametrize("value", [0, 10, "2", 2.0, True])
def test_spec038_ac3_invalid_owner_limits_are_dropped(client, bedrock, value: Any) -> None:
    """OC-3 / NF-25: invalid or non-integer owner limits leave a successful reply."""
    bedrock.replies = [model_reply(language="he", max_owners=value, make="טויוטה")]

    result = find(client, "טויוטה עם פחות מ-1 ידיים")

    assert result["filters"] == {"make": "טויוטה"}
    assert result["dropped"] == [{"field": "max_owners", "value": value}]


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("max_price", 0),
        ("max_price", "80000"),
        ("min_year", 2018.5),
        ("min_seats", 1),
        ("min_seats", 10),
        ("min_seller_level", 0),
        ("min_seller_level", 4),
        ("min_seller_level", True),
        ("body_type", ["limousine"]),
        ("body_type", "suv"),
        ("body_type", ["suv", "limousine"]),
        ("gearbox", []),
        ("fuel", ["hydrogen"]),
        ("make", 42),
        ("no_red", "yes"),
        ("green", ["price"]),
        ("colour", "blue"),
    ],
)
def test_ac4_each_f1_bound_is_checked(client, bedrock, field, value):
    """FA-3 / NF-25: a value outside F-1, or a field F-1 does not have, never passes on."""
    bedrock.replies = [model_reply(**{"min_year": 2015, field: value})]

    result = find(client)

    expected_filters = {} if field == "min_year" else {"min_year": 2015}
    assert result["filters"] == expected_filters
    assert result["dropped"] == [{"field": field, "value": value}]


@pytest.mark.parametrize(
    "reply",
    [
        NOT_JSON,
        REFUSAL,
        ["not", "an", "object"],
        {"max_price": 80000, "language": "en"},
        {"max_price": 80000, "query": "", "language": "fr"},
    ],
    ids=["not_json", "refusal", "not_an_object", "no_query", "unknown_language"],
)
def test_ac4_reply_outside_the_schema_is_find_model_invalid(client, bedrock, reply):
    """AC-4 / FA-3: a reply that is not JSON for the schema at all is 502
    find_model_invalid, with no second call."""
    bedrock.replies = [reply]

    resp = client.post(URL, json={"text": "family car"})

    assert resp.status_code == 502
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "find_model_invalid"
    assert len(bedrock.message_calls) == 1


def test_024_ac1_sell_intent_is_returned(client, bedrock):
    """024 AC-1 / SA-1: a reply with `intent: "sell"` returns it."""
    bedrock.replies = [model_reply("", "he", intent="sell")]

    result = find(client, "אני רוצה למכור את הרכב שלי")

    assert result["intent"] == "sell"
    assert len(bedrock.message_calls) == 1


@pytest.mark.parametrize(
    "intent",
    [None, "buy", "", 1, ["sell"], {"intent": "sell"}],
    ids=["missing", "unknown", "empty", "number", "list", "object"],
)
def test_024_ac1_missing_or_unknown_intent_is_find(client, bedrock, intent):
    """024 AC-1 / SA-1: a reply without `intent`, or with another value, is `find` and
    200, never an error; the filters are kept."""
    reply = model_reply(max_price=80000)
    if intent is None:
        del reply["intent"]
    else:
        reply["intent"] = intent
    bedrock.replies = [reply]

    result = find(client)

    assert result["intent"] == "find"
    assert result["filters"] == {"max_price": 80000}
    assert result["dropped"] == []


def test_024_sa1_prompt_describes_the_sell_intent(client, bedrock):
    """SA-1: the prompt says when the words are about selling a car of one's own."""
    bedrock.replies = [model_reply()]

    find(client)

    system = bedrock.message_calls[0]["system"]
    assert "`intent`" in system and "`sell`" in system and "plate" in system


def test_fa5_bedrock_down_gives_find_unavailable(client, bedrock):
    """FA-5: after the client's retries, 503 find_unavailable with Retry-After."""
    bedrock.messages_fail_always = throttling_error()

    resp = client.post(URL, json={"text": "family car"})

    assert resp.status_code == 503
    assert resp.json()["code"] == "find_unavailable"
    assert resp.headers["Retry-After"] == "10"
    assert len(bedrock.message_calls) == 4


def test_fa5_a_refused_bedrock_request_gives_find_unavailable(client, bedrock, caplog):
    """FA-5: a Bedrock error that is not retried is also 503 find_unavailable."""
    bedrock.replies = [
        ClientError(
            {
                "Error": {"Code": "ValidationException", "Message": "bad request"},
                "ResponseMetadata": {"HTTPStatusCode": 400},
            },
            "InvokeModel",
        )
    ]

    resp = client.post(URL, json={"text": "family car"})

    assert resp.status_code == 503
    assert resp.json()["code"] == "find_unavailable"
    assert len(bedrock.message_calls) == 1
    (record,) = [r for r in caplog.records if r.name == "agent.find_filters"]
    assert record.provider_code == "ValidationException"
    assert "bad request" not in str(vars(record))
    assert "family car" not in str(vars(record))


@pytest.mark.parametrize(
    "body",
    [{}, {"text": ""}, {"text": "x" * 501}, {"text": 5}, {"text": "car", "user_id": "u1"}],
    ids=["missing", "empty", "too_long", "not_a_string", "extra_field"],
)
def test_fa1_request_validation(client, bedrock, body):
    """FA-1: text is 1 to 500 characters and nothing else is accepted; no model call."""
    resp = client.post(URL, json=body)

    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    assert bedrock.message_calls == []


def test_fa1_500_characters_are_accepted(client, bedrock):
    """FA-1: the upper bound itself is valid."""
    bedrock.replies = [model_reply()]

    find(client, "x" * 500)


def test_ac5_one_find_filters_trace(client, bedrock, install_bedrock):
    """AC-5 / FA-4, NF-13: one trace `find_filters` with the request text as input, the
    filters and dropped fields as output, and the model call inside it with its tokens."""
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    bedrock.replies = [model_reply("quiet", max_price=80000, gearbox="cvt")]

    find(client, "quiet, up to 80 thousand, cvt")

    (trace,) = langfuse.observations
    assert trace.started["name"] == "find_filters"
    assert trace.started["input"] == "quiet, up to 80 thousand, cvt"
    assert trace.started["metadata"] == {}
    (output_update,) = [u for u in trace.updates if "output" in u]
    assert output_update["output"] == {
        "filters": {"max_price": 80000},
        "query": "quiet",
        "language": "en",
        "intent": "find",
        "dropped": [{"field": "gearbox", "value": "cvt"}],
    }
    (generation,) = trace.children
    assert generation.started["as_type"] == "generation"
    assert generation.started["model"] == DOCUMENT_MODEL_ID
    assert {"usage_details": {"input": 1200, "output": 300}} in generation.updates
    assert generation.ended and trace.ended


def test_ac5_invalid_reply_is_traced_as_an_error(client, bedrock, install_bedrock):
    """AC-5 / FA-4: a reply outside the schema ends the trace with an error."""
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    bedrock.replies = [NOT_JSON]

    client.post(URL, json={"text": "family car"})

    (trace,) = langfuse.observations
    assert {"level": "ERROR", "status_message": "find_model_invalid"} in trace.updates
    assert trace.ended


@pytest.mark.parametrize("bedrock", [BrokenLangfuse()], indirect=True, ids=["raising"])
def test_ac5_a_failing_tracer_does_not_change_the_result(client, bedrock):
    """NF-20: a tracer that raises on every call does not change the filters."""
    bedrock.replies = [model_reply(max_price=80000)]

    assert find(client)["filters"] == {"max_price": 80000}
