"""Find's reading of numbers and further conditions: spec 050.2 (048 S3, S5, S7).

The model reports each number as it was worded; the arithmetic is the server's, so "under
₪45,500" is at most 45,499 and "up to 300 miles" at most 482 km, in either language. Bedrock
is a fake that answers each pair of requests with the same reply (NF-34): these tests check
the deterministic part, and that the same reply in English and Hebrew reads the same.
"""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

import pytest
from agent.find_interpretation import Comparison, Unit, in_km, whole_range

URL = "/internal/v1/find/filters"


def reply(language: str, **fields: Any) -> dict[str, Any]:
    return {"query": "", "language": language, "intent": "find", "conditions": json.dumps(fields)}


def bound(field: str, op: str, value: float, unit: str = "none") -> dict[str, Any]:
    return {"field": field, "op": op, "value": value, "unit": unit}


def find(client, bedrock, text: str, model_reply: dict[str, Any]) -> dict[str, Any]:
    bedrock.replies = [model_reply]
    resp = client.post(URL, json={"text": text})
    assert resp.status_code == 200, resp.text
    return resp.json()


@pytest.mark.parametrize(
    ("op", "value", "unit", "expected"),
    [
        ("lt", "45500", "nis", (None, 45_499)),
        ("le", "300", "mi", (None, 482)),  # 482.8032 km
        ("lt", "50000", "mi", (None, 80_467)),  # 80,467.2 km
        ("ge", "300", "mi", (483, None)),
        ("gt", "25000", "nis", (25_001, None)),
        ("lt", "100000", "km", (None, 99_999)),
        ("eq", "2020", "none", (2020, 2020)),
        ("le", "42500", "nis", (None, 42_500)),
    ],
)
def test_bounds_become_inclusive_whole_units(op, value, unit, expected):
    """048 S3, B004, B007, B021, B022, B023, B026: 1 mi = 1.609344 km, nothing rounded
    before the comparison; "under" is strict, "up to" inclusive."""
    assert whole_range(Comparison(op), in_km(Decimal(value), Unit(unit))) == expected


