"""051a A-1 to A-7 and the 051 AC cases the evaluator decides (NF-40). Synthetic facts only."""

from __future__ import annotations

import ast
import inspect
from datetime import UTC, date, datetime
from itertools import product
from typing import Any

import pytest
from disclosure_testkit import (
    BASICS,
    FILE_ID,
    FULL_CLAIMS,
    TODAY,
    claim,
    claims_report,
    document,
    evaluate,
    garage,
    inputs,
    licence,
    odometer,
    routine,
    rule_ids,
)
from listing import (
    badge_rules,
    car_findings,
    date_intervals,
    disclosure,
    disclosure_evidence,
    disclosure_rules,
    history_events,
)
from listing.date_intervals import DateRange
from listing.disclosure import evaluate_disclosure, evaluation_date

pytestmark = pytest.mark.nodb

SERVICE = garage(routine("2026-03-01"))
COLOUR_CONFLICT = {"colour": "white", "flag.colour_changed": False}


def d(text: str) -> date:
    return date.fromisoformat(text)


# ---------- A-1: levels and colours (A5) ----------


@pytest.mark.parametrize(
    ("basics", "service", "claims", "conflict"), list(product([False, True], repeat=4))
)
def test_a1_every_group_combination_with_and_without_conflict(
    basics: bool, service: bool, claims: bool, conflict: bool
) -> None:
    documents = [licence(colour="red" if conflict else None)]
    documents += [odometer()] if basics else []
    documents += [SERVICE] if service else []
    documents += [FULL_CLAIMS] if claims else []
    registry = COLOUR_CONFLICT if conflict else {}

    seller = evaluate(*documents, registry=registry).seller

    expected_level = 1 + service + claims if basics else None
    assert seller.level == expected_level
    assert seller.colour == ("red" if conflict else "green" if basics else "grey")
    earned = [
        g for g, done in (("basics", basics), ("service", service), ("claims", claims)) if done
    ]
    assert list(seller.earned) == earned
    headline = f"seller.level_{expected_level}" if basics else "seller.basics_missing"
    assert seller.headline_code == ("seller.licence_colour_mismatch" if conflict else headline)
    assert seller.reasons, "a verdict always has a reason (C-9)"


def test_a1_a_missing_file_alone_is_never_a_conflict() -> None:
    seller = evaluate(registry=COLOUR_CONFLICT).seller
    assert (seller.colour, seller.level) == ("grey", None)
    assert rule_ids(seller.reasons)[0] == "seller.basics_missing"
    assert seller.reasons[0].params == {"licence": "missing", "odometer": "missing"}


def test_ac1_basics_turn_the_dash_into_level_one_and_car_stays_grey() -> None:
    before = evaluate()
    after = evaluate(*BASICS)
    assert (before.seller.level, before.car.colour) == (None, "grey")
    assert before.car.headline_code == "car.registry_only"
    assert (after.seller.level, after.seller.colour) == (1, "green")
    assert (after.car.colour, after.car.headline_code) == ("grey", "car.partial_history")


def test_a5_red_keeps_the_level_and_the_earned_groups() -> None:
    seller = evaluate(
        licence(colour="red"), odometer(), SERVICE, FULL_CLAIMS, registry=COLOUR_CONFLICT
    ).seller
    assert (seller.colour, seller.level, seller.earned) == (
        "red",
        3,
        ("basics", "service", "claims"),
    )
    assert rule_ids(seller.reasons) == [
        "seller.licence_colour_mismatch",
        "seller.basics_earned",
        "seller.service_earned",
        "seller.claims_earned",
    ]


def test_ownership_date_mismatch_is_a_seller_conflict_with_month_precision() -> None:
    result = evaluate(licence(ownership_date="2023-07-12"), odometer())
    assert result.seller.colour == "red"
    assert result.seller.reasons[0].params == {"licence": "2023-07-12", "registry": "2024-07"}
    assert (result.seller.coverage.ownership_since, result.seller.coverage.ownership_precision) == (
        d("2024-07-01"),
        "month",
    )
    assert ("resolve_conflict", None) in [(a.item, a.period) for a in result.actions]
    assert "car.licence_ownership_date_mismatch" not in rule_ids(result.car.reasons)


