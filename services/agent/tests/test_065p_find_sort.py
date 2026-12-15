"""Spec 065P: an explicit order in find's one parse.

Bedrock is the scripted fake (NF-34). The reply's `sort` passes validation in either
language, an unknown order is dropped without asking or widening the search, a reply
without one reads as before, and a remembered parse belongs to the 065P revision.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from agent.find_filters import PARSER_VERSION, SYSTEM_PROMPT
from agent.schemas import FindSort

URL = "/internal/v1/find/filters"


def reply(language: str, **fields: Any) -> dict[str, Any]:
    return {"query": "", "language": language, "intent": "find", "conditions": json.dumps(fields)}


def find(client, bedrock, text: str, model_reply: dict[str, Any]) -> dict[str, Any]:
    bedrock.replies = [model_reply]
    resp = client.post(URL, json={"text": text})
    assert resp.status_code == 200, resp.text
    return resp.json()


@pytest.mark.parametrize("sort", [order.value for order in FindSort])
@pytest.mark.parametrize("language", ["he", "en"])
def test_p3_every_order_passes_validation_beside_hard_filters(client, bedrock, sort, language):
    """P3: each order is kept with the hard budget, from one model call."""
    model_reply = reply(
        language,
        bounds=[{"field": "price", "op": "le", "value": 80000, "unit": "nis"}],
        sort=sort,
    )
    body = find(client, bedrock, "family car", model_reply)

    assert body["sort"] == sort
    assert body["filters"] == {"max_price": 80000}
    assert body["dropped"] == [] and "unsupported" not in body
    assert len(bedrock.message_calls) == 1


def test_p3_an_unknown_order_is_dropped_never_asked_about(client, bedrock):
    """An invented order is named in `dropped`, ranks nothing and never becomes a question,
    since dropping an order never widens the search."""
    model_reply = reply("en", gearbox="manual", sort="cheapest_first")
    body = find(client, bedrock, "manual, cheapest first", model_reply)

    assert "sort" not in body
    assert body["filters"] == {"gearbox": "manual"}
    assert body["dropped"] == [{"field": "sort", "value": "cheapest_first"}]
    assert "unsupported" not in body


def test_p3_a_reply_without_an_order_reads_as_before(client, bedrock):
    """Older replies stay readable: no `sort` key at all in the body."""
    body = find(
        client, bedrock, "cheap for a student", reply("en", prefer={"signals": ["affordability"]})
    )

    assert "sort" not in body
    assert body["preferences"] == {"signals": ["affordability"]}


def test_p3_the_prompt_tells_an_order_from_affordability():
    assert "## Order: `sort`" in SYSTEM_PROMPT
    assert "הכי זול" in SYSTEM_PROMPT and "`affordability` signal, not an order" in SYSTEM_PROMPT
    assert '"sort":{"type":"string","enum":["relevance"' in SYSTEM_PROMPT


def test_p3_a_remembered_parse_keeps_its_order(client, bedrock):
    """The cached interpretation carries the order; the same words make no second call."""
    assert PARSER_VERSION.startswith("065P.")
    first = find(
        client, bedrock, "newest electric", reply("en", fuel=["electric"], sort="year_desc")
    )
    again = client.post(URL, json={"text": "newest electric"})

    assert again.status_code == 200 and again.json() == first
    assert first["sort"] == "year_desc"
    assert len(bedrock.message_calls) == 1