# (048 case, English, Hebrew, the model's reply fields, the expected part of the response)
PAIRS: list[tuple[str, str, str, dict[str, Any], dict[str, Any]]] = [
    (
        "B001",
        "SUV up to 80K",
        "ג׳יפון עד 80 אלף",
        {"body_type": ["suv"], "bounds": [bound("price", "le", 80_000, "nis")]},
        {"filters": {"body_type": ["suv"], "max_price": 80_000}},
    ),
    (
        "B003",
        "SUV up to 100 NIS",
        "ג׳יפון עד 100 שקל",
        {"body_type": ["suv"], "bounds": [bound("price", "le", 100, "nis")]},
        {"filters": {"body_type": ["suv"], "max_price": 100}},
    ),
    (
        "B002",
        "Electric 50,000 NIS",
        "חשמלית עד 50,000 ש״ח",
        {"fuel": ["electric"], "bounds": [bound("price", "eq", 50_000, "nis")]},
        {"filters": {"fuel": ["electric"], "max_price": 50_000}},
    ),
    (
        "B004",
        "Anything under ₪45,500",
        "כל רכב בפחות מ־45,500 ₪",
        {"bounds": [bound("price", "lt", 45_500, "nis")]},
        {"filters": {"max_price": 45_499}},
    ),
    (
        "B006",
        "Between 30k and 42.5k shekels",
        "בין 30 ל־42 וחצי אלף שקל",
        {"bounds": [bound("price", "ge", 30_000, "nis"), bound("price", "le", 42_500, "nis")]},
        {"filters": {"max_price": 42_500}, "constraints": {"min_price": 30_000}},
    ),
    (
        "B007",
        "Over 25,000 shekels but no more than 40,000",
        "מעל 25 אלף שקל ועד 40 אלף כולל",
        {"bounds": [bound("price", "gt", 25_000, "nis"), bound("price", "le", 40_000, "nis")]},
        {"filters": {"max_price": 40_000}, "constraints": {"min_price": 25_001}},
    ),
    (
        "B015",
        "A 2020 Corolla",
        "קורולה שנת 2020",
        {"make": "Toyota", "models": ["COROLLA"], "bounds": [bound("year", "eq", 2020)]},
        {
            "filters": {"make": "Toyota", "min_year": 2020},
            "constraints": {"models": ["COROLLA"], "max_year": 2020},
        },
    ),
    (
        "B017",
        "I need exactly seven seats",
        "רכב עם שבעה מקומות בדיוק",
        {"bounds": [bound("seats", "eq", 7)]},
        {"filters": {"min_seats": 7}, "constraints": {"max_seats": 7}},
    ),
    (
        "B021",
        "Up to 300 miles on the odometer",
        "עד 300 מייל במד המרחק",
        {"bounds": [bound("mileage", "le", 300, "mi")]},
        {"filters": {}, "constraints": {"max_mileage_km": 482}},
    ),
    (
        "B026",
        "Under 50,000 miles driven",
        "פחות מ־50 אלף מייל על השעון",
        {"bounds": [bound("mileage", "lt", 50_000, "mi")]},
        {"filters": {}, "constraints": {"max_mileage_km": 80_467}},
    ),
    (
        "B029",
        "At least 150 horsepower",
        "רכב עם לפחות 150 כ״ס",
        {"bounds": [bound("horsepower", "ge", 150)]},
        {"filters": {}, "constraints": {"min_horsepower": 150}},
    ),
    (
        "B053",
        "Fewer than three owners and at least six seats",
        "פחות משלוש ידיים ולפחות שישה מקומות",
        {"bounds": [bound("owners", "lt", 3), bound("seats", "ge", 6)]},
        {"filters": {"max_owners": 2, "min_seats": 6}},
    ),
    (
        "B041",
        "Toyota or Honda, automatic either way",
        "טויוטה או הונדה, בשני המקרים רק אוטומט",
        {"gearbox": "automatic", "makes": ["Toyota", "Honda"]},
        {"filters": {"gearbox": "automatic"}, "constraints": {"makes": ["Toyota", "Honda"]}},
    ),
    (
        "B050",
        "A Kia, just not a Niro, from 2019 on",
        "קיה מ־2019 ומעלה, רק לא נירו",
        {"make": "Kia", "exclude_models": ["NIRO"], "bounds": [bound("year", "ge", 2019)]},
        {"filters": {"make": "Kia", "min_year": 2019}, "constraints": {"exclude_models": ["NIRO"]}},
    ),
    (
        "B046",
        "A hybrid that doesn't plug in",
        "היברידית בלי אפשרות לטעינה משקע",
        {"fuel": ["hybrid_petrol", "hybrid_diesel"], "powertrain": ["hybrid"]},
        {
            "filters": {"fuel": ["hybrid_petrol", "hybrid_diesel"]},
            "constraints": {"powertrain": ["hybrid"]},
        },
    ),
    (
        "B061",
        "Preferably hybrid, automatic under 70K",
        "אוטומטית בפחות מ־70 אלף, עדיף היברידית",
        {
            "gearbox": "automatic",
            "bounds": [bound("price", "lt", 70_000, "nis")],
            "prefer": {"fuel": ["hybrid_petrol", "hybrid_diesel"]},
        },
        {
            "filters": {"gearbox": "automatic", "max_price": 69_999},
            "preferences": {"fuel": ["hybrid_petrol", "hybrid_diesel"]},
        },
    ),
    (
        "B063",
        "Up to 90 grand, ideally under 75",
        "עד 90 אלף שקל, עדיף פחות מ־75 אלף",
        {
            "bounds": [bound("price", "le", 90_000, "nis")],
            "prefer": {"bounds": [bound("price", "lt", 75_000, "nis")]},
        },
        {"filters": {"max_price": 90_000}, "preferences": {"max_price": 74_999}},
    ),
    (
        "B031",
        "Sports car up to 120K",
        "רכב ספורט עד 120 אלף",
        {"category": "sports", "bounds": [bound("price", "le", 120_000, "nis")]},
        {"filters": {"max_price": 120_000}, "constraints": {"category": "sports"}},
    ),
    (
        "B022",
        "EV with at least 300 miles of range",
        "חשמלית עם טווח נסיעה של לפחות 300 מייל",
        {"fuel": ["electric"], "bounds": [bound("range", "ge", 300, "mi")]},
        {
            "filters": {"fuel": ["electric"]},
            "unsupported": [{"topic": "driving_range", "required": True}],
        },
    ),
    (
        "B019",
        "A Kia under $20,000",
        "קיה בפחות מ־20 אלף דולר",
        {"make": "Kia", "bounds": [bound("price", "lt", 20_000, "usd")]},
        {
            "filters": {"make": "Kia"},
            "unsupported": [{"topic": "foreign_currency", "required": True}],
        },
    ),
    (
        "B011",
        "SUV 100",
        "ג׳יפון 100",
        {"body_type": ["suv"], "ambiguity": {"kind": "bare_number", "value": 100}},
        {
            "filters": {"body_type": ["suv"]},
            "ambiguity": {"kind": "bare_number", "amount": 100, "unit": None, "thousands": False},
        },
    ),
    (
        "B013",
        "Honda 80k",
        "הונדה 80 אלף",
        {"make": "Honda", "ambiguity": {"kind": "bare_number", "value": 80, "thousands": True}},
        {
            "filters": {"make": "Honda"},
            "ambiguity": {"kind": "bare_number", "amount": 80_000, "unit": None, "thousands": True},
        },
    ),
    (
        "B012",
        "Sports car up to 300 miles",
        "רכב ספורט עד 300 מייל",
        {
            "category": "sports",
            "ambiguity": {"kind": "distance_kind", "value": 300, "unit": "mi"},
        },
        {
            "constraints": {"category": "sports"},
            "ambiguity": {"kind": "distance_kind", "amount": 300, "unit": "mi", "thousands": False},
        },
    ),
    (
        "B066",
        "Something fun to drive would be nice, as long as it's automatic",
        "חייב אוטומט, עדיף משהו שכיף לנהוג בו",
        {
            "gearbox": "automatic",
            "unsupported": [{"topic": "driving_enjoyment", "required": False}],
        },
        {
            "filters": {"gearbox": "automatic"},
            "unsupported": [{"topic": "driving_enjoyment", "required": False}],
        },
    ),
]