# ---------- A-2 and dates (A3) ----------


def test_a2_long_ownership_requests_three_years_and_24_months_of_service() -> None:
    owned_since_2005 = {"last_owner_since": "2005-03"}
    no_day = licence(ownership_date=None)
    result = evaluate(no_day, odometer(), registry=owned_since_2005)
    assert result.seller.coverage.requested == DateRange(d("2023-12-12"), d("2026-11-12"))
    on_the_day = evaluate(garage(routine("2024-12-12")), registry=owned_since_2005)
    day_before = evaluate(garage(routine("2024-12-11")), registry=owned_since_2005)
    assert "service" in on_the_day.seller.earned
    assert "service" not in day_before.seller.earned


@pytest.mark.parametrize(
    ("day", "months", "expected"),
    [
        ("2026-12-12", 36, "2023-12-12"),
        ("2026-12-12", 24, "2024-12-12"),
        ("2027-03-31", 1, "2027-02-28"),
        ("2028-03-31", 1, "2028-02-29"),
        ("2028-02-29", 36, "2025-02-28"),
        ("2028-02-29", 24, "2026-02-28"),
        ("2028-02-29", 48, "2024-02-29"),
        ("2026-01-15", 13, "2024-12-15"),
    ],
)
def test_a3_calendar_months_clamp_to_the_end_of_month(day: str, months: int, expected: str) -> None:
    assert date_intervals.months_before(d(day), months) == d(expected)


def test_a3_leap_day_evaluation_window() -> None:
    result = evaluate(registry={"last_owner_since": "2005-03"}, today=d("2028-02-29"))
    assert result.seller.coverage.requested == DateRange(d("2025-02-28"), d("2028-01-30"))


def test_union_merges_overlapping_adjacent_nested_and_duplicate_ranges() -> None:
    ranges = [
        DateRange(d("2026-01-01"), d("2026-01-10")),
        DateRange(d("2026-01-11"), d("2026-01-20")),  # adjacent
        DateRange(d("2026-01-05"), d("2026-01-06")),  # nested
        DateRange(d("2026-01-01"), d("2026-01-10")),  # duplicate
        DateRange(d("2026-02-01"), d("2026-02-01")),  # one day
    ]
    assert date_intervals.union(ranges) == [
        DateRange(d("2026-01-01"), d("2026-01-20")),
        DateRange(d("2026-02-01"), d("2026-02-01")),
    ]


def test_uncovered_excludes_covered_endpoints() -> None:
    requested = DateRange(d("2026-01-01"), d("2026-01-31"))
    covered = [
        DateRange(d("2026-01-01"), d("2026-01-10")),
        DateRange(d("2026-01-20"), d("2026-01-31")),
    ]
    assert date_intervals.uncovered(requested, covered) == [
        DateRange(d("2026-01-11"), d("2026-01-19"))
    ]
    assert date_intervals.uncovered(requested, []) == [requested]


# Ownership from 1 Jan 2026 requests 2026-01-01 through 2026-11-12.
JANUARY_OWNER = {"last_owner_since": "2026-01"}
JANUARY = licence(ownership_date="2026-01-01")


