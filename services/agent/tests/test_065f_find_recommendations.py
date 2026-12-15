"""Spec 065F: lifestyle words in find's one parse become ranking signals, never a question.

Bedrock is the scripted fake (NF-34): each test plays the reply the words should get and
checks what the route makes of it. Small, city, student and parking wishes become the
compact, affordability and parking signals beside every hard condition, a city car is no
longer an unsupported topic, and a remembered parse belongs to the 065F signal set.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from agent.find_filters import PARSER_VERSION, SYSTEM_PROMPT
from tb_common.vehicle_catalog import vehicle_catalog

URL = "/internal/v1/find/filters"
STUDENT_IN_TEL_AVIV = {
    "he": "תמצא לי רכב קטן שמתאים לחניה בתל אביב עבור סטודנט",
    "en": "Find me a small car that's easy to park in Tel Aviv, for a student",
}
LIFESTYLE_SIGNALS = ["compact", "parking", "affordability"]


def reply(language: str, **fields: Any) -> dict[str, Any]:
    return {"query": "", "language": language, "intent": "find", "conditions": json.dumps(fields)}


def find(client, bedrock, text: str, model_reply: dict[str, Any]) -> dict[str, Any]:
    bedrock.replies = [model_reply]
    resp = client.post(URL, json={"text": text})
    assert resp.status_code == 200, resp.text
    return resp.json()


@pytest.mark.parametrize("language", ["he", "en"])
def test_f1_lifestyle_words_are_signals_with_no_question(client, bedrock, language):
    """F1, Q-11, DJ-5: the three signals pass validation in either language, with no
    ambiguity, no unsupported topic and no invented budget, from one model call."""
    model_reply = reply(language, prefer={"signals": LIFESTYLE_SIGNALS})
    body = find(client, bedrock, STUDENT_IN_TEL_AVIV[language], model_reply)

    assert body["preferences"] == {"signals": LIFESTYLE_SIGNALS}
    assert body["language"] == language and body["dropped"] == []
    assert "ambiguity" not in body and "unsupported" not in body
    assert "max_price" not in body["filters"]
    assert len(bedrock.message_calls) == 1


@pytest.mark.parametrize("required", [True, False])
def test_f1_a_city_car_becomes_the_small_car_signal(client, bedrock, required):
    """ADR 017: the city topic, wished for or demanded, is read as the compact signal and
    never reaches listing-service as an unsupported wish; the gearbox stays hard."""
    model_reply = reply(
        "en", gearbox="automatic", unsupported=[{"topic": "city", "required": required}]
    )
    body = find(client, bedrock, "A city car that's automatic", model_reply)

    assert body["filters"] == {"gearbox": "automatic"}
    assert body["preferences"] == {"signals": ["compact"]}
    assert "unsupported" not in body


def test_f2_a_city_car_keeps_other_signals_and_unsupported_wishes(client, bedrock):
    """F2: the city reading adds compact once, beside the visitor's other signals, and any
    other unsupported requirement still asks first."""
    model_reply = reply(
        "he",
        bounds=[{"field": "price", "op": "le", "value": 60000, "unit": "nis"}],
        prefer={"signals": ["compact", "parking"]},
        unsupported=[
            {"topic": "city", "required": False},
            {"topic": "reliability", "required": True},
        ],
    )
    body = find(client, bedrock, "רכב עירוני אמין עד 60 אלף, קשה לי לחנות", model_reply)

    assert body["filters"] == {"max_price": 60000}
    assert body["preferences"] == {"signals": ["compact", "parking"]}
    assert body["unsupported"] == [{"topic": "reliability", "required": True}]


def test_f2_an_unknown_signal_is_dropped_not_applied(client, bedrock):
    """Both validators accept only the finite signal set: an invented one is named in
    `dropped` and ranks nothing, while the hard budget is kept."""
    model_reply = reply(
        "en",
        bounds=[{"field": "price", "op": "le", "value": 50000, "unit": "nis"}],
        prefer={"signals": ["affordability", "student_budget"]},
    )
    body = find(client, bedrock, "cheap for a student, up to 50k", model_reply)

    assert body["filters"] == {"max_price": 50000}
    assert body["preferences"] == {"signals": ["affordability"]}
    assert body["dropped"] == [{"field": "prefer.signals", "value": "student_budget"}]


def test_f2_a_remembered_parse_belongs_to_the_065f_signal_set(client, bedrock):
    """The cache revision changes with the signals (and with 065P's sort), so a parse
    remembered before them is never reused; the same words again make no second model call."""
    assert PARSER_VERSION.startswith("065P.") and vehicle_catalog().revision in PARSER_VERSION
    model_reply = reply("en", prefer={"signals": LIFESTYLE_SIGNALS})
    first = find(client, bedrock, STUDENT_IN_TEL_AVIV["en"], model_reply)
    again = client.post(URL, json={"text": STUDENT_IN_TEL_AVIV["en"]})

    assert again.status_code == 200 and again.json() == first
    assert len(bedrock.message_calls) == 1


def test_the_prompt_names_the_new_signals_and_no_city_question():
    """The vocabulary lists both new signals with their bilingual labels, the worked
    example is the F1 request, and city is no longer an unsupported topic to ask about."""
    assert '"id":"compact"' in SYSTEM_PROMPT and '"id":"affordability"' in SYSTEM_PROMPT
    assert "רכב קטן" in SYSTEM_PROMPT and STUDENT_IN_TEL_AVIV["he"] in SYSTEM_PROMPT
    assert "`city` (city car" not in SYSTEM_PROMPT
    assert "Never invent a budget" in SYSTEM_PROMPT
