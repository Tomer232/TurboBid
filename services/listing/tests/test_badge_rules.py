"""037b AC-1 through AC-16, AC-19 and AC-23. All facts below are synthetic."""

import ast
import inspect
from dataclasses import replace
from datetime import UTC, date, datetime
from itertools import pairwise

import pytest
from listing import badge_rules as rules
from listing import listing_card, trust_rank

pytestmark = pytest.mark.nodb
TODAY = date(2026, 12, 9)
UPLOADED = datetime(2026, 12, 9, 9, tzinfo=UTC)
WINDOW = {"from": "2024-07-01", "to": "2026-11-09"}
REGISTRY = {
    "lookup_outcome": "ok",
    "last_owner_since": "2024-07",
    "plate": "1234567",
    "vin": "TESTVIN0000000001",
    "model": "Test Model",
    "year": 2020,
    "test_valid_until": "2027-01-31",
    "last_test_date": "2025-01-01",
    "last_test_km": 25000,
}
LICENCE = {
    "plate": "12-345-67",
    "vin": "testvin-0000000001",
    "model": "Test Model",
    "year": 2020,
    "validity_date": "2027-01-31",
}


def document(
    kind: str,
    values: dict,
    *,
    method: str = "text",
    issued: date | None = TODAY,
    key: str | None = None,
) -> tuple[rules.Document, list[rules.Fact]]:
    doc = rules.Document(key or kind, kind, issued or TODAY, issued is not None, UPLOADED, method)
    return doc, [
        rules.Fact(f"{doc.id}:{name}", "document", name, value, "verified", doc.issue_date, doc.id)
        for name, value in values.items()
        if value is not None
    ]


def evidence(
    *documents: tuple[rules.Document, list[rules.Fact]],
    registry: dict | None = None,
    licensed: bool = True,
    photos_conflict: bool = False,
) -> rules.RuleInputs:
    values = REGISTRY | (registry or {})
    facts = [
        rules.Fact(f"registry:{name}", "registry", name, value, "verified", TODAY)
        for name, value in values.items()
        if value is not None
    ]
    facts.extend(fact for _, fields in documents for fact in fields)
    return rules.RuleInputs(
        tuple(facts),
        tuple(doc for doc, _ in documents),
        (),
        frozenset({"42"}) if licensed else frozenset(),
        TODAY,
        photos_conflict,
    )


def period(
    index: int, start: str, end: str, count: int | None = 0, basis: str = "official_report"
) -> dict:
    return {
        f"claims_period.{index}.{name}": value
        for name, value in {"from": start, "to": end, "claims_count": count, "basis": basis}.items()
    }


def report(
    *,
    middle: bool = True,
    method: str = "text",
    issued: date | None = TODAY,
    count: int | None = 0,
    basis: str = "official_report",
    kind: str = "claims_report",
) -> tuple[rules.Document, list[rules.Fact]]:
    fields = period(1, "2024-07-31", "2025-07-31", count, basis) | period(
        3, "2026-08-01", "2027-07-31", count, basis
    )
    if middle:
        fields.update(period(2, "2025-08-01", "2026-07-31", count, basis))
    return document(kind, fields, method=method, issued=issued)


def visits(
    *entries: tuple[str, str | None], key: str | None = None
) -> tuple[rules.Document, list[rules.Fact]]:
    values = {}
    for index, (day, kind) in enumerate(entries, 1):
        values[f"service_visit.{index}.date"] = day
        values[f"service_visit.{index}.kind"] = kind
    return document("garage_invoice", values, key=key)


def inspection(
    finding: str,
    day: str = "2026-11-25",
    section: str = "engine",
    *,
    station: int = 42,
    key: str | None = None,
) -> tuple[rules.Document, list[rules.Fact]]:
    return document(
        "inspection_report",
        {
            "inspection.date": day,
            "inspection.station_licence_number": station,
            f"inspection.finding.{section}": finding,
        },
        issued=None,
        key=key,
    )


def badges(inputs: rules.RuleInputs) -> dict[str, rules.BadgeResult]:
    return {badge.badge: badge for badge in rules.evaluate(inputs).badges}


def reasons(inputs: rules.RuleInputs) -> dict[str, rules.Reason]:
    return {r.rule_id: r for badge in badges(inputs).values() for r in badge.reasons}


