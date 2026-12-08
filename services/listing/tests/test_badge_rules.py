"""Badge rules as pure functions: spec 006a AC-6 to AC-17, NF-40, C-6, C-10.

Every scenario is a small made-up fact set. `fired` lists the rules that fire before the
colours are combined; `evaluate` gives the stored result.
"""

from __future__ import annotations

import ast
import dataclasses
import inspect
import json
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest
from listing import badge_rules, listing_card, trust_rank
from listing.badge_rules import (
    BADGE_RULES,
    BADGES,
    RULES,
    BadgeResult,
    Coverage,
    Document,
    Evidence,
    Fact,
    HistoryRow,
    Reason,
    RuleInputs,
    combine,
    evaluate,
)

pytestmark = pytest.mark.nodb

TODAY = date(2026, 12, 3)
UPLOADED = datetime(2026, 12, 3, 9, 0, tzinfo=UTC)
PLATE = "1234567"
VIN = "TESTVIN0000000001"

REGISTRY = {
    "lookup_outcome": "ok",
    "plate": PLATE,
    "vin": VIN,
    "model": "ZRE211L",
    "commercial_name": "COROLLA",
    "year": 2019,
    "colour": "לבן",
    "tyre_front": "205/55R16",
    "tyre_rear": "205/55R16",
    "owner_type": "private",
    "owner_count": 1,
    "last_owner_since": "2019-04",
    "first_registration": "2019-04",
    "last_test_date": "2025-05-10",
    "test_valid_until": "2026-05-09",
    "last_test_km": 80000,
    "never_tested": False,
    "flag.colour_changed": False,
    "flag.tyre_changed": False,
    "flag.structural_change": False,
    "flag.lpg_added": False,
}


def registry(**changes: object) -> list[Fact]:
    """The registry facts of an ordinary 2019 car; a change of None removes that fact."""
    values = {**REGISTRY, **changes}
    return [
        Fact(f"registry:{name}", "registry", name, value, "verified", date(2026, 12, 1))
        for name, value in values.items()
        if value is not None
    ]


def seller_mileage(km: int = 85000, on: date = TODAY) -> Fact:
    return Fact("seller:mileage", "seller", "mileage", km, "verified", on)


def document(
    document_type: str, days_old: int = 5, found: bool = True, name: str | None = None
) -> Document:
    return Document(
        name or document_type, document_type, TODAY - timedelta(days_old), found, UPLOADED
    )


def fields(doc: Document, status: str = "verified", **values: object) -> list[Fact]:
    """Document facts; a name with `__` stands for a dot (`claim__1__damage_type`)."""
    return [
        Fact(
            f"{doc.id}:{name}",
            "document",
            name.replace("__", "."),
            value,
            status,
            doc.issue_date,
            doc.id,
        )
        for name, value in values.items()
    ]


def licence(days_old: int = 5, **values: object) -> tuple[Document, list[Fact]]:
    doc = document("vehicle_licence", days_old)
    return doc, fields(doc, **values)


MATCHING_LICENCE = {
    "plate": "12-345-67",
    "vin": "testvin-0000000001",
    "model": "corolla",
    "year": 2019,
    "validity_date": "2026-05-09",
}


def claims(days_old: int = 5, found: bool = True, **values: object) -> tuple[Document, list[Fact]]:
    doc = document("claims_report", days_old, found)
    return doc, fields(doc, **values)


def scanned(evidence: tuple[Document, list[Fact]]) -> tuple[Document, list[Fact]]:
    """The same document, read from a scan or photo (spec 006b RD-2)."""
    doc, doc_facts = evidence
    return replace(doc, read_method="image"), doc_facts


GOOD_INSPECTION = {
    "plate": PLATE,
    "vin": VIN,
    "odometer": 84000,
    "station_licence_number": "0451",
    "finding__engine": "ok",
    "finding__gearbox": "ok",
    "finding__brakes": "ok",
    "finding__suspension": "ok",
    "finding__chassis_body": "ok",
    "finding__airbags": "ok",
}
LICENSED = frozenset({"451"})


def inspection(
    days_old: int = 5, found: bool = True, **changes: object
) -> tuple[Document, list[Fact]]:
    doc = document("inspection_report", days_old, found)
    values = {k: v for k, v in {**GOOD_INSPECTION, **changes}.items() if v is not None}
    return doc, fields(doc, **values)


def invoice(days_old: int = 30, **values: object) -> tuple[Document, list[Fact]]:
    doc = document("garage_invoice", days_old)
    return doc, fields(doc, **values)


# A car in its first three years: the registry holds no reading (G-7.d).
NEVER_TESTED = registry(last_test_km=None, last_test_date=None, never_tested=True)


def odometer_photo(
    km: int, uploaded_at: datetime = UPLOADED, name: str = "photo"
) -> tuple[Document, list[Fact]]:
    """A dashboard photo, dated by its upload day (B-3)."""
    doc = Document(name, "odometer_photo", uploaded_at.date(), False, uploaded_at)
    return doc, fields(doc, odometer=km)


def scenario(
    *documents: tuple[Document, list[Fact]],
    facts: list[Fact] | None = None,
    history: tuple[HistoryRow, ...] = (),
    licensed: frozenset[str] = LICENSED,
    today: date = TODAY,
) -> RuleInputs:
    base = facts if facts is not None else [*registry(), seller_mileage()]
    document_facts = [fact for _doc, doc_facts in documents for fact in doc_facts]
    return RuleInputs(
        facts=tuple(base + document_facts),
        documents=tuple(doc for doc, _facts in documents),
        history=history,
        licensed_stations=licensed,
        today=today,
    )


def fired(inputs: RuleInputs) -> set[str]:
    evidence = Evidence(inputs)
    return {reason.rule_id for badge in BADGES for reason in BADGE_RULES[badge](evidence)}


def badge(inputs: RuleInputs, name: str) -> BadgeResult:
    return next(b for b in evaluate(inputs).badges if b.badge == name)