@pytest.mark.parametrize(
    ("periods", "gap_days", "earned"),
    [
        ((("2026-02-01", "2026-11-12"),), [31], True),  # start, 31 days
        ((("2026-02-02", "2026-11-12"),), [32], False),  # start, 32 days
        ((("2026-01-01", "2026-05-31"), ("2026-07-02", "2026-11-12")), [31], True),  # middle
        ((("2026-01-01", "2026-05-31"), ("2026-07-03", "2026-11-12")), [32], False),
        ((("2026-01-01", "2026-10-12"),), [31], True),  # end
        ((("2026-01-01", "2026-10-11"),), [32], False),
        ((("2026-01-01", "2026-11-12"), ("2026-03-01", "2026-04-01")), [], True),  # nested
        ((("2026-01-01", "2026-05-31"), ("2026-06-01", "2026-11-12")), [], True),  # adjacent
        ((("2026-01-01", "2026-11-12"), ("2026-01-01", "2026-11-12")), [], True),  # duplicate
        ((("2026-06-15", "2026-06-15"),), [165, 150], False),  # one covered day
        ((), [316], False),  # no evidence
        ((("2026-05-01", "2026-04-01"),), [316], False),  # inverted
        ((("2027-01-01", "2027-12-31"),), [316], False),  # future
    ],
)
def test_a3_claims_coverage_cases(periods: tuple, gap_days: list[int], earned: bool) -> None:
    coverage = evaluate(JANUARY, odometer(), claims_report(*periods), registry=JANUARY_OWNER)
    seller = coverage.seller
    assert [gap.days for gap in seller.coverage.uncovered] == gap_days
    assert seller.coverage.requested_days == 316
    assert seller.coverage.covered_days == 316 - sum(gap_days)
    assert ("claims" in seller.earned) is earned


def test_a_period_without_its_basis_or_dates_never_covers() -> None:
    _doc, facts = FULL_CLAIMS
    for missing in ("basis", "from", "to"):
        stripped = [f for f in facts if not f.name.endswith(f".{missing}")]
        assert "claims" not in evaluate(*BASICS, (_doc, stripped)).seller.earned


def test_a3_coverage_stops_at_the_issue_date() -> None:
    issued_in_june = claims_report(("2026-01-01", "2026-12-31"), issued=d("2026-06-30"))
    coverage = evaluate(JANUARY, issued_in_june, registry=JANUARY_OWNER).seller.coverage
    assert coverage.covered == (DateRange(d("2026-01-01"), d("2026-06-30")),)


def test_c18_a_photo_of_a_report_covers_nothing_and_the_reason_says_so() -> None:
    photo = claims_report(("2023-01-01", "2026-12-01"), method="image")
    seller = evaluate(*BASICS, photo).seller
    assert "claims" not in seller.earned
    claims_reason = next(r for r in seller.reasons if r.rule_id == "seller.claims_not_earned")
    assert claims_reason.params["copies_not_counted"] is True
    assert claims_reason.params["covered_days"] == 0


@pytest.mark.parametrize("basis", ["declaration", "not_verified"])
def test_uncounted_bases_never_cover(basis: str) -> None:
    report = claims_report(("2023-01-01", "2026-12-01"), basis=basis)
    assert "claims" not in evaluate(*BASICS, report).seller.earned


@pytest.mark.parametrize(
    ("ownership", "today"),
    [("2026-12", TODAY), ("2026-11", d("2026-12-12"))],
    ids=["began-this-month", "eleven-day-window"],
)
def test_ac6_short_or_empty_window_without_evidence_is_never_green(
    ownership: str, today: date
) -> None:
    result = evaluate(
        licence(ownership_date=None),
        odometer(),
        registry={"last_owner_since": ownership},
        today=today,
    )
    assert "claims" not in result.seller.earned
    assert result.car.colour == "grey"
    assert all(
        action.period is None or action.period.start >= d(f"{ownership}-01")
        for action in result.actions
    )


def test_missing_ownership_gives_no_credit_and_asks_for_the_date() -> None:
    result = evaluate(
        licence(ownership_date=None),
        odometer(),
        FULL_CLAIMS,
        SERVICE,
        claim("2025-02-01"),
        registry={"last_owner_since": None},
    )
    assert result.seller.earned == ("basics",)
    assert result.seller.coverage.requested is None
    assert "ownership_date" in [action.item for action in result.actions]
    assert result.car.colour == "yellow", "earlier records still count for the Car badge"


# ---------- A-4 and service (A4) ----------


AUDI_REGISTRY = {"model": "Audi Test", "last_owner_since": "2024-07"}
AUDI_LICENCE = licence(model="Audi Test", ownership_date="2024-07-10")
TWO_VISITS = garage(routine("2025-08-01"), routine("2026-08-01"))
FROM_AUGUST = claims_report(("2026-08-01", "2027-07-31"), key="later_report")
EARLIER = claims_report(("2024-07-01", "2026-07-31"), key="earlier_report")