@pytest.mark.parametrize(("case", "english", "hebrew", "fields", "expected"), PAIRS)
def test_paired_replies_read_the_same(client, bedrock, case, english, hebrew, fields, expected):
    """048 §3, S7: the same reply in either language gives the same conditions, with no
    value dropped; each response part not expected is absent."""
    bodies = {
        language: find(client, bedrock, text, reply(language, **fields))
        for language, text in (("en", english), ("he", hebrew))
    }
    for language, body in bodies.items():
        assert body["language"] == language, case
        assert body["dropped"] == [], case
        for part in ("filters", "constraints", "preferences", "unsupported", "ambiguity"):
            assert body.get(part, {} if part == "filters" else None) == expected.get(
                part, {} if part == "filters" else None
            ), (case, part)
    assert {k: v for k, v in bodies["en"].items() if k != "language"} == {
        k: v for k, v in bodies["he"].items() if k != "language"
    }, case


def test_a_number_from_bounds_wins_over_a_direct_f1_value(client, bedrock):
    """A reply that also fills F-1's `max_price` directly (as before spec 050.2) gives the
    bound's stricter reading."""
    body = find(
        client,
        bedrock,
        "Automatic under 70K",
        reply("en", max_price=70_000, bounds=[bound("price", "lt", 70_000, "nis")]),
    )
    assert body["filters"] == {"max_price": 69_999}