# ---------- AC-6: every rule fires on its minimal fact set, and not without it ----------

# rule id, the colour the spec gives it, inputs where it fires, inputs where it does not.
RULE_CASES = [
    (
        "identity.colour_mismatch",
        "red",
        scenario(licence(colour="אדום")),
        scenario(licence(colour=" לבן ")),
    ),
    (
        "identity.photo_colour_mismatch",
        "yellow",
        replace(scenario(licence()), photo_colour_mismatch=True),
        scenario(licence()),
    ),
    (
        "identity.ownership_date_mismatch",
        "red",
        scenario(licence(ownership_date="2021-03-01")),
        scenario(licence(ownership_date="2019-04-15")),
    ),
    ("identity.no_licence", "yellow", scenario(), scenario(licence())),
    (
        "identity.personal_import",
        "yellow",
        scenario(facts=registry(lookup_outcome="ok_personal_import")),
        scenario(),
    ),
    (
        "identity.mismatch_explained",
        "yellow",
        scenario(licence(colour="אדום"), facts=registry(**{"flag.colour_changed": True})),
        scenario(licence(colour="לבן"), facts=registry(**{"flag.colour_changed": True})),
    ),
    (
        "identity.licence_matches",
        "green",
        scenario(licence(**MATCHING_LICENCE)),
        scenario(licence(**{**MATCHING_LICENCE, "validity_date": "2027-05-09"})),
    ),
    (
        "history.mileage_rollback",
        "red",
        scenario(facts=[*registry(), seller_mileage(70000)]),
        scenario(facts=[*registry(), seller_mileage(90000)]),
    ),
    (
        "history.total_loss_or_theft",
        "red",
        scenario(claims(claims_count=1, claim__1__damage_type="total_loss")),
        scenario(claims(claims_count=1, claim__1__damage_type="partial")),
    ),
    (
        "history.safety_recall_open",
        "red",
        scenario(facts=registry(**{"recall.77": "safety_defect"})),
        scenario(facts=registry(**{"recall.77": "service_campaign"})),
    ),
    (
        "history.commercial_origin",
        "yellow",
        scenario(facts=registry(original_use="driving_school")),
        scenario(facts=registry(original_use="personal_import_used")),
    ),
    (
        "history.owner_is_business",
        "yellow",
        scenario(facts=registry(owner_type="company")),
        scenario(facts=registry(owner_type="leasing")),
    ),
    (
        "history.structure_or_lpg",
        "yellow",
        scenario(facts=registry(**{"flag.lpg_added": True})),
        scenario(),
    ),
    (
        "history.partial_claims",
        "yellow",
        scenario(claims(claims_count=1, claim__1__damage_type="partial")),
        scenario(claims(claims_count=0)),
    ),
    ("history.no_claims_report", "yellow", scenario(), scenario(claims(claims_count=0))),
    (
        "history.document_expired",
        "yellow",
        scenario(claims(days_old=31, claims_count=0)),
        scenario(claims(days_old=30, claims_count=0)),
    ),
    (
        "history.report_not_original",
        "yellow",
        scenario(scanned(claims(claims_count=0))),
        scenario(claims(claims_count=0)),
    ),
    (
        "history.mileage_photo_mismatch",
        "yellow",
        scenario(odometer_photo(80000), facts=[*NEVER_TESTED, seller_mileage(20000)]),
        scenario(odometer_photo(20500), facts=[*NEVER_TESTED, seller_mileage(20000)]),
    ),
    (
        "history.mileage_unverified",
        "yellow",
        scenario(facts=[*NEVER_TESTED, seller_mileage(20000)]),
        scenario(odometer_photo(20500), facts=[*NEVER_TESTED, seller_mileage(20000)]),
    ),
    (
        "history.clean",
        "green",
        scenario(claims(claims_count=0)),
        scenario(claims()),
    ),
    (
        "history.service_recall_open",
        "info",
        scenario(facts=registry(**{"recall.78": "service_campaign"})),
        scenario(),
    ),
    (
        "history.nothing_to_judge",
        "grey",
        scenario(facts=registry(first_registration="2015-03")),
        scenario(invoice(odometer=60000), facts=registry(first_registration="2015-03")),
    ),
    (
        "condition.safety_fault",
        "red",
        scenario(inspection(finding__gearbox="fault")),
        scenario(inspection(finding__gearbox="minor")),
    ),
    (
        "condition.inspection_expired",
        "yellow",
        scenario(inspection(days_old=91)),
        scenario(inspection(days_old=90)),
    ),
    (
        "condition.minor_findings",
        "yellow",
        scenario(inspection(finding__brakes="fault")),
        scenario(inspection()),
    ),
    ("condition.invoices_only", "yellow", scenario(invoice(odometer=82000)), scenario()),
    (
        "condition.station_not_licensed",
        "yellow",
        scenario(inspection(station_licence_number="999")),
        scenario(inspection()),
    ),
    (
        "condition.inspection_mismatch",
        "yellow",
        scenario(inspection(vin="OTHERVIN000000001")),
        scenario(inspection()),
    ),
    (
        "condition.inspection_ok",
        "green",
        scenario(inspection()),
        scenario(inspection(odometer=None)),
    ),
    ("condition.no_evidence", "grey", scenario(), scenario(invoice(odometer=82000))),
]


def test_ac6_every_rule_in_the_spec_table_has_a_case():
    """AC-6 / NF-40: the cases cover every rule id except the `unconfirmed` fallbacks."""
    spec_rules = {rule for rule in RULES if not rule.endswith(".unconfirmed")}
    assert {case[0] for case in RULE_CASES} == spec_rules


@pytest.mark.parametrize(
    ("rule_id", "colour", "with_facts", "without_facts"),
    RULE_CASES,
    ids=[case[0] for case in RULE_CASES],
)
def test_ac6_rule_fires_on_its_minimal_facts_and_not_without(
    rule_id, colour, with_facts, without_facts
):
    """AC-6 / NF-40: the rule fires with its facts, gives the stated colour, and does not
    fire without them."""
    assert RULES[rule_id] == colour
    assert rule_id in fired(with_facts)
    assert rule_id not in fired(without_facts)