def test_a4_ac2_partial_history_then_complete_then_significant_collision() -> None:
    partial = evaluate(AUDI_LICENCE, odometer(), TWO_VISITS, FROM_AUGUST, registry=AUDI_REGISTRY)
    assert (partial.seller.level, partial.car.colour) == (2, "grey")
    assert partial.car.headline_code == "car.partial_history"
    claims_actions = [a for a in partial.actions if a.item == "claims_history"]
    assert [a.period for a in claims_actions] == [DateRange(d("2024-07-10"), d("2026-07-31"))]

    complete = evaluate(
        AUDI_LICENCE, odometer(), TWO_VISITS, FROM_AUGUST, EARLIER, registry=AUDI_REGISTRY
    )
    assert (complete.seller.level, complete.car.colour) == (3, "green")
    assert not [a for a in complete.actions if a.item == "claims_history"]

    collision = garage(
        {"date": "2025-03-01", "kind": "body_repair", "repair_scope": "significant"},
        key="body_shop",
    )
    repaired = evaluate(
        AUDI_LICENCE,
        odometer(),
        TWO_VISITS,
        FROM_AUGUST,
        EARLIER,
        collision,
        registry=AUDI_REGISTRY,
    )
    assert (repaired.seller.level, repaired.car.colour) == (3, "yellow")
    assert rule_ids(repaired.car.reasons) == ["car.significant_damage", "car.history_covered"]


@pytest.mark.parametrize(
    ("visit_day", "earned"),
    [("2025-12-05", True), ("2024-12-12", True), ("2024-12-11", False)],
    ids=["a-year-and-a-week", "exactly-24-months", "one-day-past"],
)
def test_ac5_routine_service_within_24_calendar_months(visit_day: str, earned: bool) -> None:
    result = evaluate(garage(routine(visit_day)), registry={"last_owner_since": "2020-01"})
    assert ("service" in result.seller.earned) is earned
    asked = [a for a in result.actions if a.item == "routine_service"]
    assert bool(asked) is not earned
    assert result.seller.coverage.distinct_visits == 1, "an old visit is kept"


def test_ac5_repeating_the_same_invoice_adds_no_visit() -> None:
    visit = routine("2026-03-01", garage_licence_number="0042", odometer=28000)
    same = evaluate(garage(visit, key="a"), garage(visit, key="b"))
    assert same.seller.coverage.distinct_visits == 1


@pytest.mark.parametrize(
    ("visits", "expected"),
    [
        ([routine("2026-03-01"), routine("2026-03-01")], 1),
        ([routine("2026-03-01", garage_licence_number="1", odometer=1), routine("2026-03-01")], 1),
        (
            [
                routine("2026-03-01", garage_licence_number="1", odometer=1),
                routine("2026-03-01", garage_licence_number="2", odometer=1),
            ],
            2,
        ),
        ([routine("2026-03-01"), routine("2026-04-01")], 2),
        ([routine("2026-03-01"), {"date": "2026-04-01", "kind": "repair"}], 1),
    ],
    ids=[
        "ambiguous-copies",
        "copy-without-identity",
        "two-garages",
        "two-days",
        "repair-is-not-service",
    ],
)
def test_distinct_visits(visits: list[dict[str, Any]], expected: int) -> None:
    assert evaluate(garage(*visits)).seller.coverage.distinct_visits == expected


def test_a_repair_alone_earns_no_service() -> None:
    result = evaluate(garage({"date": "2026-03-01", "kind": "repair"}))
    assert "service" not in result.seller.earned


def test_ac4_owner_since_2005_with_visits_through_2019_only() -> None:
    result = evaluate(
        garage(routine("2018-05-01"), routine("2019-05-01")),
        licence(ownership_date=None),
        registry={"last_owner_since": "2005-03"},
    )
    assert result.seller.coverage.distinct_visits == 2
    asked = [a for a in result.actions if a.item == "routine_service"]
    assert [a.period for a in asked] == [DateRange(d("2019-05-01"), TODAY)]
    assert "car.missed_service_confirmed" not in rule_ids(result.car.reasons)
    assert result.seller.coverage.requested == DateRange(d("2023-12-12"), d("2026-11-12"))


