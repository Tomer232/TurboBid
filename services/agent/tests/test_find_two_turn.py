"""056E E1, E12 and E16: a search refined over two turns, and find kept apart from selling.

The web client sends a refinement as the earlier words and the new ones joined by a line
break (`refinedSearchText` in web/src/lib/conversation.ts), so the second find request
carries both turns. Bedrock is the scripted fake: each case plays the reply its words
should get and checks what the route keeps, the request the model saw and the cache. Which
listings match is listing-service's step (`test_find_eligibility.py`): the 2008 MX 5 trim S
there is joined on commercial name and trim, and an unknown seat count never matches.
"""

from __future__ import annotations

import json
from typing import Any

import pytest

URL = "/internal/v1/find/filters"

SEATS_EXACTLY_2 = {"field": "seats", "op": "eq", "value": 2, "unit": "none"}
SEATS_AT_LEAST_2 = {"field": "seats", "op": "ge", "value": 2, "unit": "none"}
# 048 B039, the single-query version of E16, as listing-service's replay fixture holds it.
B039_CONDITIONS = {"gearbox": "manual", "category": "sports", "bounds": [SEATS_EXACTLY_2]}

E16_TURNS = {
    "en": ("A sporty manual car", "2 seats", "A two-seat sports car, manual only"),
    "he": ("רכב ספורטיבי ידני", "2 מושבים", "מכונית ספורט עם שני מושבים וגיר ידני בלבד"),
}


def model_reply(
    query: str = "", language: str = "en", intent: str = "find", **conditions: Any
) -> dict[str, Any]:
    """The find model's reply: the conditions travel as one JSON string (find_filters.py)."""
    return {
        "conditions": json.dumps(conditions),
        "query": query,
        "language": language,
        "intent": intent,
    }


def refined_search_text(search_so_far: str, words: str) -> str:
    """The web client's join of a refinement (web/src/lib/conversation.ts)."""
    return "\n".join([search_so_far, words.strip()])


def find(client, text: str, status: int = 200) -> dict[str, Any]:
    resp = client.post(URL, json={"text": text})
    assert resp.status_code == status, resp.text
    return resp.json()


def request_text(bedrock, call_index: int) -> str:
    (message,) = bedrock.message_calls[call_index]["messages"]
    (block,) = message["content"]
    return block["text"]


# ---------- E16 ----------


@pytest.mark.parametrize("language", ["en", "he"])
def test_e16_second_request_carries_both_turns(client, bedrock, language: str) -> None:
    first, second, _ = E16_TURNS[language]
    bedrock.replies = [
        model_reply(language=language, gearbox="manual", category="sports"),
        model_reply(language=language, **B039_CONDITIONS),
    ]

    find(client, first)
    result = find(client, refined_search_text(first, second))

    assert request_text(bedrock, 1) == f"<request>{first}\n{second}</request>"
    assert result["filters"] == {"gearbox": "manual", "min_seats": 2}
    assert result["constraints"] == {"category": "sports", "max_seats": 2}
    assert result["language"] == language and result["intent"] == "find"


@pytest.mark.parametrize("language", ["en", "he"])
def test_e16_exact_two_seats_min_and_max_2(client, bedrock, language: str) -> None:
    """Exactly two seats is min 2 and max 2: never silently a minimum (ADR 015 Watch)."""
    first, second, _ = E16_TURNS[language]
    bedrock.replies = [model_reply(language=language, **B039_CONDITIONS)]

    result = find(client, refined_search_text(first, second))

    assert result["filters"]["min_seats"] == 2
    assert result["constraints"]["max_seats"] == 2


@pytest.mark.parametrize(
    ("language", "words"), [("en", "at least 2 seats"), ("he", "לפחות 2 מושבים")]
)
def test_e16_at_least_two_seats_is_a_minimum(client, bedrock, language: str, words: str) -> None:
    first, _, _ = E16_TURNS[language]
    bedrock.replies = [
        model_reply(
            language=language, gearbox="manual", category="sports", bounds=[SEATS_AT_LEAST_2]
        )
    ]

    result = find(client, refined_search_text(first, words))

    assert result["filters"] == {"gearbox": "manual", "min_seats": 2}
    assert result["constraints"] == {"category": "sports"}


@pytest.mark.parametrize("language", ["en", "he"])
def test_e16_two_turns_match_the_single_query_b039_case(client, bedrock, language: str) -> None:
    first, second, single = E16_TURNS[language]
    bedrock.replies = [
        model_reply(language=language, **B039_CONDITIONS),
        model_reply(language=language, **B039_CONDITIONS),
    ]

    two_turns = find(client, refined_search_text(first, second))
    one_query = find(client, single)

    for key in ("filters", "constraints", "preferences", "unsupported", "dropped"):
        assert two_turns.get(key) == one_query.get(key), key