@pytest.mark.parametrize("outcome", ["ok", "ok_personal_import"])
def test_nf40_both_lookup_outcomes_give_three_badges(outcome):
    """NF-40: both listable lookup outcomes are evaluated; Identity is never grey."""
    result = evaluate(scenario(facts=[*registry(lookup_outcome=outcome), seller_mileage()]))
    assert [b.badge for b in result.badges] == list(BADGES)
    identity = result.badges[0]
    assert identity.colour == "yellow"
    expected = {"identity.no_licence"} | (
        {"identity.personal_import"} if outcome == "ok_personal_import" else set()
    )
    assert {r.rule_id for r in identity.reasons} == expected


# ---------- AC-7: red needs a fact (C-6) ----------

RED_CASES = [
    ("identity.colour_mismatch", scenario(licence(colour="אדום"))),
    ("identity.ownership_date_mismatch", scenario(licence(ownership_date="2021-03-01"))),
    ("history.mileage_rollback", scenario(facts=[*registry(), seller_mileage(70000)])),
    (
        "history.total_loss_or_theft",
        scenario(claims(claims_count=1, claim__1__damage_type="theft")),
    ),
    ("history.safety_recall_open", scenario(facts=registry(**{"recall.77": "safety_defect"}))),
    ("condition.safety_fault", scenario(inspection(finding__airbags="fault"))),
]


def _red_inputs() -> list[tuple[str, RuleInputs, str]]:
    """Every red case with each of the facts its reason used removed in turn."""
    cases = []
    for rule_id, inputs in RED_CASES:
        evidence = Evidence(inputs)
        badge_name = rule_id.split(".")[0]
        reason = next(r for r in BADGE_RULES[badge_name](evidence) if r.rule_id == rule_id)
        assert reason.fact_ids, rule_id
        for fact_id in reason.fact_ids:
            facts = tuple(f for f in inputs.facts if f.id != fact_id)
            cases.append((rule_id, replace(inputs, facts=facts), fact_id))
    return cases


@pytest.mark.parametrize(
    ("rule_id", "inputs", "removed"),
    _red_inputs(),
    ids=[f"{rule}-without-{fact}" for rule, _inputs, fact in _red_inputs()],
)
def test_ac7_red_rule_without_one_of_its_facts_is_not_red(rule_id, inputs, removed):
    """AC-7 / C-6 / B-1: with any one input fact missing, the badge is not red."""
    assert badge(inputs, rule_id.split(".")[0]).colour != "red"


def test_ac7_red_rules_all_have_a_case():
    assert {rule for rule, _ in RED_CASES} == {r for r, c in RULES.items() if c == "red"}


# ---------- AC-8: unverified facts fire nothing (E-4) ----------


def test_ac8_unverified_fault_is_as_if_absent():
    """AC-8: an inspection `fault` stored unverified leaves Condition as if it were absent."""
    doc, verified = inspection()
    without_engine = [f for f in verified if f.name != "finding.engine"]
    unverified_fault = fields(doc, "unverified", finding__engine="fault")
    with_unverified = badge(scenario((doc, without_engine + unverified_fault)), "condition")
    absent = badge(scenario((doc, without_engine)), "condition")
    assert with_unverified == absent
    assert with_unverified.colour != "red"


# ---------- AC-9 and AC-10: the mileage timeline (C-7, C-8) ----------


def test_ac9_rollback_names_both_readings():
    """AC-9: registry 80,000 in 2024, invoice 95,000 in 2025, seller 90,000 today."""
    invoice_doc = Document("invoice", "garage_invoice", date(2025, 6, 1), True, UPLOADED)
    inputs = scenario(
        (invoice_doc, fields(invoice_doc, odometer=95000)),
        facts=[*registry(last_test_date="2024-05-10"), seller_mileage(90000)],
    )
    reason = next(
        r for r in badge(inputs, "history").reasons if r.rule_id == "history.mileage_rollback"
    )
    assert reason.params["higher"] == {
        "km": 95000,
        "date": "2025-06-01",
        "source": "document",
        "document_id": "invoice",
        "document_type": "garage_invoice",
    }
    assert reason.params["lower"] == {"km": 90000, "date": TODAY.isoformat(), "source": "seller"}
    assert set(reason.fact_ids) == {"invoice:odometer", "seller:mileage"}


def test_ac9_rising_readings_do_not_fire():
    """AC-9: readings in rising order do not fire the rollback."""
    invoice_doc = Document("invoice", "garage_invoice", date(2025, 6, 1), True, UPLOADED)
    inputs = scenario(
        (invoice_doc, fields(invoice_doc, odometer=85000)),
        facts=[*registry(last_test_date="2024-05-10"), seller_mileage(90000)],
    )
    assert "history.mileage_rollback" not in fired(inputs)


def test_ac9_registry_history_row_with_a_higher_reading_fires():
    """AC-9: an earlier registry reading above the current one is a rollback."""
    history = (
        HistoryRow("last_test_km", "120000", date(2024, 5, 20)),
        HistoryRow("last_test_date", "2024-05-12", date(2024, 5, 20)),
    )
    inputs = scenario(history=history)
    reason = next(
        r for r in badge(inputs, "history").reasons if r.rule_id == "history.mileage_rollback"
    )
    assert reason.params["higher"] == {
        "km": 120000,
        "date": "2024-05-12",
        "source": "registry_history",
    }
    assert reason.params["lower"]["source"] == "registry"


def test_ac9_same_day_readings_never_fire():
    """B-3: two readings on the same date are never compared."""
    invoice_doc = Document("invoice", "garage_invoice", TODAY, True, UPLOADED)
    inputs = scenario((invoice_doc, fields(invoice_doc, odometer=99000)))
    assert "history.mileage_rollback" not in fired(inputs)


