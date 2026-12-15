"""Spec 063C: catalog groups, soft signals and the equipment cross-check in find's parse.

Bedrock is the scripted fake (NF-34): each test plays the reply the words should get and
checks what the route makes of it. The model's literal comparison, unit and value become
inclusive dictionary conditions here; anything outside the dictionary is never passed on
and, when it was a requirement, turns into a question instead of a broader search.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from agent.find_filters import PARSER_VERSION, SYSTEM_PROMPT
from tb_common.vehicle_catalog import vehicle_catalog

URL = "/internal/v1/find/filters"
ROOF = "catalog.halon_bagg_ind"
CAMERA = "safety.reverse_camera"
REVERSE_BRAKING = "safety.reverse_auto_braking"
BRAKED = "catalog.kosher_grira_im_blamim"


def reply(language: str = "en", **fields: Any) -> dict[str, Any]:
    return {"query": "", "language": language, "intent": "find", "conditions": json.dumps(fields)}


def alternative(key: str, op: str, value: Any, unit: str | None = None) -> dict[str, Any]:
    return {"key": key, "op": op, "value": value} | ({"unit": unit} if unit else {})


def group(*alternatives: dict[str, Any]) -> dict[str, Any]:
    return {"any_of": list(alternatives)}


def find(client, bedrock, text: str, model_reply: dict[str, Any], status: int = 200) -> Any:
    bedrock.replies = [model_reply]
    resp = client.post(URL, json={"text": text})
    assert resp.status_code == status, resp.text
    return resp.json()


def other_required(body: dict[str, Any]) -> bool:
    return {"topic": "other", "required": True} in body.get("unsupported", [])


# ---------- §1 the wire contract ----------


@pytest.mark.parametrize(
    ("language", "text"),
    [("en", "With a sunroof, up to 600k"), ("he", "עם גג שמש, עד 600 אלף")],
)
def test_sunroof_up_to_600k_is_a_budget_and_a_required_roof(client, bedrock, language, text):
    """063C §1 example: max_price 600000 and the roof flag required, in either language."""
    body = find(
        client,
        bedrock,
        text,
        reply(
            language,
            bounds=[{"field": "price", "op": "le", "value": 600_000, "unit": "nis"}],
            catalog=[group(alternative(ROOF, "eq", True))],
        ),
    )
    assert body["filters"] == {"max_price": 600_000}
    assert body["constraints"] == {
        "catalog": [{"any_of": [{"key": ROOF, "op": "eq", "value": True}]}]
    }
    assert body["dropped"] == [] and "ambiguity" not in body


def test_camera_or_rear_braking_preference_is_one_or_group(client, bedrock):
    """063C §1: "Prefer a reversing camera or rear auto braking" is one preference group."""
    body = find(
        client,
        bedrock,
        "Prefer a reversing camera or rear auto braking",
        reply(
            prefer={
                "catalog": [
                    group(alternative(CAMERA, "eq", True), alternative(REVERSE_BRAKING, "eq", True))
                ]
            }
        ),
    )
    assert body["preferences"]["catalog"] == [
        {
            "any_of": [
                {"key": CAMERA, "op": "eq", "value": True},
                {"key": REVERSE_BRAKING, "op": "eq", "value": True},
            ]
        }
    ]
    assert "constraints" not in body and "ambiguity" not in body


@pytest.mark.parametrize(
    ("op", "value", "expected"),
    [
        ("ge", 900, ("min", 900)),
        ("gt", 900, ("min", 901)),
        ("lt", 1500, ("max", 1499)),
        ("le", 1500.5, ("max", 1500)),
        ("eq", 750, ("eq", 750)),
    ],
)
def test_towing_weight_becomes_an_inclusive_whole_kg_bound(client, bedrock, op, value, expected):
    """063C §1, V08: the literal comparison is converted here, never by the model."""
    body = find(
        client,
        bedrock,
        "900 kg loaded, with brakes",
        reply(catalog=[group(alternative(BRAKED, op, value, "kg"))]),
    )
    (only,) = body["constraints"]["catalog"]
    assert only == {"any_of": [{"key": BRAKED, "op": expected[0], "value": expected[1]}]}


@pytest.mark.parametrize(
    "bad",
    [
        alternative("gearbox", "eq", True),  # a typed key: one representation only
        alternative("catalog.alco_lock", "eq", True),  # R: report only
        alternative("catalog.tozeret_cd", "eq", "598"),  # I: internal
        alternative("catalog.nonexistent", "eq", True),
        alternative(ROOF, "eq", "yes"),  # type mismatch
        alternative(ROOF, "ge", 1),  # operation the policy does not allow
        alternative(BRAKED, "ge", 900, "lb"),  # unit the field does not use
        alternative(BRAKED, "ge", 99_999, "kg"),  # outside the field's range
        alternative(BRAKED, "eq", 900.5, "kg"),  # not a whole number
        {"key": ROOF, "op": "eq", "value": True, "sql": "1=1"},  # unknown member
    ],
)
def test_an_unsafe_or_invalid_hard_condition_asks_and_is_never_dropped_silently(
    client, bedrock, bad
):
    """063C §1: no part of a group survives a bad alternative, and the request asks."""
    body = find(
        client,
        bedrock,
        "A car with that",
        reply(catalog=[group(alternative(CAMERA, "eq", True), bad)]),
    )
    assert "constraints" not in body
    assert other_required(body)
    assert body["dropped"][0]["field"] == "catalog"


def test_a_bad_preference_group_is_dropped_without_a_question(client, bedrock):
    body = find(
        client,
        bedrock,
        "Ideally with that",
        reply(prefer={"catalog": [group(alternative("catalog.alco_lock", "eq", True))]}),
    )
    assert "preferences" not in body and not other_required(body)
    assert body["dropped"][0]["field"] == "prefer.catalog"


def test_more_than_sixteen_groups_ask_instead_of_being_cut(client, bedrock):
    keys = [
        field.key
        for field in vehicle_catalog().fields
        if field.policy == "B" and field.key not in {"gearbox"} and field.paired_with is None
    ]
    groups = [group(alternative(key, "eq", True)) for key in keys[:17]]
    body = find(client, bedrock, "Everything", reply(catalog=groups))
    assert "constraints" not in body and other_required(body)


@pytest.mark.parametrize(
    "groups",
    [
        [group(alternative(ROOF, "eq", True)), group(alternative(ROOF, "eq", False))],
        [
            group(alternative(BRAKED, "ge", 1500, "kg")),
            group(alternative(BRAKED, "le", 1000, "kg")),
        ],
    ],
)
def test_contradictory_requirements_ask(client, bedrock, groups):
    body = find(client, bedrock, "Sunroof and no sunroof", reply(catalog=groups))
    assert {"topic": "contradiction", "required": True} in body["unsupported"]


DRIVE = "catalog.hanaa_nm"


@pytest.mark.parametrize(
    ("values", "contradiction"),
    [
        # Categories are sets: a scalar and a list that share a value leave that value.
        ([("eq", "4X4"), ("eq", ["4X2", "4X4"])], False),
        ([("eq", ["4X4"]), ("eq", "4x4")], False),
        ([("eq", "4X4"), ("eq", "4X2")], True),
        ([("eq", ["4X2", "4X4"]), ("ne", ["4X2", "4X4"])], True),
        ([("eq", ["4X2", "4X4"]), ("ne", "4X2")], False),
    ],
)
def test_category_requirements_compare_as_sets(client, bedrock, values, contradiction):
    """A category list beside a single category never reaches a numeric comparison."""
    groups = [group(alternative(DRIVE, op, value)) for op, value in values]
    body = find(client, bedrock, "4x4 drive", reply(catalog=groups))
    assert ({"topic": "contradiction", "required": True} in body.get("unsupported", [])) is (
        contradiction
    )


def test_an_installation_source_brings_its_paired_system(client, bedrock):
    """V11: factory lane warning requires #61 and #62 = manufacturer; never #88."""
    source = "catalog.bakarat_stiya_menativ_makor_hatkana"
    body = find(
        client,
        bedrock,
        "Factory lane warning, not just local installation",
        reply(catalog=[group(alternative(source, "eq", "manufacturer"))]),
    )
    keys = [g["any_of"][0]["key"] for g in body["constraints"]["catalog"]]
    assert keys == ["safety.lane_departure_warning", source]
    assert "safety.lane_keeping" not in json.dumps(body)