@pytest.mark.parametrize(("today", "asked"), [(d("2026-12-12"), False), (d("2026-12-13"), True)])
def test_ac12_recent_owner_is_asked_only_after_24_months(today: date, asked: bool) -> None:
    result = evaluate(
        licence(ownership_date="2024-12-12"), registry={"last_owner_since": "2024-12"}, today=today
    )
    assert "service" not in result.seller.earned
    assert ("routine_service" in [a.item for a in result.actions]) is asked
    assert result.car.colour == "grey", "missing records alone are never yellow"


@pytest.mark.parametrize(
    ("response", "visit", "expected"),
    [
        ("no_service_performed", "2019-05-01", True),
        ("stored", "2019-05-01", False),
        ("serviced_without_records", "2019-05-01", False),
        ("no_service_performed", "2026-03-01", False),
    ],
    ids=["confirmed-missed", "stored", "no-paperwork", "gap-closed"],
)
def test_only_a_confirmed_missed_service_is_yellow(
    response: str, visit: str, expected: bool
) -> None:
    result = evaluate(
        garage(routine(visit)),
        registry={"last_owner_since": "2005-03"},
        seller={"service_gap_response": response},
    )
    assert ("car.missed_service_confirmed" in rule_ids(result.car.reasons)) is expected


@pytest.mark.parametrize(
    ("photo_km", "status"),
    [(30000, "accepted"), (25000, "accepted"), (24000, "inconsistent")],
)
def test_odometer_photo_must_fit_the_timeline(photo_km: int, status: str) -> None:
    seller = evaluate(licence(), odometer(photo_km)).seller
    basics = seller.reasons[0]
    assert (basics.rule_id == "seller.basics_earned") is (status == "accepted")
    if status != "accepted":
        assert basics.params["odometer"] == status


def test_never_tested_car_accepts_the_first_photo_reading() -> None:
    never_tested = {"last_test_km": None, "last_test_date": None}
    assert evaluate(*BASICS, registry=never_tested).seller.level == 1


def test_registry_reading_never_substitutes_for_the_photo() -> None:
    basics = evaluate(licence()).seller.reasons[0]
    assert basics.params == {"licence": "matched", "odometer": "missing"}


# ---------- A-5, A-6 and findings (A6) ----------


ROLLOVER = (
    badge_rules.HistoryRow("last_test_km", "150000", d("2019-06-01")),
    badge_rules.HistoryRow("last_test_km", "90000", d("2020-06-01")),
)


def test_a5_old_rollover_keeps_car_red_while_disclosure_is_complete() -> None:
    result = evaluate(
        licence(),
        odometer(120000),
        SERVICE,
        FULL_CLAIMS,
        registry={"last_test_km": 110000, "flag.tyre_changed": True},
        history=ROLLOVER,
    )
    assert (result.seller.level, result.seller.colour) == (3, "green")
    assert result.car.colour == "red"
    assert rule_ids(result.car.reasons) == ["car.mileage_rollback", "car.history_covered"]
    assert rule_ids(result.car.notices) == ["car.registry_modification"]
    assert result.car.reasons[0].params["higher"]["km"] == 150000


def test_a5_a_single_reading_never_establishes_a_reversal() -> None:
    one = (badge_rules.HistoryRow("last_test_km", "150000", d("2019-06-01")),)
    result = evaluate(registry={"last_test_km": None, "last_test_date": None}, history=one)
    assert "car.mileage_rollback" not in rule_ids(result.car.reasons)


SAFETY_LICENCE = licence(
    **{"safety_repair.annotation": "תוקן נזק בטיחותי ונבדק", "safety_repair.date": "2023-05-01"}
)
VAGUE_BODY = garage({"date": "2024-02-01", "kind": "body_repair"}, key="vague")
COUNT_ONLY = claims_report(("2023-01-01", "2026-12-01"), count=2)
PAINT = garage(
    {"date": "2026-04-01", "kind": "body_repair", "repair_scope": "cosmetic_only"}, key="paint"
)
SERIOUS = garage(
    {"date": "2025-01-10", "kind": "body_repair", "repair_scope": "serious_structural"},
    key="serious",
)


