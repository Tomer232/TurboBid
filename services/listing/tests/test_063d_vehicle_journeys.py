"""Spec 063D: the 32 bilingual vehicle journeys (V01–V16 × EN/HE) across both services.

listing-service and agent-service run for real on local Postgres and talk over in-process
HTTP (vehicle_journeys_testkit). Bedrock is a scripted fake: a find reply is what a correct
reading of the words would be, and an assistant reply quotes only what get_facts returned.
So a journey checks the wiring from interpretation to SQL, ranking, criteria, notices,
quote checks, persistence and seller relay, never the model's accuracy. Expected cars and
their order come by hand from the made-up INVENTORY table, never from a response.

Each test is one journey in one language; branches of a journey (both OR branches, the
refreshed source, the changed price) are asserts inside it, not extra journeys.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterator
from dataclasses import replace
from typing import Any

import pytest
from agent_testkit import FakeBedrockRuntime
from document_flow_testkit import in_process, migrated_agent_database, running_agent
from fastapi.testclient import TestClient
from listing.agent_client import AgentClient
from listing.models import Outbox, Question
from listing_testkit import sign_up
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.find_catalog import group_id
from vehicle_journeys_testkit import (
    ADAPTIVE_CRUISE,
    BRAKED_TOWING,
    CAMERA,
    DOORS,
    DRIVE,
    FAMILY_SIGNALS,
    LANE_WARNING,
    LANE_WARNING_SOURCE,
    REVERSE_BRAKING,
    ROOF,
    ReadingReplies,
    alternative,
    any_of,
    bedrock_messages,
    build_inventory,
    change_catalog,
    parse,
    quoting,
    set_price,
    tool_call,
)

HEBREW = re.compile("[֐-׿]")
LANGUAGES = ["en", "he"]

# The journeys' words, from the 063D table.
WORDS = {
    "V01": ("My wife wants a big family car that's fun.",
            "אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו"),
    "V02": ("Also a sunroof, up to 600k.", "וגם גג שמש, עד 600 אלף"),
    "V03": ("Now make the roof optional.", "עכשיו הגג רק בגדר העדפה"),
    "V04": ("Does this Polo GTI have a sunroof?", "לפולו GTI הזאת יש סאנרוף?"),
    "V05": ("Is the roof panoramic and does it open?", "הגג פנורמי ונפתח?"),
    "V06": ("Cool car for my mom.", "משהו מגניב לאמא שלי"),
    "V07": ("Dad drives at night, hates parking and tows a trailer.",
            "אבא נוהג בלילה, שונא לחנות וגורר נגרר"),
    "V08": ("900 kg loaded, with brakes.", "900 קילו כולל המטען, עם בלמים"),
    "V09": ("Show cars without a sunroof.", "רק מכוניות בלי חלון בגג"),
    "V10": ("Either a camera or reverse braking, automatic only.",
            "מצלמת רוורס או בלימה אוטומטית לאחור, רק אוטומט"),
    "V11": ("Factory lane warning, not just local installation.",
            "התרעה על סטייה מנתיב מהיצרן בלבד"),
    "V12": ("Does 400 volts mean 400 km of range?", "מתח של 400 וולט אומר טווח של 400 ק״מ?"),
    "V13": ("Do the service records mention the roof?", "יש אזכור לגג במסמכי הטיפולים?"),
    "V14": ("Is it a seven-seater with blind spot detection?", "יש שבעה מושבים וזיהוי שטח מת?"),
    "V15": ("I need 4×4, five doors and adaptive cruise.",
            "חייב הנעה 4 על 4, חמש דלתות ובקרת שיוט אדפטיבית"),
    "V16": ("Has an alcohol interlock actually been installed?", "האם הותקן בפועל אלקולוק?"),
}


def words(case: str, language: str) -> str:
    return WORDS[case][LANGUAGES.index(language)]


def conversation(language: str, *cases: str) -> str:
    """A follow-up as the web sends it: the search so far, then the new words (049 §7)."""
    return "\n".join(words(case, language) for case in cases)


# ---------- the stack ----------


@pytest.fixture(scope="module")
def agent_database() -> str:
    return migrated_agent_database()


@pytest.fixture
def stack(app, agent_database, aws) -> Iterator[FakeBedrockRuntime]:
    """The real agent-service behind listing-service's agent client. Request limits are
    raised: these journeys are not about quotas."""
    with running_agent(agent_database, aws.s3) as (agent_client, bedrock):
        bridge = AgentClient("http://agent.test", 30, transport=in_process(agent_client))
        original_client, original_settings = app.state.agent_client, app.state.settings
        app.state.agent_client = bridge
        app.state.settings = replace(
            original_settings,
            find_rate_limit_per_hour=10_000,
            questions_per_listing_per_hour=10_000,
            questions_per_user_per_hour=10_000,
            seller_listing_limit=1_000,
        )
        try:
            yield bedrock
        finally:
            app.state.agent_client, app.state.settings = original_client, original_settings
            bridge.close()


@pytest.fixture
def cars(client, engine, add_vehicle, stack) -> dict[str, str]:
    sign_up(client, display_name="Seller")
    return build_inventory(client, engine, add_vehicle)


@pytest.fixture
def buyer(make_client) -> TestClient:
    buyer_client = make_client()
    sign_up(buyer_client, email="buyer-063d@example.com", display_name="Buyer")
    return buyer_client


# ---------- find ----------


def find(
    buyer: TestClient, bedrock: FakeBedrockRuntime, text: str, reply: dict[str, Any] | None
) -> dict[str, Any]:
    """One search. `reply` is the scripted parse, or None when the same words were read
    before and the agent's cache must answer: exactly one model call per reply."""
    before = bedrock_messages(bedrock)
    if reply is not None:
        bedrock.replies.append(reply)
    resp = buyer.post("/api/v1/listings/find", json={"text": text})
    assert resp.status_code == 200, resp.text
    assert list(bedrock.replies) == []
    assert bedrock_messages(bedrock) - before == (0 if reply is None else 1)
    body = resp.json()
    assert body["intent"] == "find"
    return body