def test_signals_are_deduplicated_and_an_unknown_one_is_a_soft_drop(client, bedrock):
    body = find(
        client,
        bedrock,
        "Big family car that's fun",
        reply(prefer={"signals": ["family_access", "larger_body", "family_access", "comfy"]}),
    )
    assert body["preferences"] == {"signals": ["family_access", "larger_body"]}
    assert body["dropped"] == [{"field": "prefer.signals", "value": "comfy"}]
    assert not other_required(body)


def test_performance_replaces_the_ignored_enjoyment_preference(client, bedrock):
    """ADR 016: B066's wish is applied and disclosed; a required one still asks (B076)."""
    soft = find(
        client,
        bedrock,
        "Something fun to drive would be nice, as long as it's automatic",
        reply(
            gearbox="automatic",
            prefer={"signals": ["performance"]},
            unsupported=[{"topic": "driving_enjoyment", "required": False}],
        ),
    )
    assert "unsupported" not in soft
    required = find(
        client,
        bedrock,
        "Must be fun to drive and manual",
        reply(gearbox="manual", unsupported=[{"topic": "driving_enjoyment", "required": True}]),
    )
    assert required["unsupported"] == [{"topic": "driving_enjoyment", "required": True}]
    assert "preferences" not in required


@pytest.mark.parametrize("conditions", ['{"catalog": {}}', '{"prefer": {"signals": "night"}}'])
def test_malformed_catalog_containers_are_invalid_replies(client, bedrock, conditions):
    bedrock.replies = [{"query": "", "language": "en", "intent": "find", "conditions": conditions}]
    resp = client.post(URL, json={"text": "a car"})
    assert resp.status_code == 502
    assert resp.json()["code"] == "find_model_invalid"