def test_e16_mx5_and_trim_s_stay_separate_registry_names(client, bedrock) -> None:
    """The registry's commercial name is MX 5 and its trim S: both pass on as names to
    match, never one concatenated display title."""
    bedrock.replies = [
        model_reply(make="Mazda", models=["MX5"], trims=["S"], bounds=[SEATS_EXACTLY_2])
    ]

    result = find(client, "Mazda MX 5 S, two seats")

    assert result["filters"] == {"make": "Mazda", "min_seats": 2}
    assert result["constraints"] == {"models": ["MX5"], "trims": ["S"], "max_seats": 2}


def test_e16_the_prompt_reads_exact_seats_and_registry_names() -> None:
    from agent.find_filters import SYSTEM_PROMPT

    assert '"Exactly seven seats" is `eq` 7' in SYSTEM_PROMPT
    assert '"MX5", "3" for Mazda 3' in SYSTEM_PROMPT and "without the make" in SYSTEM_PROMPT
    assert "`trims`: a required trim or package name" in SYSTEM_PROMPT
    assert "`sports` for a sports car, sporty car" in SYSTEM_PROMPT


@pytest.mark.parametrize("language", ["en", "he"])
def test_e16_parser_refusal_keeps_the_last_valid_parse(client, bedrock, language: str) -> None:
    """A refused or malformed second turn is a typed 502 with no filters, and the first
    turn's parse is unchanged, so the client can keep its results and ask again."""
    first, second, _ = E16_TURNS[language]
    turn_one = model_reply(language=language, gearbox="manual", category="sports")
    bedrock.replies = [turn_one, {"refused": True}]

    first_result = find(client, first)
    refused = find(client, refined_search_text(first, second), status=502)

    assert refused["code"] == "find_model_invalid" and "filters" not in refused
    assert find(client, first) == first_result
    assert len(bedrock.message_calls) == 2


@pytest.mark.parametrize(("language", "words"), [("en", "2"), ("he", "2")])
def test_e16_a_bare_number_asks_one_question_and_keeps_turn_one(
    client, bedrock, language: str, words: str
) -> None:
    first, _, _ = E16_TURNS[language]
    bedrock.replies = [
        model_reply(
            language=language,
            gearbox="manual",
            category="sports",
            ambiguity={"kind": "bare_number", "value": 2},
        )
    ]

    result = find(client, refined_search_text(first, words))

    assert result["ambiguity"] == {
        "kind": "bare_number",
        "amount": 2,
        "unit": None,
        "thousands": False,
    }
    assert result["filters"] == {"gearbox": "manual"}
    assert result["constraints"] == {"category": "sports"}


def test_e16_fun_to_drive_keeps_manual_and_never_becomes_sports(client, bedrock) -> None:
    """048 B076: enjoyment cannot be checked, so it is a required unsupported topic; the
    manual gearbox stays and no sports category is substituted."""
    bedrock.replies = [
        model_reply(
            gearbox="manual", unsupported=[{"topic": "driving_enjoyment", "required": True}]
        )
    ]

    result = find(client, "A fun manual car")

    assert result["filters"] == {"gearbox": "manual"}
    assert "constraints" not in result
    assert result["unsupported"] == [{"topic": "driving_enjoyment", "required": True}]


FUN_TURNS = {"en": ("A fun manual car", "2 seats"), "he": ("רכב ידני שכיף לנהוג בו", "2 מושבים")}
ENJOYMENT_REQUIRED = [{"topic": "driving_enjoyment", "required": True}]


@pytest.mark.parametrize("language", ["en", "he"])
def test_e16_b076_fun_manual_then_two_seats_keeps_manual_and_exact_seats(
    client, bedrock, language: str
) -> None:
    """048 B076 over two turns, apart from the sporty E16 case above.

    The model's replies are scripted input: the parse a correct model gives each turn, with
    enjoyment as a required unsupported topic and no sports category. What this test checks
    is the route's own interpretation of that input: the second request carries both turns,
    manual stays, exactly two seats stays min and max 2, and nothing adds a sports category
    or a horsepower bound. Whether the live model gives this parse is not shown here; the
    search evaluation (eval/search targets B076) measures that."""
    first, second = FUN_TURNS[language]
    bedrock.replies = [
        model_reply(language=language, gearbox="manual", unsupported=ENJOYMENT_REQUIRED),
        model_reply(
            language=language,
            gearbox="manual",
            bounds=[SEATS_EXACTLY_2],
            unsupported=ENJOYMENT_REQUIRED,
        ),
    ]

    turn_one = find(client, first)
    result = find(client, refined_search_text(first, second))

    assert request_text(bedrock, 1) == f"<request>{first}\n{second}</request>"
    assert turn_one["filters"] == {"gearbox": "manual"}
    assert result["filters"] == {"gearbox": "manual", "min_seats": 2}
    assert result["constraints"] == {"max_seats": 2}
    assert result["unsupported"] == ENJOYMENT_REQUIRED
    shown = json.dumps(result)
    assert "sports" not in shown and "horsepower" not in shown


