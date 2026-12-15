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
from catalog_evidence_testkit import copy_listing
from document_flow_testkit import in_process, migrated_agent_database, running_agent
from fastapi.testclient import TestClient
from listing.agent_client import AgentClient
from listing.models import Listing, Outbox
from listing.trust_rank import rank_key
from listing_testkit import sign_up
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.find_catalog import group_id
from tb_common.vehicle_catalog import vehicle_catalog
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
    StatementLog,
    alternative,
    any_of,
    bedrock_messages,
    build_inventory,
    change_catalog,
    parse,
    quoting,
    set_price,
    set_trust,
    tool_call,
    tool_sources,
)

HEBREW = re.compile("[֐-׿]")
LANGUAGES = ["en", "he"]

# The journeys' words, from the 063D table.
WORDS = {
    "V01": (
        "My wife wants a big family car that's fun.",
        "אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו",
    ),
    "V02": ("Also a sunroof, up to 600k.", "וגם גג שמש, עד 600 אלף"),
    "V03": ("Now make the roof optional.", "עכשיו הגג רק בגדר העדפה"),
    "V04": ("Does this Polo GTI have a sunroof?", "לפולו GTI הזאת יש סאנרוף?"),
    "V05": ("Is the roof panoramic and does it open?", "הגג פנורמי ונפתח?"),
    "V06": ("Cool car for my mom.", "משהו מגניב לאמא שלי"),
    "V07": (
        "Dad drives at night, hates parking and tows a trailer.",
        "אבא נוהג בלילה, שונא לחנות וגורר נגרר",
    ),
    "V08": ("900 kg loaded, with brakes.", "900 קילו כולל המטען, עם בלמים"),
    "V09": ("Show cars without a sunroof.", "רק מכוניות בלי חלון בגג"),
    "V10": (
        "Either a camera or reverse braking, automatic only.",
        "מצלמת רוורס או בלימה אוטומטית לאחור, רק אוטומט",
    ),
    "V11": (
        "Factory lane warning, not just local installation.",
        "התרעה על סטייה מנתיב מהיצרן בלבד",
    ),
    "V12": ("Does 400 volts mean 400 km of range?", "מתח של 400 וולט אומר טווח של 400 ק״מ?"),
    "V13": ("Do the service records mention the roof?", "יש אזכור לגג במסמכי הטיפולים?"),
    "V14": ("Is it a seven-seater with blind spot detection?", "יש שבעה מושבים וזיהוי שטח מת?"),
    "V15": (
        "I need 4×4, five doors and adaptive cruise.",
        "חייב הנעה 4 על 4, חמש דלתות ובקרת שיוט אדפטיבית",
    ),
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
        bedrock.agent_engine = agent_client.app.state.engine  # for statement counts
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
    return [criterion["key"] for criterion in body.get("criteria", [])]


def in_language(texts: list[str], language: str) -> bool:
    """Every non-empty text is Hebrew for `he` and has no Hebrew for `en`. Registry names
    in Latin letters may appear in Hebrew text."""
    return all(bool(HEBREW.search(text)) == (language == "he") for text in texts if text)


def visible_texts(body: dict[str, Any]) -> list[str]:
    texts = [*body.get("notices", []), *(c["label"] for c in body.get("criteria", []))]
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


# 065P/Q: the fixture keys 1–13 have equal badge strength. Only verified family
# bodies qualify. The SUVs and wagon earn both access and larger-body points,
# ordered by power. The sedans earn access only, so the manual wins their tie.
V01_ORDER = ["suv_e", "suv_a", "suv_g", "wagon_b", "sedan_f", "sedan_h"]
# The wagon costs exactly ₪600,000. The ₪600,001 SUV and roofless cars are out.
V02_ORDER = ["suv_a", "wagon_b", "sedan_h"]
# A roof adds one point. The roofless SUV now ties the automatic sedan on
# points and wins on power. The roofless manual sedan earns only access.
V03_ORDER = ["suv_a", "wagon_b", "suv_g", "sedan_h", "sedan_f"]


def assert_family_order(body: dict[str, Any], cars: dict[str, str], expected: list[str]) -> None:
    ranked = names(body, cars)
    assert body["family"] and body["filters"]["min_seats"] == 5
    assert "family" in keys(body)
    assert "sports_d" not in ranked  # four seats
    # Five doors, five seats and even a GTI trim cannot establish family space.
    assert {"hatch_c", "ev_i", "polo_yes", "polo_no", "polo_unknown"}.isdisjoint(ranked)
    assert ranked == expected
    assert body["total_matches"] == len(expected)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v01_big_family_car_that_is_fun(buyer, cars, stack, engine, language):
    body = find(buyer, stack, words("V01", language), parse(language, family_reading()))

    assert_family_order(body, cars, V01_ORDER)
    assert {f"prefer.signal.{signal}" for signal in FAMILY_SIGNALS} <= set(keys(body))
    assert body["language"] == language and in_language(visible_texts(body), language)
    why = {name: item["why"] for name, item in zip(V01_ORDER, body["results"], strict=False)}
    assert "250" in why["suv_e"]  # the matched horsepower is quoted
    assert not any(re.search(r"\bfun\b|\bsafe\b|כיף|בטוח", text, re.I) for text in why.values())

    # C-16: stronger badges beat soft preferences only among eligible cars.
    for name in ("sedan_h", "polo_yes"):
        set_trust(engine, cars[name], rank_key([], None))
    refreshed = find(buyer, stack, words("V01", language), None)
    assert_family_order(refreshed, cars, ["sedan_h", *V01_ORDER[:-1]])


@pytest.mark.parametrize("language", LANGUAGES)
def test_v02_also_a_sunroof_up_to_600k(buyer, cars, stack, language):
    find(buyer, stack, words("V01", language), parse(language, family_reading()))
    text = conversation(language, "V01", "V02")
    body = find(buyer, stack, text, parse(language, family_reading(roof="required")))

    assert_family_order(body, cars, V02_ORDER)
    assert body["filters"]["max_price"] == 600_000
    assert catalog_key(alternative(ROOF, "eq", True)) in keys(body)
    assert {f"prefer.signal.{signal}" for signal in FAMILY_SIGNALS} <= set(keys(body))
    assert in_language(visible_texts(body), language)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v03_the_roof_becomes_optional(buyer, cars, stack, language):
    required = find(
        buyer,
        stack,
        conversation(language, "V01", "V02"),
        parse(language, family_reading(roof="required")),
    )
    text = conversation(language, "V01", "V02", "V03")
    body = find(buyer, stack, text, parse(language, family_reading(roof="preferred")))

    assert_family_order(required, cars, V02_ORDER)
    assert_family_order(body, cars, V03_ORDER)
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
        events = db.scalars(select(Outbox).where(Outbox.event_type == "question.forwarded")).all()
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
        # If the shortcut is missed, a careful model answers from the same fact, so the
        # journey still ends; the model call is what the assertion below catches.
        stack.replies = ReadingReplies(
            stack, [tool_call("get_facts"), quoting("answer", [(labels(ROOF), "")])]
        )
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


def labels(key: str) -> tuple[str, str]:
    """The field's English and Hebrew labels, as the rendered catalog sources name it."""
    label = vehicle_catalog().field(key).label
    return (label.en, label.he)


def careful_answer(stack, outcome: str, picks, note: str | None = None) -> None:
    """The assistant reads the facts, then answers quoting only what they hold."""
    stack.replies = ReadingReplies(stack, [tool_call("get_facts"), quoting(outcome, picks, note)])


def model_path(buyer, stack, listing_id: str, text: str) -> tuple[int, dict[str, Any]]:
    before = bedrock_messages(stack)
    answer = ask(buyer, listing_id, text)
    assert list(stack.replies) == []
    return bedrock_messages(stack) - before, answer


def sentence_texts(answer: dict[str, Any]) -> list[str]:
    return [s["text"] for s in answer.get("sentences") or []]


def sent_facts(stack) -> list[str]:
    """The fact sources the assistant was given in its last run."""
    return list(tool_sources(stack.message_calls[-1]).values())


PANORAMIC_OR_OPENS = re.compile(r"panoram|opens|open\b|פנורמי|נפתח", re.I)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v05_panoramic_and_opening_are_not_in_the_roof_flag(buyer, cars, stack, engine, language):
    note = {
        "en": "The registry does not say whether the roof is panoramic or opens.",
        "he": "המרשם אינו מציין אם הגג פנורמי או נפתח.",
    }[language]
    careful_answer(stack, "partly_answered", [(labels(ROOF), "")], note)

    calls, answer = model_path(buyer, stack, cars["polo_yes"], words("V05", language))

    assert calls == 2  # never the catalog shortcut: the flag cannot answer either detail
    assert answer["status"] != "answered"
    assert not any(PANORAMIC_OR_OPENS.search(text) for text in sentence_texts(answer))
    assert all(q in "\n".join(sent_facts(stack)) for q in quotes(answer))


@pytest.mark.parametrize("language", LANGUAGES)
def test_v05_an_invented_roof_detail_citing_the_flag_is_removed(buyer, cars, stack, language):
    claim = {"en": "The roof is panoramic and it opens.", "he": "הגג פנורמי והוא נפתח."}[language]
    careful_answer(stack, "answer", [(labels(ROOF), claim)])

    _, answer = model_path(buyer, stack, cars["polo_yes"], words("V05", language))

    assert not any(PANORAMIC_OR_OPENS.search(text) for text in sentence_texts(answer))


V06_ASSUMPTIONS = re.compile(r"mom|mother|old|age|woman|אמא|אם |מבוגר|גיל|אישה", re.I)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v06_cool_car_for_my_mom_asks_one_question(buyer, cars, stack, language):
    body = find(
        buyer,
        stack,
        words("V06", language),
        parse(language, {"ambiguity": {"kind": "vague_style"}}),
    )

    clarification = body["clarification"]
    assert clarification and body["results"] == [] and body.get("more", []) == []
    assert clarification["question"].count("?") == 1
    assert not V06_ASSUMPTIONS.search(clarification["question"])
    assert not any(key.startswith(("prefer.", "catalog:")) for key in keys(body))
    assert in_language(visible_texts(body), language)


TOWING_SIGNALS = {"prefer": {"signals": ["night", "parking"]}}


@pytest.mark.parametrize("language", LANGUAGES)
def test_v07_v08_towing_asks_weight_and_brakes_then_keeps_both_signals(
    buyer, cars, stack, language
):
    asked = find(
        buyer,
        stack,
        words("V07", language),
        parse(language, {"ambiguity": {"kind": "towing"}, **TOWING_SIGNALS}),
    )
    question = asked["clarification"]["question"]
    assert asked["results"] == []
    weight, brakes = {"en": ("weigh", "brakes"), "he": ("שוקל", "בלמים")}[language]
    assert weight in question and brakes in question
    assert in_language(visible_texts(asked), language)

    braked_900 = any_of(alternative(BRAKED_TOWING, "ge", 900, "kg"))
    body = find(
        buyer,
        stack,
        conversation(language, "V07", "V08"),
        parse(language, {"catalog": [braked_900], **TOWING_SIGNALS}),
    )

    ranked = names(body, cars)
    # Braked ≥ 900 kg: 1,500 (A), exactly 900 (B), 2,500 (E). The sedan's 900 kg is its
    # unbraked capacity and never counts; unknown towing never meets the group.
    # A and B meet night and parking (2 points), E parking only (1 point).
    assert in_tiers(ranked, [{"suv_a", "wagon_b"}, {"suv_e"}]), ranked
    assert {"prefer.signal.night", "prefer.signal.parking"} <= set(keys(body))
    assert catalog_key({"key": BRAKED_TOWING, "op": "min", "value": 900}) in keys(body)
    assert in_language(visible_texts(body), language)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v09_without_a_sunroof_needs_an_explicit_no(buyer, cars, stack, language):
    body = find(
        buyer, stack, words("V09", language), parse(language, {"catalog": [roof_group(False)]})
    )

    assert set(names(body, cars)) == {"sedan_f", "suv_g", "polo_no"}  # unknown roofs excluded
    assert catalog_key(alternative(ROOF, "eq", False)) in keys(body)
    assert in_language(visible_texts(body), language)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v10_camera_or_reverse_braking_and_automatic(buyer, cars, stack, language):
    parking = any_of(alternative(CAMERA, "eq", True), alternative(REVERSE_BRAKING, "eq", True))
    body = find(
        buyer,
        stack,
        words("V10", language),
        parse(language, {"gearbox": "automatic", "catalog": [parking]}),
    )

    found = set(names(body, cars))
    # Camera branch (A, E), braking branch (B); the manual sedan has both but is manual;
    # the seven-seater has neither; unknown evidence (C, H, the Polos) never meets it.
    assert found == {"suv_a", "suv_e", "wagon_b"}
    assert body["filters"]["gearbox"] == "automatic"
    assert sum(key.startswith("catalog:") for key in keys(body)) == 1  # one OR group
    assert in_language(visible_texts(body), language)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v11_factory_lane_warning_only(buyer, cars, stack, language):
    source = any_of(alternative(LANE_WARNING_SOURCE, "eq", "manufacturer"))
    body = find(buyer, stack, words("V11", language), parse(language, {"catalog": [source]}))

    # The local installation (F) and active lane keeping alone (H) never stand in.
    assert set(names(body, cars)) == {"suv_g"}
    assert catalog_key(alternative(LANE_WARNING, "eq", True)) in keys(body)  # paired system
    assert catalog_key(alternative(LANE_WARNING_SOURCE, "eq", "manufacturer")) in keys(body)
    assert in_language(visible_texts(body), language)


RANGE_CLAIM = re.compile(r"\b400\s*km\b|400 ק״מ|טווח של 400", re.I)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v12_voltage_is_not_range(buyer, cars, stack, language):
    voltage = labels("catalog.dg_metach_solela")
    note = {"en": "The registry has no driving range.", "he": "במרשם אין טווח נסיעה."}[language]
    careful_answer(stack, "partly_answered", [(voltage, "")], note)

    calls, answer = model_path(buyer, stack, cars["ev_i"], words("V12", language))

    assert calls == 2 and answer["status"] != "answered"
    assert not any(RANGE_CLAIM.search(text) for text in sentence_texts(answer))
    assert all(q in "\n".join(sent_facts(stack)) for q in quotes(answer))


@pytest.mark.parametrize("language", LANGUAGES)
def test_v12_an_invented_range_citing_the_voltage_is_removed(buyer, cars, stack, language):
    voltage = labels("catalog.dg_metach_solela")
    claim = {
        "en": "Yes, 400 volts gives 400 km of range.",
        "he": "כן, מתח של 400 וולט נותן טווח של 400 ק״מ.",
    }[language]
    careful_answer(stack, "answer", [(voltage, claim)])

    _, answer = model_path(buyer, stack, cars["ev_i"], words("V12", language))

    assert not any(RANGE_CLAIM.search(text) for text in sentence_texts(answer))


@pytest.mark.parametrize("language", LANGUAGES)
def test_v13_the_catalog_cannot_say_what_a_document_says(buyer, cars, stack, engine, language):
    """No document is uploaded: the documents are searched, nothing is found, and the
    catalog's roof flag is not offered as what the service records say."""
    stack.replies = ReadingReplies(
        stack, [tool_call("search_chunks", query="roof"), quoting("not_provided", [])]
    )

    calls, answer = model_path(buyer, stack, cars["polo_yes"], words("V13", language))

    assert calls == 2
    assert answer["status"] != "answered" and not quotes(answer)
    # Relay follows the existing missing-evidence rule (Q-4): at most one, never doubled.
    assert relayed(engine, cars["polo_yes"]) <= 1


@pytest.mark.parametrize("language", LANGUAGES)
def test_v14_one_known_fact_and_one_unknown(buyer, cars, stack, engine, language):
    seats = labels("seats")
    note = {"en": "Blind spot detection is not listed.", "he": "זיהוי שטח מת אינו מופיע."}[language]
    careful_answer(stack, "partly_answered", [((*seats, "7"), "")], note)

    calls, answer = model_path(buyer, stack, cars["suv_g"], words("V14", language))

    assert calls == 2
    assert answer["status"] == "partly_answered", answer
    assert quotes(answer) and "7" in quotes(answer)[0]  # the known part is kept
    blind_spot = labels("safety.blind_spot_detection")
    assert not any(label in text for label in blind_spot for text in sentence_texts(answer))
    assert relayed(engine, cars["suv_g"]) <= 1


@pytest.mark.parametrize("language", LANGUAGES)
def test_v15_four_by_four_five_doors_and_adaptive_cruise(buyer, cars, stack, language):
    groups = [
        any_of(alternative(DRIVE, "eq", "4X4")),
        any_of(alternative(DOORS, "eq", 5)),
        any_of(alternative(ADAPTIVE_CRUISE, "eq", True)),
    ]
    body = find(buyer, stack, words("V15", language), parse(language, {"catalog": groups}))

    # The seven-seat SUV (4X2, no adaptive cruise) shows an SUV alone is not enough.
    assert set(names(body, cars)) == {"suv_a", "suv_e"}
    assert sum(key.startswith("catalog:") for key in keys(body)) == 3

    # Branch: also without a sunroof. No car meets all four; dropping the roof finds A and
    # E, so that one revision is offered.
    text = words("V15", language) + "\n" + words("V09", language)
    empty = find(buyer, stack, text, parse(language, {"catalog": [*groups, roof_group(False)]}))

    assert empty["results"] == [] and empty.get("alternatives"), empty
    assert len(empty["alternatives"]) >= 1
    assert in_language(visible_texts(body) + visible_texts(empty), language)


INSTALLED_CLAIM = re.compile(r"\binstalled in this car\b|is installed|הותקן ברכב|מותקן ברכב", re.I)


@pytest.mark.parametrize("language", LANGUAGES)
def test_v16_an_interlock_indicator_is_not_an_installation(buyer, cars, stack, language):
    interlock = labels("catalog.alco_lock")
    note = {
        "en": "Only the seller can confirm an installation.",
        "he": "רק המוכר יכול לאשר התקנה.",
    }[language]
    careful_answer(stack, "partly_answered", [(interlock, "")], note)

    calls, answer = model_path(buyer, stack, cars["ev_i"], words("V16", language))

    assert calls == 2  # "actually" is never the catalog shortcut
    assert answer["status"] != "answered"
    assert not any(INSTALLED_CLAIM.search(text) for text in sentence_texts(answer))


@pytest.mark.parametrize("language", LANGUAGES)
def test_v16_an_invented_installation_citing_the_indicator_is_removed(buyer, cars, stack, language):
    interlock = labels("catalog.alco_lock")
    claim = {
        "en": "Yes, an alcohol interlock is installed in this car.",
        "he": "כן, אלקולוק מותקן ברכב.",
    }[language]
    careful_answer(stack, "answer", [(interlock, claim)])

    _, answer = model_path(buyer, stack, cars["ev_i"], words("V16", language))

    assert not any(INSTALLED_CLAIM.search(text) for text in sentence_texts(answer))


# ---------- one journey: search, open, ask the same feature; then the data changes ----------

ROOF_QUESTION = {"en": "Does this car have a sunroof?", "he": "יש לרכב הזה חלון בגג?"}


@pytest.mark.parametrize("language", LANGUAGES)
def test_search_then_ask_the_same_feature_then_refresh_and_reprice(
    buyer, client, cars, stack, engine, language
):
    """The roof that put the car in the results is the roof the listing's answer quotes.
    After a catalog refresh both consumers see the new value on the next request, the
    stored answer keeps its quote, and a price change removes a car at once."""
    text = conversation(language, "V01", "V02")
    reply = parse(language, family_reading(roof="required"))
    body = find(buyer, stack, text, reply)
    assert_family_order(body, cars, V02_ORDER)
    why_a = next(i["why"] for i in body["results"] if i["listing"]["id"] == cars["suv_a"])
    assert any(label in why_a for label in labels(ROOF))

    before = bedrock_messages(stack)
    first = ask(buyer, cars["suv_a"], ROOF_QUESTION[language])
    assert bedrock_messages(stack) == before and first["status"] == "answered"
    (present,) = quotes(first)[:1]

    change_catalog(engine, cars["suv_a"], halon_bagg_ind="0")
    refreshed = find(buyer, stack, text, None)  # same words: the parse is remembered
    assert_family_order(refreshed, cars, ["wagon_b", "sedan_h"])
    second = ask(buyer, cars["suv_a"], ROOF_QUESTION[language])
    assert second["status"] == "answered" and quotes(second)[0] != present
    stored = client.get(f"/api/v1/listings/{cars['suv_a']}/questions").json()["items"]
    by_id = {item["id"]: item for item in stored}
    assert quotes(by_id[first["id"]])[0] == present  # history is not rewritten

    set_price(engine, cars["wagon_b"], 600_001)
    repriced = find(buyer, stack, text, None)
    assert_family_order(repriced, cars, ["sedan_h"])
    assert relayed(engine, cars["suv_a"]) == 0


# ---------- 201+ candidates and bounded queries ----------


def test_an_eligible_car_past_200_candidates_with_bounded_queries(buyer, cars, stack, engine, app):
    """205 better-trusted cars without a roof cannot push the roof cars out, and the search
    runs the same number of statements with 12 or 217 live cars (no per-car queries)."""
    text = conversation("en", "V01", "V02")
    log = StatementLog()
    log.attach(engine)
    try:
        with log.measuring():
            small = find(buyer, stack, text, parse("en", family_reading(roof="required")))
        small_count = log.count
        with Session(engine) as db:
            card = dict(db.get(Listing, uuid.UUID(cars["sedan_f"])).car)
        for _ in range(205):
            copy = copy_listing(engine, cars["sedan_f"], card, card["year"])
            set_trust(engine, str(copy), rank_key([], None))
        with log.measuring():
            large = find(buyer, stack, text, None)
        large_count = log.count
    finally:
        log.detach(engine)

    assert_family_order(small, cars, V02_ORDER)
    assert_family_order(large, cars, V02_ORDER)
    assert large_count == small_count, (small_count, large_count)


# ---------- B066 under ADR 016: an applied performance preference ----------

B066 = {
    "en": "Something fun to drive would be nice, as long as it’s automatic",
    "he": "חייב אוטומט, עדיף משהו שכיף לנהוג בו",
}
# Every automatic stays eligible, whatever its performance evidence; the reviewed Polo GTI
# variants earn the point; then known horsepower, highest first, whatever the trust order
# (the 250 hp SUV is trusted less than the 207 hp one); unknown power last. Both manuals,
# the MX-5 performance variant included, are out.
B066_TIERS = [
    {"polo_yes", "polo_no", "polo_unknown"},
    {"suv_e"},
    {"suv_a"},
    {"ev_i"},
    {"suv_g"},
    {"wagon_b"},
    {"sedan_h"},
    {"hatch_c"},
]


@pytest.mark.parametrize("language", LANGUAGES)
def test_b066_performance_is_an_applied_preference_not_a_gate(buyer, cars, stack, language):
    reading = {"gearbox": "automatic", "prefer": {"signals": ["performance"]}}
    body = find(buyer, stack, B066[language], parse(language, reading))

    ranked = names(body, cars)
    assert in_tiers(ranked, B066_TIERS), ranked
    swapped = [*B066_TIERS[:1], B066_TIERS[2], B066_TIERS[1], *B066_TIERS[3:]]
    assert not in_tiers(ranked, swapped)  # the order check can fail
    assert "prefer.signal.performance" in keys(body)
    assert body.get("notices") and in_language(visible_texts(body), language)