def test_ac10_never_tested_car_is_seller_reported_until_an_invoice_confirms_it():
    """AC-10 / C-8: no registry reading gives `seller_reported`; a dated invoice reading
    that fits gives `confirmed_by_document`."""
    facts = [*registry(last_test_km=None, never_tested=True), seller_mileage(30000)]
    assert evaluate(scenario(facts=facts)).mileage_label == "seller_reported"
    confirmed = scenario(invoice(days_old=60, odometer=25000), facts=facts)
    assert evaluate(confirmed).mileage_label == "confirmed_by_document"
    off_timeline = scenario(invoice(days_old=60, odometer=35000), facts=facts)
    assert evaluate(off_timeline).mileage_label == "seller_reported"


def test_b4_registry_reading_gives_registry_label():
    assert evaluate(scenario()).mileage_label == "registry"


# ---------- AC-11 and AC-12: expiry (C-17, B-2) ----------


def test_ac11_claims_report_is_green_on_day_30_and_expired_on_day_31():
    """AC-11: the date is injected; day 30 still counts, day 31 does not."""
    doc = Document("claims", "claims_report", date(2026, 11, 1), True, UPLOADED)
    report = (doc, fields(doc, claims_count=0))
    day_30 = badge(scenario(report, today=date(2026, 12, 1)), "history")
    day_31 = badge(scenario(report, today=date(2026, 12, 2)), "history")
    assert (day_30.colour, [r.rule_id for r in day_30.reasons]) == ("green", ["history.clean"])
    assert day_31.colour == "yellow"
    assert "history.document_expired" in {r.rule_id for r in day_31.reasons}


def test_ac11_inspection_is_green_on_day_90_and_expired_on_day_91():
    doc_90, facts_90 = inspection(days_old=90)
    doc_91, facts_91 = inspection(days_old=91)
    assert badge(scenario((doc_90, facts_90)), "condition").colour == "green"
    day_91 = badge(scenario((doc_91, facts_91)), "condition")
    assert day_91.colour == "yellow"
    assert "condition.inspection_expired" in {r.rule_id for r in day_91.reasons}


def test_ac12_claims_report_without_issue_date_never_gives_green():
    """AC-12 / B-2: a report whose issue date was not found counts as expired from the start."""
    inputs = scenario(claims(days_old=0, found=False, claims_count=0))
    history = badge(inputs, "history")
    assert history.colour == "yellow"
    assert "history.document_expired" in {r.rule_id for r in history.reasons}


def test_b2_adverse_finding_in_an_old_report_is_still_red():
    """An expired report's total loss is still a fact: red, not hidden by its age."""
    inputs = scenario(claims(days_old=200, claims_count=1, claim__1__damage_type="total_loss"))
    assert badge(inputs, "history").colour == "red"


# ---------- AC-13: colour precedence ----------


def test_ac13_red_wins_and_keeps_only_its_reasons_and_informational_ones():
    """AC-13: one red, one yellow, the green History rule and an informational one."""
    fired_reasons = [
        Reason("history.total_loss_or_theft", {}, ("a",)),
        Reason("history.no_claims_report", {}, ()),
        Reason("history.clean", {}, ("b",)),
        Reason("history.service_recall_open", {}, ("c",)),
    ]
    colour, reasons = combine("history", fired_reasons)
    assert colour == "red"
    assert [r.rule_id for r in reasons] == [
        "history.total_loss_or_theft",
        "history.service_recall_open",
    ]


def test_ac13_identity_red_yellow_and_green_together_is_red():
    """The same precedence on a real fact set: personal import (yellow), a colour
    contradiction (red) and a matching licence (green)."""
    inputs = scenario(
        licence(**MATCHING_LICENCE, colour="אדום"),
        facts=[*registry(lookup_outcome="ok_personal_import"), seller_mileage()],
    )
    assert {
        "identity.personal_import",
        "identity.colour_mismatch",
        "identity.licence_matches",
    } <= fired(inputs)
    identity = badge(inputs, "identity")
    assert identity.colour == "red"
    assert [r.rule_id for r in identity.reasons] == ["identity.colour_mismatch"]


@pytest.mark.parametrize(
    ("licence_colour", "registry_colour"),
    [
        ("לבן", "שנהב לבן"),
        ("שנהב לבן", "לבן"),
        ("  PEARL   WHITE ", "שנהב לבן"),
        ("לבן פנינה", "ivory white"),
        ("ivory white", "שנהב לבן"),
        ("אדום", "אדום בהיר"),
        ("light red", "red"),
        ("אדום בהיר", "light red metallic"),
        ("dark gray metallic", "אפור כהה מטלי"),
        ("אפור", "אפור מטל"),
        ("silver", "כסוף כהה מטלי"),
        ("blue", "תכלת מטאלי"),
        ("שחור", "שחור פנינה"),
        ("  Custom Paint  ", "custom paint"),
    ],
)
@pytest.mark.parametrize("change_flag", [False, True])
def test_028_vc1_equivalent_paint_colours_agree(
    licence_colour: str, registry_colour: str, change_flag: bool
) -> None:
    inputs = scenario(
        licence(**MATCHING_LICENCE, colour=licence_colour),
        facts=registry(colour=registry_colour, **{"flag.colour_changed": change_flag}),
    )
    identity = badge(inputs, "identity")
    assert identity.colour == "green"
    assert [r.rule_id for r in identity.reasons] == ["identity.licence_matches"]


@pytest.mark.parametrize(
    ("licence_colour", "registry_colour"),
    [
        ("אדום מטל", "שנהב לבן"),
        ("אדום כהה", "אדום בהיר"),
        ("light red", "dark red"),
        ("light gray metallic", "אפור כהה מטלי"),
        ("רב גווני", "לבן"),
        ("multicolour", "white"),
        ("לבן", "לבן ושחור"),
        ("לבן", "לא ידוע"),
        ("white", "white custom metallic"),
        ("white", "whitewash"),
        ("אפור", "אפור כחול מטלי"),
        ("silver", "gray metallic"),
    ],
)
def test_028_vc2_distinct_or_unrecognized_paint_still_differs(
    licence_colour: str, registry_colour: str
) -> None:
    inputs = scenario(licence(colour=licence_colour), facts=registry(colour=registry_colour))
    identity = badge(inputs, "identity")
    assert identity.colour == "red"
    assert [r.rule_id for r in identity.reasons] == ["identity.colour_mismatch"]