EMPTY = evidence()
SHORT = {"last_owner_since": "2026-11"}
MATCHING = document("vehicle_licence", LICENCE)
photo, photo_fields = document("odometer_photo", {"odometer": 30000})
PHOTO = replace(photo, captured_at=UPLOADED, submitted_at=UPLOADED), photo_fields
SHORT_COMPLETE = evidence(MATCHING, PHOTO, registry=SHORT)
PAINT = document("vehicle_licence", {"colour": "red"})
PAINT_REGISTRY = {"colour": "white", "flag.colour_changed": False}
PAINT_CONFLICT = evidence(PAINT, registry=PAINT_REGISTRY)
OWNERSHIP_CONFLICT = evidence(document("vehicle_licence", {"ownership_date": "2023-07-12"}))
ROLLBACK = evidence(
    document(
        "garage_invoice",
        {
            "service_visit.1.date": "2026-01-01",
            "service_visit.1.odometer": 19980,
        },
    )
)

RULE_CASES = (
    ("seller.licence_colour_mismatch", "red", PAINT_CONFLICT, EMPTY),
    ("seller.licence_ownership_date_mismatch", "red", OWNERSHIP_CONFLICT, EMPTY),
    ("seller.no_licence", "yellow", EMPTY, SHORT_COMPLETE),
    (
        "seller.licence_incomplete",
        "yellow",
        evidence(document("vehicle_licence", {})),
        SHORT_COMPLETE,
    ),
    ("seller.photo_colour_mismatch", "yellow", evidence(photos_conflict=True), EMPTY),
    ("seller.claims_not_covered", "yellow", EMPTY, evidence(report())),
    (
        "seller.claims_report_not_original",
        "yellow",
        evidence(report(method="image")),
        evidence(report()),
    ),
    (
        "seller.mileage_unverified",
        "yellow",
        evidence(registry={"last_test_km": None}),
        SHORT_COMPLETE,
    ),
    ("seller.no_service_records", "yellow", EMPTY, evidence(visits(("2025-01-07", None)))),
    ("seller.inspection_expired", "notice", evidence(inspection("fault", day="2026-09-09")), EMPTY),
    ("seller.station_not_licensed", "notice", evidence(inspection("fault"), licensed=False), EMPTY),
    ("seller.complete", "green", SHORT_COMPLETE, evidence(registry=SHORT)),
    ("car.licence_colour_mismatch", "red", PAINT_CONFLICT, EMPTY),
    ("car.licence_ownership_date_mismatch", "red", OWNERSHIP_CONFLICT, EMPTY),
    ("car.mileage_rollback", "red", ROLLBACK, EMPTY),
    (
        "car.total_loss_or_theft",
        "red",
        evidence(document("other", {"claim.1.damage_type": "theft"})),
        EMPTY,
    ),
    ("car.safety_recall_open", "red", evidence(registry={"recall.7": "safety_defect"}), EMPTY),
    ("car.safety_fault", "red", evidence(inspection("fault")), EMPTY),
    (
        "car.claims_found",
        "yellow",
        evidence(document("other", {"claim.1.damage_type": "partial"})),
        EMPTY,
    ),
    ("car.structure_or_lpg", "yellow", evidence(registry={"flag.lpg_added": True}), EMPTY),
    ("car.body_repair", "yellow", evidence(visits(("2025-07-01", "body_repair"))), EMPTY),
    ("car.service_overdue", "yellow", evidence(visits(("2025-07-01", "repair"))), EMPTY),
    ("car.minor_findings", "yellow", evidence(inspection("minor")), EMPTY),
    (
        "car.personal_import",
        "notice",
        evidence(registry={"lookup_outcome": "ok_personal_import"}),
        EMPTY,
    ),
    (
        "car.licence_mismatch_explained",
        "notice",
        evidence(PAINT, registry=PAINT_REGISTRY | {"flag.colour_changed": True}),
        EMPTY,
    ),
    ("car.commercial_origin", "notice", evidence(registry={"original_use": "leasing"}), EMPTY),
    (
        "car.service_recall_open",
        "notice",
        evidence(registry={"recall.7": "service_campaign"}),
        EMPTY,
    ),
    ("car.clean", "green", SHORT_COMPLETE, EMPTY),
    ("car.not_enough_shown", "grey", EMPTY, SHORT_COMPLETE),
)