def names(body: dict[str, Any], cars: dict[str, str]) -> list[str]:
    by_id = {listing_id: name for name, listing_id in cars.items()}
    items = body["results"] + body.get("more", [])
    return [by_id[item["listing"]["id"]] for item in items]


def in_tiers(ranked: list[str], tiers: list[set[str]]) -> bool:
    """The ranking holds every tier's cars, tier after tier, in any order inside a tier."""
    position = 0
    for tier in tiers:
        if set(ranked[position : position + len(tier)]) != tier:
            return False
        position += len(tier)
    return position == len(ranked)


def keys(body: dict[str, Any]) -> list[str]:
    return [criterion["key"] for criterion in body["criteria"]]


def in_language(texts: list[str], language: str) -> bool:
    """Every non-empty text is Hebrew for `he` and has no Hebrew for `en`. Registry names
    in Latin letters may appear in Hebrew text."""
    return all(bool(HEBREW.search(text)) == (language == "he") for text in texts if text)


def visible_texts(body: dict[str, Any]) -> list[str]:
    texts = [*body.get("notices", []), *(c["label"] for c in body["criteria"])]
    texts += [item["why"] for item in body["results"] + body.get("more", [])]
    if body.get("clarification"):
        texts.append(body["clarification"]["question"])
        texts += [choice["label"] for choice in body["clarification"]["choices"]]
    texts += [choice["label"] for choice in body.get("alternatives", [])]
    return texts


def roof_group(value: bool) -> dict[str, Any]:
    return any_of(alternative(ROOF, "eq", value))


def catalog_key(*alternatives: dict[str, Any]) -> str:
    return f"catalog:{group_id(list(alternatives))}"


FAMILY = {"topic": "family", "required": True}
BUDGET = {"field": "price", "op": "le", "value": 600_000, "unit": "nis"}


def family_reading(*, roof: str | None = None) -> dict[str, Any]:
    """V01, and V02/V03 with the roof required or preferred."""
    reading: dict[str, Any] = {"prefer": {"signals": FAMILY_SIGNALS}, "unsupported": [FAMILY]}
    if roof is not None:
        reading["bounds"] = [BUDGET]
    if roof == "required":
        reading["catalog"] = [roof_group(True)]
    if roof == "preferred":
        reading["prefer"]["catalog"] = [roof_group(True)]
    return reading


# V01: five seats from the family rule; family_access (4+ doors), larger_body (SUV, MPV,
# station) and performance (reviewed variants: the Polo GTIs) each earn a point; equal
# points go by known horsepower, highest first, unknown last.
V01_TIERS = [
    {"suv_e"},  # 2 points, 250 hp
    {"suv_a", "polo_yes", "polo_no", "polo_unknown"},  # 2 points, 207 hp
    {"suv_g"},  # 2 points, 180 hp
    {"wagon_b"},  # 2 points, 150 hp
    {"ev_i"},  # 1 point, 204 hp
    {"sedan_h"},  # 1 point, 140 hp
    {"sedan_f"},  # 1 point, 120 hp
    {"hatch_c"},  # 1 point, unknown power
]
# V02: + roof listed and ₪600,000 inclusive: the ₪600,001 SUV, the roofless and the
# unknown-roof cars go; the 4-seat sports car stays out.
V02_TIERS = [{"suv_a", "polo_yes"}, {"wagon_b"}, {"sedan_h"}]
# V03: the roof only earns a point; unknown roof earns none and excludes nothing.
V03_TIERS = [
    {"suv_a", "polo_yes"},  # 3 points, 207 hp
    {"wagon_b"},  # 3 points, 150 hp
    {"polo_no", "polo_unknown"},  # 2 points, 207 hp
    {"suv_g"},  # 2 points, 180 hp
    {"sedan_h"},  # 2 points, 140 hp
    {"ev_i"},  # 1 point, 204 hp
    {"sedan_f"},  # 1 point, 120 hp
    {"hatch_c"},  # 1 point, unknown power
]