def test_the_prompt_carries_the_vocabulary_and_the_cache_its_revision():
    """063C §1: one parser call reads the compact bilingual vocabulary; a remembered parse
    belongs to one dictionary revision."""
    assert ROOF in SYSTEM_PROMPT and "גג שמש" in SYSTEM_PROMPT and "family_access" in SYSTEM_PROMPT
    assert "catalog.alco_lock" not in SYSTEM_PROMPT and '"key":"gearbox"' not in SYSTEM_PROMPT
    assert vehicle_catalog().revision in PARSER_VERSION


# ---------- §2 the deterministic cross-check ----------


@pytest.mark.parametrize(
    ("text", "fields", "asks"),
    [
        # A literal requirement the reading dropped.
        ("I need a reverse camera", {}, True),
        ("אני חייב מצלמת רוורס", {}, True),
        ("I need a reverse camera", {"catalog": [group(alternative(CAMERA, "eq", True))]}, False),
        # A negation the reading turned into a requirement, and the right reading.
        ("No sunroof", {"catalog": [group(alternative(ROOF, "eq", True))]}, True),
        ("בלי גג שמש", {"catalog": [group(alternative(ROOF, "eq", True))]}, True),
        ("No sunroof", {"catalog": [group(alternative(ROOF, "eq", False))]}, False),
        # An optional wish: neither excluded nor required.
        ("Sunroof optional", {}, False),
        (
            "Sunroof optional",
            {"prefer": {"catalog": [group(alternative(ROOF, "eq", True))]}},
            False,
        ),
        ("Sunroof optional", {"catalog": [group(alternative(ROOF, "eq", True))]}, True),
        ("Sunroof optional", {"catalog": [group(alternative(ROOF, "eq", False))]}, True),
        # An alternative read as one OR group, and read as a single requirement.
        (
            "Either a reverse camera or reverse auto brake",
            {
                "catalog": [
                    group(alternative(CAMERA, "eq", True), alternative(REVERSE_BRAKING, "eq", True))
                ]
            },
            False,
        ),
        (
            "Either a reverse camera or reverse auto brake",
            {"catalog": [group(alternative(CAMERA, "eq", True))]},
            True,
        ),
        # A negation the reading left out, or kept only as a wish.
        ("No sunroof", {}, True),
        ("בלי גג שמש", {}, True),
        ("No sunroof", {"prefer": {"catalog": [group(alternative(ROOF, "eq", False))]}}, True),
        # A requirement the reading made a wish, or turned around.
        (
            "I need a reverse camera",
            {"prefer": {"catalog": [group(alternative(CAMERA, "eq", True))]}},
            True,
        ),
        ("I need a reverse camera", {"catalog": [group(alternative(CAMERA, "eq", False))]}, True),
        # A wish kept in the wrong direction.
        (
            "Preferably no sunroof",
            {"prefer": {"catalog": [group(alternative(ROOF, "eq", False))]}},
            False,
        ),
        (
            "Preferably no sunroof",
            {"prefer": {"catalog": [group(alternative(ROOF, "eq", True))]}},
            True,
        ),
        # Mixed polarity: each feature keeps its own.
        (
            "With a reverse camera and no sunroof",
            {
                "catalog": [
                    group(alternative(CAMERA, "eq", True)),
                    group(alternative(ROOF, "eq", False)),
                ]
            },
            False,
        ),
        (
            "With a reverse camera and no sunroof",
            {"catalog": [group(alternative(CAMERA, "eq", True))]},
            True,
        ),
        (
            "With a reverse camera and no sunroof",
            {
                "catalog": [
                    group(alternative(CAMERA, "eq", False)),
                    group(alternative(ROOF, "eq", False)),
                ]
            },
            True,
        ),
        (
            "עם מצלמת רוורס ובלי גג שמש",
            {
                "catalog": [
                    group(alternative(CAMERA, "eq", True)),
                    group(alternative(ROOF, "eq", False)),
                ]
            },
            False,
        ),
        (
            "עם מצלמת רוורס ובלי גג שמש",
            {
                "catalog": [
                    group(alternative(CAMERA, "eq", True)),
                    group(alternative(ROOF, "eq", True)),
                ]
            },
            True,
        ),
        # A modifier before the first equipment keeps applying to it (EN and HE).
        (
            "Preferably with a sunroof",
            {"prefer": {"catalog": [group(alternative(ROOF, "eq", True))]}},
            False,
        ),
        ("Preferably with a sunroof", {"catalog": [group(alternative(ROOF, "eq", True))]}, True),
        ("עדיף עם גג שמש", {"prefer": {"catalog": [group(alternative(ROOF, "eq", True))]}}, False),
        ("עדיף עם גג שמש", {"catalog": [group(alternative(ROOF, "eq", True))]}, True),
        # ...and later features keep their own polarity.
        (
            "Preferably with a sunroof and no reverse camera",
            {
                "prefer": {"catalog": [group(alternative(ROOF, "eq", True))]},
                "catalog": [group(alternative(CAMERA, "eq", False))],
            },
            False,
        ),
        (
            "Preferably with a sunroof and no reverse camera",
            {"prefer": {"catalog": [group(alternative(ROOF, "eq", True))]}},
            True,
        ),
        # A question is never a requirement.
        ("Do you have cars with a sunroof?", {}, False),
        (
            "Do you have cars with a sunroof?",
            {"catalog": [group(alternative(ROOF, "eq", True))]},
            True,
        ),
        ("יש לכם רכבים עם גג שמש?", {}, False),
        # Both sides of an alternative are one OR group.
        (
            "Either with a sunroof or with a reverse camera",
            {"catalog": [group(alternative(ROOF, "eq", True), alternative(CAMERA, "eq", True))]},
            False,
        ),
        (
            "Either with a sunroof or with a reverse camera",
            {"catalog": [group(alternative(CAMERA, "eq", True))]},
            True,
        ),
        (
            "או עם גג שמש או עם מצלמת רוורס",
            {"catalog": [group(alternative(ROOF, "eq", True), alternative(CAMERA, "eq", True))]},
            False,
        ),
        # Only the newest line is checked: an earlier turn's roof was made optional.
        (
            "Also a sunroof\nNow make the roof optional",
            {"prefer": {"catalog": [group(alternative(ROOF, "eq", True))]}},
            False,
        ),
    ],
)
def test_the_words_cross_check_a_required_reading(client, bedrock, text, fields, asks):
    body = find(client, bedrock, text, reply(**fields))
    if asks:
        assert body["ambiguity"]["kind"] == "equipment"
        assert body["ambiguity"]["key"] in (ROOF, CAMERA)
    else:
        assert "ambiguity" not in body