def test_037b_nf40_cases_cover_the_rule_table() -> None:
    assert {rule for rule, *_ in RULE_CASES} == set(rules.RULES)


@pytest.mark.parametrize(
    ("rule", "colour", "present", "absent"), RULE_CASES, ids=[row[0] for row in RULE_CASES]
)
def test_037b_ac13_rule_fires_with_its_evidence(
    rule: str, colour: str, present: rules.RuleInputs, absent: rules.RuleInputs
) -> None:
    badge = badges(present)[rule.split(".")[0]]
    [reason] = [reason for reason in badge.reasons if reason.rule_id == rule]
    assert reason.level == ("notice" if colour == "notice" else "colour")
    if colour != "notice":
        assert badge.colour == colour
    assert rule not in reasons(absent)
    for locale in listing_card.LOCALES:
        assert listing_card.reason_text(locale, rule, reason.params).strip()


RED_INPUTS = {
    "seller.licence_colour_mismatch": ("colour", "flag.colour_changed"),
    "seller.licence_ownership_date_mismatch": ("last_owner_since", "ownership_date"),
    "car.licence_colour_mismatch": ("colour", "flag.colour_changed"),
    "car.licence_ownership_date_mismatch": ("last_owner_since", "ownership_date"),
    "car.mileage_rollback": (
        "last_test_km",
        "last_test_date",
        "service_visit.1.odometer",
        "service_visit.1.date",
    ),
    "car.total_loss_or_theft": ("claim.1.damage_type",),
    "car.safety_recall_open": ("recall.7",),
    "car.safety_fault": (
        "inspection.date",
        "inspection.station_licence_number",
        "inspection.finding.engine",
    ),
}


@pytest.mark.parametrize(
    "rule,present", [(rule, data) for rule, level, data, _ in RULE_CASES if level == "red"]
)
def test_037b_ac13_red_needs_each_fact(rule: str, present: rules.RuleInputs) -> None:
    prerequisites = [f for f in present.facts if f.name in RED_INPUTS[rule]]
    assert len(prerequisites) >= len(RED_INPUTS[rule])
    for fact in prerequisites:
        assert rule not in reasons(
            replace(present, facts=tuple(f for f in present.facts if f != fact))
        )
        unverified = tuple(
            replace(f, status="unverified") if f == fact else f for f in present.facts
        )
        assert rule not in reasons(replace(present, facts=unverified))


@pytest.mark.parametrize(
    ("since", "start"),
    [
        ("2024-07", date(2024, 7, 1)),
        ("2019-03", date(2023, 12, 9)),
        ("2026-11", date(2026, 11, 1)),
        ("2026-12", date(2026, 12, 1)),
    ],
)
def test_037b_ac1_window(since: str, start: date) -> None:
    end = date(2026, 11, 9)
    window = rules.ownership_window(TODAY, since, date(2025, 1, 1))
    assert window == rules.Window(start, end)
    assert bool(window.params()) == (start < end)


def test_037b_ow1_licence_fallback_and_leap_day() -> None:
    assert rules.ownership_window(TODAY, None, date(2025, 1, 1)).start == date(2025, 1, 1)
    assert rules.ownership_window(date(2028, 2, 29), None, None).start == date(2025, 2, 28)
    other = document("other", {"ownership_date": "2026-12-01"})
    actual = reasons(evidence(other, registry={"last_owner_since": None}))
    assert actual["car.not_enough_shown"].params["from"] == "2023-12-09"


def test_037b_ac2_edge_tolerance_and_middle_gap() -> None:
    assert "seller.claims_not_covered" not in reasons(evidence(report()))
    gap = reasons(evidence(report(middle=False)))["seller.claims_not_covered"]
    assert gap.params == {**WINDOW, "gaps": [{"from": "2025-07-31", "to": "2026-08-01"}]}


@pytest.mark.parametrize(("next_start", "covered"), [("2025-09-01", True), ("2025-09-02", False)])
def test_037b_ow2_counts_uncovered_days_between_periods(next_start: str, covered: bool) -> None:
    fields = period(1, "2024-07-01", "2025-07-31") | period(2, next_start, "2026-11-09")
    actual = reasons(evidence(document("claims_report", fields)))
    gap = actual.get("seller.claims_not_covered")
    if covered:
        assert gap is None
        assert "car.clean" in actual
    else:
        assert gap is not None
        assert gap.params["gaps"] == [{"from": "2025-07-31", "to": next_start}]