def test_the_tightest_of_several_bounds_is_kept(client, bedrock):
    body = find(
        client,
        bedrock,
        "up to 90K, actually no more than 80K",
        reply(
            "en", bounds=[bound("price", "le", 90_000, "nis"), bound("price", "le", 80_000, "nis")]
        ),
    )
    assert body["filters"] == {"max_price": 80_000}


@pytest.mark.parametrize(
    ("fields", "dropped_field"),
    [
        ({"bounds": [bound("price", "around", 75_000, "nis")]}, "bounds"),
        ({"bounds": [{"field": "price", "op": "le", "value": True, "unit": "nis"}]}, "bounds"),
        ({"bounds": [bound("mileage", "le", 50_000, "nis")]}, "bounds"),
        ({"bounds": [bound("seats", "ge", -2)]}, "bounds"),
        ({"bounds": [bound("owners", "lt", 1)]}, "max_owners"),
        ({"bounds": [bound("seats", "ge", 12)]}, "min_seats"),
        ({"models": ["קורולה"]}, "models"),
        ({"exclude_makes": ["A", "B", "C", "D", "E", "F"]}, "exclude_makes"),
        ({"makes": ["x" * 41]}, "makes"),
        ({"powertrain": ["fuel_cell"]}, "powertrain"),
        ({"exclude_category": "hot_hatch"}, "exclude_category"),
        ({"unsupported": [{"topic": "horoscope", "required": True}]}, "unsupported"),
        ({"ambiguity": {"kind": "vibes"}}, "ambiguity"),
        ({"prefer": {"bounds": [bound("seats", "ge", 5)]}}, "prefer.bounds"),
        ({"prefer": {"gearbox": "cvt"}}, "prefer.gearbox"),
    ],
)
def test_invalid_values_are_dropped_and_named(client, bedrock, fields, dropped_field):
    """Spec 050.2 and FA-3: every generated value is validated and bounded; a bad one is
    dropped and named, and the call still succeeds with nothing applied for it. A dropped
    hard condition is never a wider search: it is an unsupported requirement (048 S3)."""
    body = find(client, bedrock, "a car", reply("en", gearbox="manual", **fields))
    assert body["filters"] == {"gearbox": "manual"}
    assert [entry["field"] for entry in body["dropped"]] == [dropped_field]
    assert "constraints" not in body and "preferences" not in body
    assert "ambiguity" not in body
    hard = dropped_field in ("bounds", "models", "exclude_makes", "makes", "powertrain") or (
        dropped_field in ("exclude_category", "min_seats", "max_owners", "unsupported")
    )
    expected = [{"topic": "other", "required": True}] if hard else None
    assert body.get("unsupported") == expected


def test_an_interpretation_is_remembered_with_its_conditions(client, bedrock):
    """Spec 015 amendment: a repeated request reuses the validated reading, its 050.2 parts
    included, with no second model call."""
    fields = {"bounds": [bound("mileage", "le", 300, "mi")], "exclude_makes": ["Mazda"]}
    first = find(
        client, bedrock, "Up to 300 miles on the odometer, no Mazda", reply("en", **fields)
    )
    bedrock.replies = []
    again = client.post(URL, json={"text": "Up to 300 miles on the odometer, no Mazda"}).json()
    assert again == first
    assert first["constraints"] == {"max_mileage_km": 482, "exclude_makes": ["Mazda"]}
    assert len(bedrock.message_calls) == 1


def test_prompt_states_the_new_rules(client, bedrock):
    """FA-2, spec 050.2: the prompt explains bounds, preferences, unsupported wishes and
    the one question, in both languages' wording."""
    find(client, bedrock, "a car", reply("en"))
    system = bedrock.message_calls[0]["system"]
    for phrase in ("`bounds`", "`prefer`", "`unsupported`", "`ambiguity`", "עדיף", "פחות מ"):
        assert phrase in system