def test_the_cross_check_makes_no_second_model_call(client, bedrock):
    find(client, bedrock, "I need a reverse camera", reply())
    assert len(bedrock.message_calls) == 1


def test_an_opening_roof_asks_which_roof_and_a_panoramic_one_is_explained(client, bedrock):
    opening = find(client, bedrock, "A car with an opening roof", reply())
    assert opening["ambiguity"]["kind"] == "roof_kind"
    resolved = find(
        client,
        bedrock,
        "גג נפתח, כלומר סאנרוף",
        reply("he", catalog=[group(alternative(ROOF, "eq", True))]),
    )
    assert "ambiguity" not in resolved
    panoramic = find(client, bedrock, "I want a panoramic roof", reply())
    assert {"topic": "roof_detail", "required": True} in panoramic["unsupported"]


def test_an_opening_roof_is_never_settled_by_a_weaker_reading(client, bedrock):
    """A required opening roof read only as a preferred sunroof is asked, not relaxed; a
    wished-for one read as a preference is settled."""
    preferred = {"prefer": {"catalog": [group(alternative(ROOF, "eq", True))]}}
    hard = find(client, bedrock, "It must have an opening roof", reply(**preferred))
    assert hard["ambiguity"]["kind"] == "roof_kind"
    soft = find(client, bedrock, "An opening roof would be nice", reply(**preferred))
    assert "ambiguity" not in soft
    hardened = find(
        client,
        bedrock,
        "Ideally an opening roof",  # other words, so the parse is not the cached one
        reply(catalog=[group(alternative(ROOF, "eq", True))]),
    )
    assert hardened["ambiguity"]["kind"] in ("roof_kind", "equipment")


def test_a_sell_request_is_never_cross_checked(client, bedrock):
    body = find(
        client,
        bedrock,
        "I want to sell my car with its sunroof",
        {"query": "", "language": "en", "intent": "sell", "conditions": "{}"},
    )
    assert body["intent"] == "sell" and "ambiguity" not in body