@pytest.mark.parametrize(
    "uncounted",
    [
        report(basis="declaration", kind="insurance_policy"),
        report(basis="not_verified", kind="insurance_policy"),
        report(count=None),
        report(issued=None),
    ],
)
def test_037b_ac3_claims_need_explicit_backed_count_and_issue_date(uncounted: tuple) -> None:
    actual = reasons(evidence(uncounted))
    assert actual["seller.claims_not_covered"].params["gaps"] == [WINDOW]
    assert "seller.claims_report_not_original" not in actual


def test_037b_ac3_complete_image_report_only_asks_for_the_original() -> None:
    actual = reasons(evidence(report(method="image")))
    assert "seller.claims_report_not_original" in actual
    assert "seller.claims_not_covered" not in actual


@pytest.mark.parametrize("count", ["1", True, -1, 1])
def test_037b_ow2_claims_findings_use_the_same_count_type_as_coverage(count: object) -> None:
    fields = period(1, "2024-07-01", "2026-11-09") | {"claims_period.1.claims_count": count}
    actual = reasons(evidence(document("claims_report", fields)))
    valid = type(count) is int and count == 1
    assert ("car.claims_found" in actual) == valid
    assert ("seller.claims_not_covered" not in actual) == valid


def test_037b_ac4_coverage_ends_at_the_issue_date() -> None:
    gap = reasons(evidence(report(issued=date(2026, 10, 1))))["seller.claims_not_covered"]
    assert gap.params["gaps"] == [{"from": "2026-10-01", "to": "2026-11-09"}]


def complete(
    *extra: tuple[rules.Document, list[rules.Fact]], registry: dict | None = None
) -> rules.RuleInputs:
    return evidence(
        MATCHING,
        PHOTO,
        report(),
        visits(("2024-12-07", "routine"), ("2025-12-07", "routine")),
        *extra,
        registry=registry,
    )


def test_037b_ac5_complete_evidence_is_green_on_both_badges() -> None:
    assert [(b.badge, b.colour, b.nudges) for b in badges(complete()).values()] == [
        ("seller", "green", ()),
        ("car", "green", ()),
    ]
    assert {rule: reason.params for rule, reason in reasons(complete()).items()} == {
        "seller.complete": WINDOW,
        "car.clean": WINDOW,
    }


def test_037b_ac6_short_ownership_and_empty_window() -> None:
    assert reasons(SHORT_COMPLETE)["car.clean"].params == {"from": "2026-11-01", "to": "2026-11-09"}
    empty = evidence(MATCHING, PHOTO, registry={"last_owner_since": "2026-12"})
    assert reasons(empty)["car.clean"].params == {}
    assert reasons(empty)["seller.complete"].params == {}
    for locale in listing_card.LOCALES:
        assert listing_card.reason_text(locale, "car.clean", {}).strip()
        assert listing_card.reason_text(locale, "seller.complete", {}).strip()
    longer = {"last_owner_since": "2026-09"}
    assert "seller.claims_not_covered" in reasons(evidence(MATCHING, registry=longer))
    assert badges(evidence(MATCHING, registry=longer))["car"].nudges == ("claims_report",)
    one_report = document("claims_report", period(1, "2026-09-01", "2026-11-09"))
    assert [
        b.colour for b in badges(evidence(MATCHING, PHOTO, one_report, registry=longer)).values()
    ] == [
        "green",
        "green",
    ]


def test_037b_ac7_ac8_repair_and_declared_claim_change_car_only() -> None:
    job = document(
        "garage_invoice",
        {
            "service_visit.1.date": "2026-03-02",
            "service_visit.1.kind": "body_repair",
        },
        key="body-repair-job",
    )
    actual = reasons(complete(job))
    assert set(actual) == {"seller.complete", "car.body_repair"}
    assert actual["car.body_repair"].params == {"date": "2026-03-02", "count": 1}
    declaration = document(
        "insurance_policy", period(1, "2025-01-01", "2026-01-01", 1, "declaration")
    )
    assert set(reasons(complete(declaration))) == {"seller.complete", "car.claims_found"}