def test_a6_licence_repair_vague_body_repair_claim_count_paint_and_serious_damage() -> None:
    yellow = evaluate(SAFETY_LICENCE, odometer(), VAGUE_BODY, COUNT_ONLY, PAINT)
    assert yellow.car.colour == "yellow"
    assert rule_ids(yellow.car.reasons) == [
        "car.safety_damage_repaired",
        "car.claim_unresolved",
        "car.body_repair_unresolved",
        "car.history_covered",
    ]
    safety = yellow.car.reasons[0]
    assert safety.params == {"repair_date": "2023-05-01"}, "the date stays the repair's"
    assert yellow.car.reasons[1].params == {"claims_count": 2, "document_type": "claims_report"}
    assert rule_ids(yellow.car.notices) == ["car.cosmetic_repair"]

    red = evaluate(SAFETY_LICENCE, odometer(), VAGUE_BODY, COUNT_ONLY, PAINT, SERIOUS)
    assert (red.car.colour, red.car.headline_code) == ("red", "car.serious_structural_damage")
    assert len(red.car.reasons) == len(yellow.car.reasons) + 1, "every finding is kept"


def test_safety_repair_counts_only_on_a_vehicle_licence() -> None:
    invoice = document("garage_invoice", {"safety_repair.date": "2023-05-01"})
    assert "car.safety_damage_repaired" not in rule_ids(evaluate(invoice).car.reasons)


CLAIM = claim("2026-03-01")
LINKED_PAINT = garage(
    {
        "date": "2026-03-20",
        "kind": "body_repair",
        "repair_scope": "cosmetic_only",
        "incident_date": "2026-03-01",
    },
    key="linked_paint",
)
LINKED_SERIOUS = garage(
    {"date": "2026-04-02", "repair_scope": "serious_structural", "incident_date": "2026-03-01"},
    key="linked_serious",
)


def test_ac13_unrelated_paint_then_linked_cosmetic_then_contradiction() -> None:
    unrelated = evaluate(*BASICS, FULL_CLAIMS, CLAIM, PAINT)
    assert unrelated.car.colour == "yellow"
    assert "car.claim_unresolved" in rule_ids(unrelated.car.reasons)

    linked = evaluate(*BASICS, FULL_CLAIMS, CLAIM, LINKED_PAINT)
    assert linked.car.colour == "green"
    assert rule_ids(linked.car.notices) == ["car.cosmetic_repair"]
    assert linked.car.notices[0].params["incident_date"] == "2026-03-01"

    notice_alone = evaluate(*BASICS, CLAIM, LINKED_PAINT)
    assert notice_alone.car.colour == "grey", "a notice never grants green"

    contradicted = evaluate(*BASICS, FULL_CLAIMS, CLAIM, LINKED_PAINT, LINKED_SERIOUS)
    assert contradicted.car.colour == "red"
    assert rule_ids(contradicted.car.reasons)[:2] == [
        "car.serious_structural_damage",
        "car.claim_unresolved",
    ]
    assert "car.cosmetic_repair" not in rule_ids(contradicted.car.notices)


@pytest.mark.parametrize(
    ("documents", "registry", "rule_id", "colour"),
    [
        ((claim("2025-02-01", "total_loss"),), {}, "car.total_loss_or_theft", "red"),
        ((claim("2025-02-01", "theft"),), {}, "car.total_loss_or_theft", "red"),
        ((claim("2025-02-01"),), {}, "car.claim_unresolved", "yellow"),
        ((claim(None, None),), {}, "car.partial_history", "grey"),
        ((), {"recall.R1": "safety_defect"}, "car.safety_recall_open", "red"),
        (
            (garage({"date": "2025-01-01", "repair_scope": "unspecified"}),),
            {},
            "car.body_repair_unresolved",
            "yellow",
        ),
    ],
)
def test_car_findings_table(documents: tuple, registry: dict, rule_id: str, colour: str) -> None:
    car = evaluate(*documents, registry=registry).car
    assert (car.headline_code, car.colour) == (rule_id, colour)