@pytest.mark.parametrize(
    ("change_flag", "expected_colour", "reason_id"),
    [
        (False, "red", "identity.colour_mismatch"),
        (True, "yellow", "identity.mismatch_explained"),
        (None, "green", "identity.licence_matches"),
    ],
)
def test_028_vc2_vc3_colour_difference_keeps_flag_semantics_and_raw_evidence(
    change_flag: bool | None, expected_colour: str, reason_id: str
) -> None:
    inputs = scenario(
        licence(**MATCHING_LICENCE, colour="  Red Metallic "),
        facts=registry(colour="שנהב לבן", **{"flag.colour_changed": change_flag}),
    )
    identity = badge(inputs, "identity")
    assert identity.colour == expected_colour
    (reason,) = identity.reasons
    assert reason.rule_id == reason_id
    if change_flag is not None:
        assert reason.params == {
            "field": "colour",
            "licence": "  Red Metallic ",
            "registry": "שנהב לבן",
        }
        assert reason.fact_ids == (
            "vehicle_licence:colour",
            "registry:colour",
            "registry:flag.colour_changed",
        )


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        ("Red", "אדום בהיר", "compatible"),
        ("אדום כהה", "light red", "conflict"),
        ("שנהב לבן", "אדום", "conflict"),
        ("רב גווני", "white", "uncertain"),
        ("unknown", "unknown", "uncertain"),
    ],
)
def test_028_vc1_vc2_paint_comparison_distinguishes_conflict_from_uncertainty(
    first: str, second: str, expected: str
) -> None:
    assert badge_rules.compare_paint_colours(first, second) == expected
    assert badge_rules.compare_paint_colours(second, first) == expected


def test_grey_only_when_nothing_else_fires():
    """A pre-2017 car with a registry reading and no documents is grey; with a business
    owner it is yellow."""
    old = registry(first_registration="2014-01", owner_count=0)
    assert badge(scenario(facts=old), "history").colour == "grey"
    dealer = registry(first_registration="2014-01", owner_type="dealer")
    assert badge(scenario(facts=dealer), "history").colour == "yellow"


def test_c9_badge_with_no_colour_rule_gets_the_unconfirmed_reason():
    """C-9: a licence that confirms only the plate leaves Identity yellow with a reason."""
    identity = badge(scenario(licence(plate=PLATE)), "identity")
    assert identity.colour == "yellow"
    assert [r.rule_id for r in identity.reasons] == ["identity.unconfirmed"]


def test_c9_every_evaluated_badge_has_a_reason():
    for _rule, _colour, with_facts, without_facts in RULE_CASES:
        for inputs in (with_facts, without_facts):
            assert all(b.reasons for b in evaluate(inputs).badges)


# ---------- AC-15: coverage and nudges (C-12, C-13) ----------


def test_018_ac2_history_coverage_is_registry_and_claims_report():
    """Spec 018 AC-2: History's sources are the registry and the claims report only."""
    assert badge(scenario(claims(claims_count=0)), "history").coverage == Coverage(2, 2, ())
    registry_only = badge(scenario(), "history")
    assert registry_only.coverage == Coverage(1, 2, ("claims_report",))


def test_018_ac2_no_rule_mentions_a_pledge():
    assert [rule_id for rule_id in RULES if "pledge" in rule_id] == []


def test_ac15_nudges_name_the_missing_document_and_green_has_none():
    """AC-15: a yellow History with no claims report is nudged towards one."""
    history = badge(scenario(), "history")
    assert history.colour == "yellow"
    assert "claims_report" in history.nudges
    green = badge(scenario(claims(claims_count=0)), "history")
    assert green.colour == "green"
    assert green.nudges == ()


def test_c13_expired_document_is_nudged_again():
    condition = badge(scenario(inspection(days_old=120)), "condition")
    assert condition.nudges == ("inspection_report",)


def test_c12_identity_and_condition_coverage():
    result = evaluate(scenario(licence(**MATCHING_LICENCE), invoice(odometer=82000)))
    by_name = {b.badge: b for b in result.badges}
    assert by_name["identity"].coverage == Coverage(2, 2, ())
    assert by_name["condition"].coverage == Coverage(1, 2, ("inspection_report",))


# ---------- AC-16: the rules cannot reach a model, a database or the network (C-10) ----------


def test_ac16_rules_module_imports_no_io():
    """AC-16 / C-10 / B-8: no boto3, httpx, SQLAlchemy or the settings module."""
    tree = ast.parse(inspect.getsource(badge_rules))
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            imported.add(node.module or "")
    forbidden = ("boto3", "botocore", "httpx", "sqlalchemy", "listing.settings", "listing.db")
    assert not [name for name in imported if name.startswith(forbidden)]
    assert not [name for name in imported if name.startswith("listing.")]


# ---------- AC-17: trust rank (C-16) ----------