def test_037b_ac7_many_body_repairs_share_one_reason() -> None:
    jobs = [
        visits(
            *((date(year, month, day).isoformat(), "body_repair") for day in range(1, 21)),
            key=f"job-{month}",
        )
        for year, month in ((2026, 5), (2023, 2), (2026, 4))
    ]
    car = badges(complete(*jobs))["car"]
    repairs = [reason for reason in car.reasons if reason.rule_id == "car.body_repair"]
    assert len(repairs) == 1
    assert repairs[0].params == {"date": "2026-05-20", "count": 60}
    assert set(repairs[0].fact_ids) == {fact.id for _, facts in jobs for fact in facts}
    assert len(car.reasons) < 50


def test_037b_ac9_empty_evidence_and_nudges() -> None:
    assert set(reasons(EMPTY)) == {
        "seller.mileage_unverified",
        "seller.no_licence",
        "seller.claims_not_covered",
        "seller.no_service_records",
        "car.not_enough_shown",
    }
    assert badges(EMPTY)["seller"].nudges == (
        "vehicle_licence",
        "claims_report",
        "odometer_photo",
        "garage_invoice",
    )
    assert badges(EMPTY)["car"].nudges == ("claims_report",)


def test_037b_ac10_notices_do_not_change_green() -> None:
    result = badges(
        complete(registry={"lookup_outcome": "ok_personal_import", "original_use": "leasing"})
    )["car"]
    assert result.colour == "green"
    assert [(r.rule_id, r.level) for r in result.reasons] == [
        ("car.clean", "colour"),
        ("car.personal_import", "notice"),
        ("car.commercial_origin", "notice"),
    ]


def test_037b_ac11_service_overdue_depends_on_routine_visits() -> None:
    gap = reasons(evidence(visits(("2024-07-05", "routine"), ("2025-11-05", "routine"))))[
        "car.service_overdue"
    ]
    assert gap.params == {"from": "2024-07-05", "to": "2025-11-05"}
    for kind in ("repair", None):
        actual = reasons(
            evidence(visits(("2025-05-05", kind)), registry={"last_owner_since": "2024-12"})
        )
        assert "car.service_overdue" in actual
        assert "seller.no_service_records" not in actual
    recent = evidence(registry={"last_owner_since": "2025-10"})
    assert "car.service_overdue" not in reasons(recent)
    assert "seller.no_service_records" not in reasons(recent)
    assert "service_records" not in badges(recent)["seller"].coverage.missing


def test_037b_ow3_service_window_includes_visits_after_the_claims_cutoff() -> None:
    recent_visit = evidence(visits(("2026-12-07", "routine")))
    assert "seller.no_service_records" not in reasons(recent_visit)
    for badge in badges(recent_visit).values():
        assert "service_records" not in badge.coverage.missing


def test_037b_cv1_coverage_lists_every_source_id() -> None:
    actual = badges(evidence(registry={"lookup_outcome": None, "last_test_km": None}))
    assert actual["seller"].coverage == rules.Coverage(
        0, 4, ("vehicle_licence", "claims_report", "mileage", "service_records")
    )
    assert actual["car"].coverage == rules.Coverage(
        0, 3, ("registry", "claims_report", "service_records")
    )


def test_045_ac8_coverage_counts_only_the_sources_a_badge_can_require() -> None:
    """045 CV-1: no inspection is not a missing source, and a shown one adds nothing."""
    actual = badges(complete())
    assert actual["seller"].coverage == rules.Coverage(4, 4, ())
    assert actual["car"].coverage == rules.Coverage(3, 3, ())
    assert badges(complete(inspection("ok")))["seller"].coverage == rules.Coverage(4, 4, ())


def test_045_ac10_licence_incomplete_names_the_failed_fields() -> None:
    """045 LI-1: unconfirmed fields by name, differing ones with both values."""
    unconfirmed = LICENCE | {"validity_date": None, "model": None}
    reason = reasons(evidence(document("vehicle_licence", unconfirmed)))[
        "seller.licence_incomplete"
    ]
    assert reason.params["unconfirmed"] == ["model", "validity_date"]
    assert reason.params["different"] == []
    assert reason.fact_ids == ()

    other_model = document("vehicle_licence", LICENCE | {"model": "Other Model"})
    reason = reasons(evidence(other_model))["seller.licence_incomplete"]
    assert reason.params["unconfirmed"] == []
    assert reason.params["different"] == [
        {"field": "model", "licence": "Other Model", "registry": "Test Model"}
    ]
    assert reason.fact_ids == ("vehicle_licence:model", "registry:model")