def test_a_claim_list_without_dates_or_damage_is_no_claim() -> None:
    assert evaluate(claim(None, None)).car.notices == ()


@pytest.mark.parametrize(
    ("registry", "notice"),
    [
        ({"lookup_outcome": "ok_personal_import"}, "car.personal_import"),
        ({"original_use": "rental"}, "car.commercial_origin"),
        ({"recall.R2": "service_campaign"}, "car.service_recall_open"),
        ({"flag.structural_change": True}, "car.registry_modification"),
        ({"flag.lpg_added": True}, "car.registry_modification"),
        ({"flag.colour_changed": True}, "car.registry_modification"),
    ],
)
def test_notices_never_change_the_colour(registry: dict, notice: str) -> None:
    with_notice = evaluate(*BASICS, FULL_CLAIMS, registry=registry).car
    assert rule_ids(with_notice.notices) == [notice]
    assert with_notice.colour == "green"


def inspection(
    finding: str, day: str = "2026-11-25", section: str = "engine", station: str = "42"
) -> Any:
    return document(
        "inspection_report",
        {
            "inspection.date": day,
            "inspection.station_licence_number": station,
            f"inspection.finding.{section}": finding,
        },
        issued=None,
    )


@pytest.mark.parametrize(
    ("report", "reasons", "notices"),
    [
        (inspection("fault"), ["car.safety_fault"], []),
        (inspection("minor"), ["car.minor_findings"], []),
        (inspection("fault", section="brakes"), ["car.minor_findings"], []),
        (inspection("ok"), [], []),
        (inspection("fault", day="2026-01-01"), [], ["car.inspection_expired"]),
        (inspection("fault", station="7"), [], ["car.station_not_licensed"]),
    ],
)
def test_inspection_findings(report: Any, reasons: list[str], notices: list[str]) -> None:
    car = evaluate(*BASICS, FULL_CLAIMS, report).car
    assert rule_ids(car.reasons) == [*reasons, "car.history_covered"]
    assert rule_ids(car.notices) == notices


def test_reasons_are_strongest_first_in_stable_rule_order() -> None:
    findings = [
        disclosure_rules.finding("car.partial_history"),
        disclosure_rules.finding("car.claim_unresolved"),
        disclosure_rules.finding("car.safety_fault"),
        disclosure_rules.finding("car.significant_damage"),
        disclosure_rules.finding("car.mileage_rollback"),
    ]
    assert rule_ids(disclosure_rules.strongest_first(findings)) == [
        "car.mileage_rollback",
        "car.safety_fault",
        "car.significant_damage",
        "car.claim_unresolved",
        "car.partial_history",
    ]


def test_unknown_rule_ids_are_refused() -> None:
    with pytest.raises(ValueError, match="unknown rule"):
        disclosure_rules.finding("car.anything")


# ---------- A-7: ownership attribution ----------


def test_a7_tied_month_and_earlier_service_are_not_attributed() -> None:
    month_only = licence(ownership_date=None)
    tied = evaluate(month_only, garage(routine("2024-07-20"), routine("2024-06-01")))
    assert tied.seller.coverage.ownership_precision == "month"
    assert tied.seller.coverage.distinct_visits == 0
    later = evaluate(month_only, garage(routine("2024-08-01")))
    assert later.seller.coverage.distinct_visits == 1


def test_a7_exact_day_attributes_visits_from_that_day() -> None:
    result = evaluate(
        licence(ownership_date="2024-07-15"), garage(routine("2024-07-15"), routine("2024-07-14"))
    )
    assert result.seller.coverage.distinct_visits == 1


def test_a7_licence_day_without_registry_month_is_exact() -> None:
    coverage = evaluate(licence(), registry={"last_owner_since": None}).seller.coverage
    assert (coverage.ownership_since, coverage.ownership_precision) == (d("2024-07-15"), "day")


def test_a7_invalid_licence_identity_earns_no_basics_and_keeps_the_block() -> None:
    other_vin = licence(vin="OTHERVIN000000001")
    basics = evaluate(other_vin, odometer()).seller.reasons[0]
    assert basics.params["licence"] == "different"
    assert badge_rules.licence_mismatches(
        {"vin": "OTHERVIN000000001"}, "1234567", "TESTVIN0000000001"
    )