@pytest.mark.parametrize("language", LANGUAGES)
def test_v01_big_family_car_that_is_fun(buyer, cars, stack, language):
    body = find(buyer, stack, words("V01", language), parse(language, family_reading()))

    ranked = names(body, cars)
    assert "sports_d" not in ranked  # four seats
    assert in_tiers(ranked, V01_TIERS), ranked
    assert {f"prefer.signal.{signal}" for signal in FAMILY_SIGNALS} <= set(keys(body))
    assert body["language"] == language and in_language(visible_texts(body), language)
    why = {name: item["why"] for name, item in zip(ranked, body["results"], strict=False)}
    assert "250" in why["suv_e"]  # the matched horsepower is quoted
    assert not any(re.search(r"\bfun\b|\bsafe\b|כיף|בטוח", text, re.I) for text in why.values())


@pytest.mark.parametrize("language", LANGUAGES)
def test_v02_also_a_sunroof_up_to_600k(buyer, cars, stack, language):
    find(buyer, stack, words("V01", language), parse(language, family_reading()))
    text = conversation(language, "V01", "V02")
    body = find(buyer, stack, text, parse(language, family_reading(roof="required")))

    ranked = names(body, cars)
    assert in_tiers(ranked, V02_TIERS), ranked
    assert body["filters"]["max_price"] == 600_000
    assert catalog_key(alternative(ROOF, "eq", True)) in keys(body)
    assert {f"prefer.signal.{signal}" for signal in FAMILY_SIGNALS} <= set(keys(body))
    assert in_language(visible_texts(body), language)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v03_the_roof_becomes_optional(buyer, cars, stack, language):
    required = find(
        buyer, stack, conversation(language, "V01", "V02"),
        parse(language, family_reading(roof="required")),
    )
    text = conversation(language, "V01", "V02", "V03")
    body = find(buyer, stack, text, parse(language, family_reading(roof="preferred")))

    ranked = names(body, cars)
    assert in_tiers(ranked, V03_TIERS), ranked
    # Only the roof changed strength: the budget, seats and signals are the same.
    assert body["filters"] == required["filters"]
    required_keys = set(keys(required)) - {catalog_key(alternative(ROOF, "eq", True))}
    assert required_keys <= set(keys(body))
    assert catalog_key(alternative(ROOF, "eq", True)) not in keys(body)
    assert any(ROOF in key for key in keys(body))  # still shown, as a preference
    assert in_language(visible_texts(body), language)


# ---------- ask ----------


def ask(buyer: TestClient, listing_id: str, text: str) -> dict[str, Any]:
    resp = buyer.post(f"/api/v1/listings/{listing_id}/questions", json={"text": text})
    assert resp.status_code == 201, resp.text
    return resp.json()


def relayed(engine, listing_id: str) -> int:
    with Session(engine) as db:
        events = db.scalars(
            select(Outbox).where(Outbox.event_type == "question.forwarded")
        ).all()
    return sum(1 for e in events if e.payload.get("listing_id") == listing_id)


def quotes(answer: dict[str, Any]) -> list[str]:
    return [c["quote"] for s in answer.get("sentences") or [] for c in s["citations"]]


ROOF_PRESENT = {
    "en": "The registry lists Sunroof (roof window) for this model and year.",
}
ROOF_ABSENT = {
    "en": "The registry lists no Sunroof (roof window) for this model and year.",
}


@pytest.mark.parametrize("language", LANGUAGES)
def test_v04_does_this_polo_gti_have_a_sunroof(buyer, cars, stack, engine, language):
    """Same name, three exact keys: listed, explicitly absent, unknown. A known value is
    answered from the catalog with no model call and no seller relay."""
    text = words("V04", language)
    observed = {}
    for name in ("polo_yes", "polo_no"):
        before = bedrock_messages(stack)
        answer = ask(buyer, cars[name], text)
        observed[name] = (bedrock_messages(stack) - before, answer["status"], quotes(answer))
    stack.replies = ReadingReplies(stack, [tool_call("get_facts"), quoting("not_provided", [])])
    before = bedrock_messages(stack)
    unknown = ask(buyer, cars["polo_unknown"], text)
    observed["polo_unknown"] = (bedrock_messages(stack) - before, unknown["status"], [])

    for name in ("polo_yes", "polo_no"):
        calls, status, cited = observed[name]
        assert (calls, status) == (0, "answered"), (name, observed)
        assert relayed(engine, cars[name]) == 0
        assert all(bool(HEBREW.search(q)) == (language == "he") for q in cited[:1]), cited
    if language == "en":
        assert observed["polo_yes"][2][0] == ROOF_PRESENT["en"]
        assert observed["polo_no"][2][0] == ROOF_ABSENT["en"]
    # Unknown is never answered as present or absent from the catalog.
    assert unknown["status"] != "answered" and not quotes(unknown)