def test_045_ac13_licence_year_is_compared_only_when_printed() -> None:
    """045 LQ-7: a licence prints no model year, so the match needs plate, VIN, model and
    validity date. A year the licence does show must still agree with the registry."""
    no_year = evidence(document("vehicle_licence", LICENCE | {"year": None}))
    assert "seller.licence_incomplete" not in reasons(no_year)
    assert "vehicle_licence" not in badges(no_year)["seller"].coverage.missing

    other_year = document("vehicle_licence", LICENCE | {"year": 2019})
    reason = reasons(evidence(other_year))["seller.licence_incomplete"]
    assert reason.params["unconfirmed"] == []
    assert reason.params["different"] == [{"field": "year", "licence": 2019, "registry": 2020}]
    assert reason.fact_ids == ("vehicle_licence:year", "registry:year")

    no_registry_year = evidence(document("vehicle_licence", LICENCE), registry={"year": None})
    assert "seller.licence_incomplete" not in reasons(no_registry_year)


def test_045_li1_red_licence_findings_still_suppress_licence_incomplete() -> None:
    painted = document("vehicle_licence", {"colour": "red"})
    actual = reasons(evidence(painted, registry=PAINT_REGISTRY))
    assert "seller.licence_colour_mismatch" in actual
    assert "seller.licence_incomplete" not in actual


def test_045_ac11_car_grey_reason_names_the_seller_gaps() -> None:
    """045 GP-1: the Car badge's not_enough_shown carries the same uncovered stretches."""
    actual = reasons(evidence(report(middle=False)))
    gaps = actual["seller.claims_not_covered"].params["gaps"]
    assert gaps == [{"from": "2025-07-31", "to": "2026-08-01"}]
    assert actual["car.not_enough_shown"].params == {**WINDOW, "gaps": gaps}
    scans = reasons(evidence(report(method="image")))
    assert scans["car.not_enough_shown"].params == WINDOW


LICENCE_FIELDS = {
    "unconfirmed": ["validity_date", "year"],
    "different": [{"field": "model", "licence": "A4", "registry": "A6"}],
}
GAPS = {**WINDOW, "gaps": [{"from": "2024-07-01", "to": "2026-07-31"}]}


@pytest.mark.parametrize(
    ("locale", "licence", "gaps"),
    [
        (
            "en",
            "Vehicle licence: validity date, year and model not confirmed",
            "Claims history not shown for 2024-07-01 – 2026-07-31",
        ),
        (
            "he",
            "רישיון הרכב: לא ניתן לאמת את תאריך התוקף, שנת הייצור והדגם",
            "היסטוריית התביעות לא הוצגה מ־2024-07-01 עד 2026-07-31",
        ),
    ],
)
def test_045_li3_gp1_buyer_text_names_fields_without_values_and_the_gaps(
    locale: str, licence: str, gaps: str
) -> None:
    """045 LI-3, GP-1, TX-1: the text MCP results and the listing card carry."""
    assert listing_card.reason_text(locale, "seller.licence_incomplete", LICENCE_FIELDS) == licence
    for rule in ("seller.claims_not_covered", "car.not_enough_shown"):
        assert listing_card.reason_text(locale, rule, GAPS) == gaps
    # A reason stored before 045 keeps its general sentence.
    assert listing_card.reason_text(locale, "seller.licence_incomplete", {}) == listing_card.label(
        locale, "badge_rules.seller.licence_incomplete"
    )


def test_037b_ac12_ac14_only_the_licence_conflicts_on_colour() -> None:
    assert list(reasons(PAINT_CONFLICT)) == [
        "seller.licence_colour_mismatch",
        "car.licence_colour_mismatch",
    ]
    policy = document("insurance_policy", {"colour": "red", "model": "Other model"})
    assert reasons(evidence(policy, registry=PAINT_REGISTRY)) == reasons(
        evidence(registry=PAINT_REGISTRY)
    )


def test_037b_ac15_dated_visit_joins_mileage_timeline() -> None:
    rollback = reasons(ROLLBACK)["car.mileage_rollback"]
    assert rollback.params["higher"]["km"] == 25000
    assert rollback.params["lower"]["km"] == 19980
    assert rollback.params["lower"]["date"] == "2026-01-01"