# ---------- the interface ----------


def _keys_and_values(value: Any) -> list[Any]:
    if isinstance(value, dict):
        return [*value, *(item for v in value.values() for item in _keys_and_values(v))]
    if isinstance(value, list):
        return [item for v in value for item in _keys_and_values(v)]
    return [value]


def test_public_reason_parameters_name_no_file() -> None:
    result = evaluate(
        SAFETY_LICENCE,
        odometer(),
        VAGUE_BODY,
        COUNT_ONLY,
        PAINT,
        SERIOUS,
        CLAIM,
        inspection("minor"),
        registry={"last_test_km": 110000},
        history=ROLLOVER,
    )
    for verdict in (result.seller, result.car):
        for item in (*verdict.reasons, *verdict.notices):
            found = _keys_and_values(item.params)
            assert "document_id" not in found
            assert not [v for v in found if isinstance(v, str) and v.startswith(FILE_ID)]


def test_every_decision_keeps_its_evidence_references() -> None:
    result = evaluate(*BASICS, SERVICE, FULL_CLAIMS, CLAIM)
    for item in (*result.seller.reasons, *result.car.reasons[:-1]):
        assert item.fact_ids, item.rule_id


def test_actions_are_private_and_keyed_by_item_and_period() -> None:
    result = evaluate(registry={"last_owner_since": "2005-03"}, photo_colour_mismatch=True)
    assert [a.item for a in result.actions] == [
        "vehicle_licence",
        "odometer_photo",
        "claims_history",
        "routine_service",
    ]
    claims_action = result.actions[2]
    assert claims_action.period == DateRange(d("2023-12-12"), d("2026-11-12"))
    assert claims_action.rule_ids == ("seller.claims_not_earned", "car.registry_only")
    assert result.seller.colour == "grey", "a model's colour reading never penalises the seller"


def test_051c_photo_colour_is_asked_only_once_the_licence_is_matched() -> None:
    """051c: one action per gap; while the licence is missing, its ask settles the colour."""
    missing_licence = evaluate(odometer(), photo_colour_mismatch=True)
    assert "vehicle_licence" in [a.item for a in missing_licence.actions]
    assert "photo_colour" not in [a.item for a in missing_licence.actions]

    matched_licence = evaluate(*BASICS, photo_colour_mismatch=True)
    assert "vehicle_licence" not in [a.item for a in matched_licence.actions]
    assert "photo_colour" in [a.item for a in matched_licence.actions]


def test_evaluation_date_is_israel_local() -> None:
    late_utc = datetime(2026, 12, 11, 22, 30, tzinfo=UTC)
    assert evaluation_date(late_utc) == d("2026-12-12")


def test_the_same_snapshot_gives_the_same_evaluation() -> None:
    snapshot = inputs(*BASICS, SERVICE, FULL_CLAIMS, CLAIM)
    assert evaluate_disclosure(snapshot) == evaluate_disclosure(snapshot)


@pytest.mark.parametrize(
    "module",
    [
        date_intervals,
        disclosure_rules,
        disclosure_evidence,
        car_findings,
        disclosure,
        history_events,
    ],
)
def test_nf17_the_evaluator_imports_no_io_or_model(module: Any) -> None:
    """C-10 and NF-17: no database, network, cloud or model client in the evaluator."""
    imported = set()
    for node in ast.walk(ast.parse(inspect.getsource(module))):
        if isinstance(node, ast.Import):
            imported |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            imported.add(node.module or "")
    pure = {
        "listing.badge_rules",
        "listing.date_intervals",
        "listing.disclosure_rules",
        "listing.disclosure_evidence",
        "listing.car_findings",
        "listing.history_events",
    }
    forbidden = ("boto3", "botocore", "httpx", "sqlalchemy", "fastapi")
    assert not [name for name in imported if name.startswith(forbidden)]
    assert not [name for name in imported if name.startswith("listing") and name not in pure]
