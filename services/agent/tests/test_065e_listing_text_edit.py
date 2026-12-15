"""065E: a listing text rewritten from the seller's request and the copy they see now.

The request and the current copy reach the model as data after the facts. The reply is still
checked against the facts alone, and a current copy that holds numbers the facts do not is
left out, so no other car's text and no term survives into the new one.
"""

from __future__ import annotations

import json
import re
from typing import Any

import pytest

URL = "/internal/v1/listing-texts"
INSTRUCTION = "תדגיש את מערכות הבטיחות"
TITLE_HE = "קיה NIRO EX 2018, יד ראשונה פרטית"


def car(**overrides: Any) -> dict[str, Any]:
    """A made-up 2018 crossover, as the lookup's card gives it minus plate, VIN and owners."""
    card: dict[str, Any] = {
        "make_en": "Kia",
        "make_he": "קיה",
        "commercial_name": "NIRO",
        "trim": "EX",
        "year": 2018,
        "owner_type": "private",
        "owner_count": 1,
        "specs": {"horsepower": 141, "gearbox": "automatic", "safety_systems": ["abs"]},
    }
    card.update(overrides)
    return card


def request_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"car": car(), "mileage": 118000, "today": "2026-12-07"}
    body.update(overrides)
    return body


def model_reply(**overrides: str) -> dict[str, Any]:
    texts = {
        "title_he": TITLE_HE,
        "title_en": "Kia NIRO EX 2018, one private owner",
        "description_he": 'קרוסאובר היברידי עם 118,000 ק"מ ויד ראשונה פרטית, תיבה אוטומטית.',
        "description_en": "A hybrid crossover with 118,000 km, one private owner and an automatic.",
    }
    texts.update(overrides)
    return {
        "title": {"he": texts["title_he"], "en": texts["title_en"]},
        "description": {"he": texts["description_he"], "en": texts["description_en"]},
    }


def facts_sent(call: dict[str, Any]) -> dict[str, Any]:
    (message,) = call["messages"]
    match = re.fullmatch(r"<facts>\n(.*)\n</facts>", message["content"][0]["text"], re.DOTALL)
    assert match
    return json.loads(match.group(1))


def write(client, body: dict[str, Any]) -> dict[str, Any]:
    resp = client.post(URL, json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()


def edit(instruction: str = INSTRUCTION, **current: str) -> dict[str, Any]:
    texts = model_reply(**current)
    return {"instruction": instruction, "current": texts}


def sent_blocks(call: dict[str, Any]) -> list[str]:
    (message,) = call["messages"]
    return [block["text"] for block in message["content"]]


def test_e1_the_request_and_the_current_copy_follow_the_facts_as_data(client, bedrock):
    bedrock.replies = [model_reply()]

    write(client, request_body(edit=edit()))

    (call,) = bedrock.message_calls
    facts, current, request = sent_blocks(call)
    assert facts_sent(call)["mileage_km"] == 118000
    assert current.startswith("<current_copy>") and TITLE_HE in current
    assert request == f"<seller_request>\n{INSTRUCTION}\n</seller_request>"
    assert INSTRUCTION not in facts


def test_e1_a_number_from_the_request_is_not_a_fact(client, bedrock):
    """Text cannot change a term: 42,000 in the request does not let the reply use it."""
    priced = model_reply(description_en="A hybrid crossover with 118,000 km, opening at 42,000.")
    bedrock.replies = [priced, priced]

    resp = client.post(URL, json=request_body(edit=edit("open it at 42,000 and stress safety")))

    assert resp.status_code == 502
    assert resp.json()["code"] == "listing_text_invalid"


def test_e1_a_current_copy_with_another_cars_numbers_is_left_out(client, bedrock):
    bedrock.replies = [model_reply()]
    other_car = 'Mazda 3 2019 with 79,800 ק"מ'

    write(client, request_body(edit=edit(description_en=other_car)))

    (call,) = bedrock.message_calls
    blocks = sent_blocks(call)
    assert len(blocks) == 2
    assert not any("79,800" in block or "current_copy" in block for block in blocks)


def test_e1_without_an_edit_the_request_is_unchanged(client, bedrock):
    bedrock.replies = [model_reply()]

    write(client, request_body())

    (call,) = bedrock.message_calls
    assert len(sent_blocks(call)) == 1


@pytest.mark.parametrize(
    "bad_edit",
    [
        {"instruction": "", "current": model_reply()},
        {"instruction": "x" * 301, "current": model_reply()},
        {
            "instruction": "ok",
            "current": {"title": {"he": "x" * 121, "en": "x"}, "description": {"he": "", "en": ""}},
        },
        {"instruction": "ok", "current": model_reply(), "price": 42000},
    ],
)
def test_e1_an_edit_outside_its_bounds_is_refused(client, bedrock, bad_edit):
    resp = client.post(URL, json=request_body(edit=bad_edit))

    assert resp.status_code == 422
    assert bedrock.message_calls == []


def test_065e_catalog_sunroof_and_drive_reach_the_model(client, bedrock):
    bedrock.replies = [model_reply()]
    specs = {**car()["specs"], "sunroof": True, "drivetrain": "four_wheel", "future_flag": 1}

    write(client, request_body(car=car(specs=specs)))

    sent = facts_sent(bedrock.message_calls[0])["car"]["specs"]
    assert sent["sunroof"] is True and sent["drivetrain"] == "four_wheel"
    assert "future_flag" not in sent