def test_e16_b076_the_prompt_keeps_enjoyment_apart_from_sports() -> None:
    """The instruction behind the live parse: enjoyment is its own unsupported topic, and
    `sports` is reserved for a sports or sporty car."""
    from agent.find_filters import SYSTEM_PROMPT

    assert "`driving_enjoyment` (fun to drive, כיף לנהוג)" in SYSTEM_PROMPT
    assert "`sports` for a sports car, sporty car" in SYSTEM_PROMPT


# ---------- E1 ----------


@pytest.mark.parametrize(
    ("text", "language", "op", "max_price"),
    [
        ("SUV up to 80k", "en", "le", 80_000),
        ("ג׳יפון עד 80 אלף", "he", "le", 80_000),
        ("SUV under 80k", "en", "lt", 79_999),
        ("ג׳יפון מתחת ל־80 אלף", "he", "lt", 79_999),
    ],
)
def test_e1_price_boundary_is_inclusive_whole_shekels(
    client, bedrock, text: str, language: str, op: str, max_price: int
) -> None:
    bound = {"field": "price", "op": op, "value": 80000, "unit": "nis"}
    bedrock.replies = [model_reply(language=language, body_type=["suv"], bounds=[bound])]

    result = find(client, text)

    assert result["filters"] == {"body_type": ["suv"], "max_price": max_price}


def test_e1_a_refinement_adds_to_the_search_and_a_reset_drops_it(client, bedrock) -> None:
    first = "SUV up to 80k"
    price = {"field": "price", "op": "le", "value": 80000, "unit": "nis"}
    bedrock.replies = [
        model_reply(body_type=["suv"], bounds=[price]),
        model_reply(body_type=["suv"], bounds=[price], gearbox="automatic"),
    ]

    turn_one = find(client, first)
    refined = find(client, refined_search_text(first, "automatic"))
    reset = find(client, first)

    assert refined["filters"] == {"body_type": ["suv"], "max_price": 80_000, "gearbox": "automatic"}
    assert reset == turn_one and "gearbox" not in reset["filters"]
    assert len(bedrock.message_calls) == 2


# ---------- E12 ----------


@pytest.mark.parametrize(
    ("text", "language"),
    [
        ("I want to sell my car", "en"),
        ("sell my Audi", "en"),
        ("אני רוצה למכור את הרכב שלי", "he"),
        ("למכור את האאודי שלי", "he"),
    ],
)
def test_e12_sell_my_car_from_browse_is_a_sale_never_a_search(
    client, bedrock, text: str, language: str
) -> None:
    bedrock.replies = [
        model_reply(language=language, intent="sell"),
        model_reply(language=language, intent="sell"),
    ]

    result = find(client, text)
    find(client, text)

    assert result["intent"] == "sell"
    assert result["filters"] == {} and "constraints" not in result
    assert len(bedrock.message_calls) == 2, "a sale is never served from the search cache"


@pytest.mark.parametrize(
    ("text", "language"), [("Bid 200,000 on the Audi", "en"), ("תציע 200 אלף על האאודי", "he")]
)
def test_e12_a_bid_in_prose_is_only_ever_a_filter(
    client, bedrock, text: str, language: str
) -> None:
    """The find route returns conditions and nothing else: no bid, amount to confirm or write."""
    bedrock.replies = [model_reply(language=language, make="Audi")]

    result = find(client, text)

    assert set(result) <= {
        "filters", "query", "language", "intent", "dropped",
        "constraints", "preferences", "unsupported", "ambiguity",
    }  # fmt: skip
    assert result["intent"] == "find"


@pytest.mark.parametrize(
    ("text", "reply", "kept"),
    [
        (
            "120 אלף ק״מ, starting price 85k",
            {"mileage": 120000, "starting_price": 85000},
            {"mileage": 120000, "starting_price": 85000},
        ),
        (
            "mileage 120k, מחיר פתיחה 85 אלף",
            {"mileage": 120000, "starting_price": 85000, "reserve_price": -1},
            {"mileage": 120000, "starting_price": 85000},
        ),
    ],
)
def test_e12_mixed_language_mileage_and_price_keep_only_validated_fields(
    client, bedrock, text: str, reply: dict[str, Any], kept: dict[str, Any]
) -> None:
    bedrock.replies = [reply]

    resp = client.post(
        "/internal/v1/sell/fields",
        json={"text": text, "asked": ["mileage", "starting_price"], "my_cars": []},
    )

    assert resp.status_code == 200, resp.text
    result = resp.json()
    assert {k: v for k, v in result.items() if k != "dropped"} == kept