def test_037b_ru2_ineligible_inspections_keep_only_their_odometer_evidence() -> None:
    expired = document(
        "inspection_report",
        {
            "inspection.date": "2026-08-01",
            "inspection.odometer": 19980,
            "inspection.station_licence_number": 42,
            "inspection.finding.engine": "fault",
        },
    )
    actual = evidence(expired, licensed=False)
    assert "car.safety_fault" not in reasons(actual)
    assert "car.mileage_rollback" in reasons(actual)
    assert "seller.inspection_expired" in reasons(actual)
    assert "seller.station_not_licensed" in reasons(actual)


def test_037b_ru2_newer_unlisted_inspection_cannot_hide_the_latest_eligible_fault() -> None:
    fault = inspection("fault", day="2026-11-29", key="licensed")
    newer = inspection("ok", day="2026-12-04", station=99, key="unlisted")
    actual = evidence(fault, newer)
    assert badges(actual)["car"].colour == "red"
    found = reasons(actual)
    assert found["car.safety_fault"].params["document_id"] == "licensed"
    assert "seller.station_not_licensed" not in found
    assert "seller.inspection_expired" not in found


def test_037b_b3_only_dated_readings_and_never_same_day_roll_back() -> None:
    undated = document("garage_invoice", {"odometer": 19980}, issued=None)
    same_day = document("other", {"odometer": 19980}, issued=date(2025, 1, 1))
    assert "car.mileage_rollback" not in reasons(evidence(undated, same_day))
    history = (rules.HistoryRow("last_test_km", "35000", date(2024, 12, 1)),)
    rollback = reasons(replace(EMPTY, history=history))["car.mileage_rollback"]
    assert rollback.params["higher"]["source"] == "registry_history"


@pytest.mark.parametrize(
    ("first", "second", "result"),
    [
        ("white", "ivory white", "compatible"),
        ("red", "light red", "compatible"),
        ("dark red", "light red", "conflict"),
        ("silver", "grey", "conflict"),
        ("white", "white-blue", "uncertain"),
    ],
)
def test_028_vc1_vc2_paint_comparison(first: str, second: str, result: str) -> None:
    assert rules.compare_paint_colours(first, second) == result
    assert rules.compare_paint_colours(second, first) == result


def test_037b_ac16_rank_order_and_tiebreaks() -> None:
    inputs = [complete(), complete(registry={"flag.lpg_added": True}), EMPTY, PAINT_CONFLICT]
    keys = [trust_rank.rank_key(badges(item).values(), TODAY) for item in inputs]
    assert all(high > low for high, low in pairwise(keys))
    result = badges(EMPTY).values()
    assert trust_rank.rank_key(result, TODAY) > trust_rank.rank_key(result, None)
    assert keys[0] < 2**31


@pytest.mark.parametrize("locale", listing_card.LOCALES)
def test_037b_ac19_every_rule_has_one_label(locale: str) -> None:
    catalogue = listing_card.catalogue(locale)
    assert set(catalogue) == {"badge_rules", "badge_colours"}
    assert tuple(catalogue["badge_rules"]) == rules.BADGES
    assert set(catalogue["badge_colours"]) == {"green", "yellow", "red", "grey"}
    assert {
        f"{badge}.{rule}" for badge, group in catalogue["badge_rules"].items() for rule in group
    } == set(rules.RULES)


def test_037b_ac23_rules_module_imports_no_io() -> None:
    """006a B-8 and C-10: the rules cannot import DB, cloud or settings code."""
    tree = ast.parse(inspect.getsource(rules))
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            imported.add(node.module or "")
    forbidden = ("boto3", "botocore", "httpx", "sqlalchemy", "listing")
    assert not [name for name in imported if name.startswith(forbidden)]


@pytest.mark.parametrize(
    "base",
    [(), (report(),), (MATCHING, report(), visits(("2025-07-01", "routine")))],
    ids=["no-evidence", "claims-report", "complete"],
)
def test_042_ac7_policy_period_is_not_claims_evidence(base: tuple) -> None:
    """042 PC-1: a policy's own period changes no badge, coverage or nudge."""
    policy = document(
        "insurance_policy", {"policy_period.from": "2024-08-01", "policy_period.to": "2026-12-31"}
    )
    assert rules.evaluate(evidence(*base, policy)) == rules.evaluate(evidence(*base))