def _badges(*colours: str, present: int = 3) -> list[BadgeResult]:
    per_badge = [present // 3 + (1 if i < present % 3 else 0) for i in range(3)]
    return [
        BadgeResult(name, colour, (Reason(f"{name}.unconfirmed", {}, ()),), Coverage(n, 3, ()), ())
        for name, colour, n in zip(BADGES, colours, per_badge, strict=True)
    ]


def test_ac17_rank_order():
    """AC-17: C, D, E, A, B."""
    keys = {
        "A": trust_rank.rank_key(_badges("grey", "grey", "grey", present=1), None),
        "B": trust_rank.rank_key(_badges("green", "yellow", "red", present=7), date(2026, 12, 1)),
        "C": trust_rank.rank_key(_badges("green", "green", "yellow"), date(2026, 1, 1)),
        "D": trust_rank.rank_key(_badges("green", "yellow", "yellow"), date(2026, 11, 2)),
        "E": trust_rank.rank_key(_badges("green", "yellow", "yellow"), date(2026, 11, 1)),
    }
    assert sorted(keys, key=keys.get, reverse=True) == ["C", "D", "E", "A", "B"]


def test_t1_coverage_breaks_a_tie_in_greens():
    newer = trust_rank.rank_key(_badges("green", "yellow", "yellow", present=3), date(2026, 12, 1))
    more_coverage = trust_rank.rank_key(_badges("green", "yellow", "yellow", present=4), None)
    assert more_coverage > newer


def test_t1_rank_key_fits_the_integer_column():
    best = trust_rank.rank_key(_badges("green", "green", "green", present=7), date(2240, 1, 1))
    assert best < 2**31


# ---------- K-2: every rule and colour has a label in both catalogues ----------


@pytest.mark.parametrize("locale", listing_card.LOCALES)
def test_k2_catalogue_labels_every_rule_and_colour(locale):
    """K-2: `badge_rules.<rule_id>` and `badge_colours.<colour>` exist, and nothing else."""
    catalogue = json.loads((listing_card.MESSAGES_DIR / f"{locale}.json").read_text("utf-8"))
    assert set(catalogue) == {"badge_rules", "badge_colours"}
    assert set(catalogue["badge_colours"]) == {"green", "yellow", "red", "grey"}
    labelled = {
        f"{badge_name}.{rule}"
        for badge_name, rules in catalogue["badge_rules"].items()
        for rule in rules
    }
    assert labelled == set(RULES)
    for rule_id in RULES:
        assert listing_card.label(locale, f"badge_rules.{rule_id}").strip()


# ---------- AC-24 and AC-25 (spec 006a review) ----------

LAST_YEAR_REGISTRY = [
    *registry(last_test_km=90000, last_test_date="2025-11-20"),
    seller_mileage(95000),
]


def test_ac24_undated_invoice_is_off_the_timeline_and_fires_no_rollback():
    """AC-24 / B-3 / C-6: an invoice whose issue date was not found, dated by its upload
    day, would sit after the newer registry reading; it is left out instead."""
    undated = Document("invoice", "garage_invoice", TODAY, False, UPLOADED)
    inputs = scenario((undated, fields(undated, odometer=60000)), facts=LAST_YEAR_REGISTRY)
    assert "history.mileage_rollback" not in fired(inputs)
    assert all(r.document is None for r in Evidence(inputs).readings)


def test_ac24_dated_older_invoice_is_on_the_timeline_and_fires_nothing():
    """AC-24: the same invoice with its date found, before the registry reading."""
    dated = Document("invoice", "garage_invoice", date(2023, 3, 1), True, UPLOADED)
    inputs = scenario((dated, fields(dated, odometer=60000)), facts=LAST_YEAR_REGISTRY)
    assert "history.mileage_rollback" not in fired(inputs)
    assert [r.km for r in Evidence(inputs).readings if r.document is not None] == [60000]


def test_ac24_undated_inspection_never_gives_condition_green():
    """AC-24: an inspection with no issue date found cannot give Condition green."""
    condition = badge(scenario(inspection(days_old=0, found=False)), "condition")
    assert condition.colour != "green"
    assert "condition.inspection_ok" not in {r.rule_id for r in condition.reasons}


def test_b3_undated_odometer_photo_stays_on_the_timeline():
    """B-3: an odometer photo is dated by its upload day."""
    photo = Document("photo", "odometer_photo", TODAY, False, UPLOADED)
    inputs = scenario((photo, fields(photo, odometer=70000)))
    assert "history.mileage_rollback" in fired(inputs)


def test_ac25_licence_without_model_gives_identity_unconfirmed():
    """AC-25: a read licence with no model field: Identity yellow, `identity.unconfirmed`."""
    without_model = {k: v for k, v in MATCHING_LICENCE.items() if k != "model"}
    identity = badge(scenario(licence(**without_model)), "identity")
    assert identity.colour == "yellow"
    assert [r.rule_id for r in identity.reasons] == ["identity.unconfirmed"]


def test_ac25_pre_2017_car_without_documents_is_grey_with_nothing_to_judge_alone():
    """AC-25: History grey with `history.nothing_to_judge` as its only reason. The registry
    holds a reading, so the mileage is not the seller's word only (spec 022 MU-3)."""
    old = registry(first_registration="2014-01", owner_count=0)
    history = badge(scenario(facts=old), "history")
    assert history.colour == "grey"
    assert [r.rule_id for r in history.reasons] == ["history.nothing_to_judge"]


# ---------- spec 016a AC-3: a scanned claims report gives at most yellow (C-18) ----------

CLEAN_CLAIMS = {"claims_count": 0}


def _as_read(
    evidence: tuple[Document, list[Fact]], read_method: str
) -> tuple[Document, list[Fact]]:
    return scanned(evidence) if read_method == "image" else evidence


def _rule_ids(result: BadgeResult) -> list[str]:
    return [reason.rule_id for reason in result.reasons]


@pytest.mark.parametrize("read_method", ["text", "image"])
def test_016_ac3_clean_claims_report_is_green_only_as_the_original(read_method):
    """AC-3 / OR-1 / OR-2: read as `text`, green; read as `image`, yellow with
    `history.report_not_original` naming the document type, and a nudge for the report."""
    history = badge(scenario(_as_read(claims(**CLEAN_CLAIMS), read_method)), "history")
    if read_method == "text":
        assert (history.colour, _rule_ids(history)) == ("green", ["history.clean"])
        assert history.nudges == ()
        return
    assert (history.colour, _rule_ids(history)) == ("yellow", ["history.report_not_original"])
    assert history.reasons[0].params["document_type"] == "claims_report"
    assert "claims_report" in history.nudges


@pytest.mark.parametrize("read_method", ["text", "image"])
def test_016_ac3_a_report_showing_a_problem_stays_red_scanned_or_not(read_method):
    """AC-3 / OR-1: red stays red; a scan can still show a problem."""
    report = claims(claims_count=1, claim__1__damage_type="total_loss")
    history = badge(scenario(_as_read(report, read_method)), "history")
    assert history.colour == "red"
    assert "history.total_loss_or_theft" in _rule_ids(history)
    assert "history.report_not_original" not in _rule_ids(history)


@pytest.mark.parametrize("read_method", ["text", "image"])
def test_016_or2_a_scanned_inspection_report_is_not_capped(read_method):
    """OR-2: the cap is for claims reports only; a scanned inspection still gives
    Condition green."""
    condition = badge(scenario(_as_read(inspection(), read_method)), "condition")
    assert condition.colour == "green"


# ---------- spec 016a AC-4 / MS-2: the rules never see the model statistics ----------


def test_016_ms2_rules_neither_import_nor_receive_model_stats():
    """MS-2 / C-19: statistics about the model never change a colour."""
    source = inspect.getsource(badge_rules).lower()
    assert "model_stats" not in source
    assert "modelstats" not in source
    received = {field.name for field in dataclasses.fields(RuleInputs)}
    assert received == {
        "facts",
        "documents",
        "history",
        "licensed_stations",
        "today",
        "photo_colour_mismatch",
    }


# ---------- spec 019: typed mileage against the dashboard photo (MM-1 to MM-6) ----------


def typed(km: int) -> list[Fact]:
    """A never-tested car whose seller typed `km`, so no registry reading is in the way."""
    return [*NEVER_TESTED, seller_mileage(km)]


def test_019_ac17_photo_far_from_the_typed_mileage_keeps_history_yellow():
    """AC-17 / MM-1 / MM-4: both numbers in the reason, and a new photo is the nudge."""
    history = badge(scenario(odometer_photo(80000), facts=typed(20000)), "history")
    assert history.colour == "yellow"
    [reason] = [r for r in history.reasons if r.rule_id == "history.mileage_photo_mismatch"]
    assert reason.params == {"typed_km": 20000, "photo_km": 80000}
    assert set(reason.fact_ids) == {"seller:mileage", "photo:odometer"}
    assert "odometer_photo" in history.nudges


def test_019_ac17_clean_claims_report_does_not_make_it_green():
    """AC-17 / MM-2: the same car with a clean, valid claims report is green with a photo
    that agrees and yellow with one that disagrees."""
    clean_report = claims(claims_count=0)
    agreeing = scenario(clean_report, odometer_photo(20000), facts=typed(20000))
    assert badge(agreeing, "history").colour == "green"
    history = badge(scenario(clean_report, odometer_photo(80000), facts=typed(20000)), "history")
    assert history.colour == "yellow"
    assert [r.rule_id for r in history.reasons] == ["history.mileage_photo_mismatch"]


@pytest.mark.parametrize(
    ("typed_km", "photo_km", "fires"),
    [(31000, 31900, False), (31000, 32001, True), (31000, 29999, True), (31000, 30000, False)],
)
def test_019_ac18_more_than_1000_km_either_way_fires(typed_km, photo_km, fires):
    """AC-18 / MM-1: 1,000 km either way is within tolerance; one more is not."""
    inputs = scenario(odometer_photo(photo_km), facts=typed(typed_km))
    assert ("history.mileage_photo_mismatch" in fired(inputs)) is fires


def test_019_ac19_the_newest_uploaded_photo_is_compared():
    """AC-19 / MM-1: an older photo that disagrees does not count once a newer one agrees,
    and the other way round."""
    earlier = UPLOADED - timedelta(hours=2)
    older_off = odometer_photo(80000, earlier, name="older")
    newer_ok = odometer_photo(31200, UPLOADED, name="newer")
    assert "history.mileage_photo_mismatch" not in fired(
        scenario(older_off, newer_ok, facts=typed(31000))
    )
    older_ok = odometer_photo(31200, earlier, name="older")
    newer_off = odometer_photo(80000, UPLOADED, name="newer")
    assert "history.mileage_photo_mismatch" in fired(
        scenario(older_ok, newer_off, facts=typed(31000))
    )


def test_019_mm1_unverified_photo_reading_is_not_compared():
    """MM-1 / E-4: only a verified reading counts."""
    doc, _ = odometer_photo(80000)
    inputs = scenario((doc, fields(doc, "unverified", odometer=80000)), facts=typed(20000))
    assert "history.mileage_photo_mismatch" not in fired(inputs)


def test_019_ac20_red_history_reason_still_wins():
    """AC-20 / MM-2: red wins over the mismatch, as over every yellow rule (006a combine)."""
    recall = Fact("registry:recall.77", "registry", "recall.77", "safety_defect", "verified", TODAY)
    inputs = scenario(odometer_photo(80000), facts=[*typed(20000), recall])
    assert "history.mileage_photo_mismatch" in fired(inputs)
    history = badge(inputs, "history")
    assert history.colour == "red"
    assert "history.safety_recall_open" in {r.rule_id for r in history.reasons}


def test_019_mm3_applies_to_a_tested_car_too():
    """MM-3: a car with a registry reading is compared as well."""
    inputs = scenario(odometer_photo(99000), facts=[*registry(), seller_mileage(85000)])
    assert "history.mileage_photo_mismatch" in fired(inputs)


def test_019_mm6_invoice_reading_is_not_compared():
    """MM-6: an invoice reading is older than the listing; only the timeline judges it."""
    inputs = scenario(invoice(odometer=15000), facts=typed(20000))
    assert "history.mileage_photo_mismatch" not in fired(inputs)


def test_019_mm5_card_text_names_both_numbers_in_both_languages():
    """MM-5 / K-1: the listing card fills the reason's numbers into both sentences."""
    result = evaluate(scenario(odometer_photo(80000), facts=typed(20000)))
    card = listing_card.render_card(
        listing_card.CardInputs(
            car={},
            seats=None,
            mileage=20000,
            mileage_label=result.mileage_label,
            price=100000,
            badges=result.badges,
        )
    )
    [history_line] = [line for line in card.splitlines() if line.startswith("History")]
    assert history_line.count("80000") == 2
    assert history_line.count("20000") == 2
    assert "{" not in card


# ---------- spec 022: a mileage nobody verified (MU-2 to MU-7) ----------

# A car the mileage dataset does not hold at all: first registered before 2017, no reading.
NO_MILEAGE_ROW = registry(
    first_registration="2015-03", last_test_km=None, last_test_date=None, never_tested=False
)


def history_rule_ids(inputs: RuleInputs) -> list[str]:
    return [reason.rule_id for reason in badge(inputs, "history").reasons]


def test_022_ac1_never_tested_without_documents_is_yellow_with_the_typed_mileage():
    """AC-1 / MU-2 / MU-5: the typed mileage is the reason's param and its fact."""
    result = evaluate(scenario(facts=typed(31000)))
    history = next(b for b in result.badges if b.badge == "history")
    assert history.colour == "yellow"
    [reason] = [r for r in history.reasons if r.rule_id == "history.mileage_unverified"]
    assert reason.params == {"mileage": 31000}
    assert reason.fact_ids == ("seller:mileage",)
    assert "odometer_photo" in history.nudges
    assert result.mileage_label == "seller_reported"


def test_022_ac2_verified_photo_reading_stops_the_rule():
    """AC-2 / MU-5: with a photo the mileage is still seller-reported, but not unverified."""
    inputs = scenario(odometer_photo(31200), facts=typed(31000))
    assert "history.mileage_unverified" not in fired(inputs)
    assert "odometer_photo" not in badge(inputs, "history").nudges
    assert evaluate(inputs).mileage_label == "seller_reported"


def test_022_mu2_any_document_type_with_a_verified_reading_counts():
    """MU-2: an invoice counts too, dated or not; it need not sit on the timeline."""
    dated = invoice(days_old=60, odometer=25000)
    undated_doc = Document("invoice", "garage_invoice", TODAY, False, UPLOADED)
    undated = (undated_doc, fields(undated_doc, odometer=25000))
    for document_evidence in (dated, undated):
        inputs = scenario(document_evidence, facts=typed(31000))
        assert "history.mileage_unverified" not in fired(inputs)


def test_022_ac3_unverified_reading_does_not_count():
    """AC-3 / MU-2: a reading stored unverified is as if absent. The unreadable and
    other-car outcomes never reach the rules; `test_mileage_evidence` covers them."""
    doc, _ = odometer_photo(31200)
    inputs = scenario((doc, fields(doc, "unverified", odometer=31200)), facts=typed(31000))
    assert "history.mileage_unverified" in fired(inputs)


def test_022_ac4_registry_reading_stops_the_rule():
    """AC-4 / MU-2: a tested car with no documents."""
    assert "history.mileage_unverified" not in fired(scenario())


def test_022_ac5_car_without_a_mileage_row_is_covered():
    """AC-5 / MU-3: `never_tested` is not true, yet nothing backs the typed number."""
    no_reading = registry(last_test_km=None, last_test_date=None, never_tested=False)
    assert "history.mileage_unverified" in fired(scenario(facts=[*no_reading, seller_mileage()]))


def test_022_mu3_personal_import_without_a_reading_is_covered():
    import_facts = registry(lookup_outcome="ok_personal_import", last_test_km=None)
    assert "history.mileage_unverified" in fired(scenario(facts=[*import_facts, seller_mileage()]))


def test_022_ac6_clean_claims_report_does_not_make_it_green():
    """AC-6 / MU-4: the same report gives green once a photo backs the mileage."""
    clean_report = claims(claims_count=0)
    unbacked = scenario(clean_report, facts=typed(31000))
    assert badge(unbacked, "history").colour == "yellow"
    assert history_rule_ids(unbacked) == ["history.mileage_unverified"]
    with_photo = scenario(clean_report, odometer_photo(31000), facts=typed(31000))
    assert badge(with_photo, "history").colour == "green"


def test_022_ac7_nothing_to_judge_gives_way_to_the_new_reason():
    """AC-7 / MU-4: a pre-2017 car with no reading and no documents is yellow, not grey."""
    inputs = scenario(facts=[*NO_MILEAGE_ROW, seller_mileage(150000)])
    history = badge(inputs, "history")
    assert history.colour == "yellow"
    assert history_rule_ids(inputs) == ["history.mileage_unverified"]
    assert history.reasons[0].params == {"mileage": 150000}


def test_022_ac8_red_wins_and_stores_the_red_reason_only():
    """AC-8 / MU-4 / 006a section B: the yellow reason fires but is not stored."""
    recall = Fact("registry:recall.77", "registry", "recall.77", "safety_defect", "verified", TODAY)
    inputs = scenario(facts=[*typed(31000), recall])
    assert "history.mileage_unverified" in fired(inputs)
    history = badge(inputs, "history")
    assert history.colour == "red"
    assert history_rule_ids(inputs) == ["history.safety_recall_open"]
    assert "odometer_photo" not in history.nudges


def test_022_nf6_same_facts_give_the_same_badge():
    assert evaluate(scenario(facts=typed(31000))) == evaluate(scenario(facts=typed(31000)))


def test_022_ac12_card_text_names_the_mileage_in_both_languages():
    """AC-12 / MU-7 / K-1: the listing card fills the typed mileage into both sentences."""
    result = evaluate(scenario(facts=typed(31000)))
    card = listing_card.render_card(
        listing_card.CardInputs(
            car={},
            seats=None,
            mileage=31000,
            mileage_label=result.mileage_label,
            price=100000,
            badges=result.badges,
        )
    )
    [history_line] = [line for line in card.splitlines() if line.startswith("History")]
    assert history_line.count("31000") == 2
    assert "{" not in card
