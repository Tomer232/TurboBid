"""Spec 051c: the private action policy, without a database. All values are synthetic."""

from datetime import date

import pytest
from listing import badge_actions as actions
from listing.badge_actions import (
    ActionCandidate,
    ActionState,
    ChoiceRejected,
    DatePoint,
    Period,
    SourceValue,
)

pytestmark = pytest.mark.nodb
TODAY = date(2026, 12, 12)


def claims_gap(groups: set[str], last_evidence: str | None = "doc-1", end: date = TODAY):
    return ActionCandidate(
        kind="missing_evidence",
        reason_code="claims_period_uncovered",
        item="claims_report",
        episode="2024-07-01/month",
        last_evidence=last_evidence,
        affected_groups=frozenset(groups),
        document_types=("claims_report",),
        missing=(Period(DatePoint(date(2024, 7, 1), "month"), DatePoint(end)),),
    )


def mileage_conflict(
    dashboard_km: int, *, seller_km: int = 60_000, blocking: bool = False
) -> ActionCandidate:
    dashboard = SourceValue("document", "mileage", dashboard_km, "odometer_photo")
    return actions.conflict_candidate(
        "mileage", seller_km, dashboard, "2024-07-01/month", blocking=blocking
    )


# ---------- identity and deduplication (051c test 1) ----------


def test_two_badges_needing_the_same_evidence_get_one_action() -> None:
    merged = actions.merge_candidates([claims_gap({"seller.claims"}), claims_gap({"car"})])
    assert len(merged) == 1
    assert merged[0].affected_groups == {"seller.claims", "car"}
    assert merged[0].document_types == ("claims_report",)


def test_a_moving_daily_cutoff_keeps_the_gap_identity() -> None:
    today = claims_gap({"seller.claims"}, end=TODAY)
    tomorrow = claims_gap({"seller.claims"}, end=date(2026, 12, 13))
    assert today.gap_key == tomorrow.gap_key


def test_new_evidence_makes_a_distinct_gap() -> None:
    assert claims_gap(set(), "doc-1").gap_key != claims_gap(set(), "doc-2").gap_key


def test_a_changed_conflict_value_is_a_new_conflict() -> None:
    assert mileage_conflict(85_000).gap_key == mileage_conflict(85_000).gap_key
    assert mileage_conflict(85_000).gap_key != mileage_conflict(86_000).gap_key


def test_conflicts_are_listed_first() -> None:
    merged = actions.merge_candidates([claims_gap({"car"}), mileage_conflict(85_000)])
    assert [action.kind for action in merged] == ["seller_conflict", "missing_evidence"]


# ---------- the 24-month service rule (051c test 2, 051 AC-4, AC-5, AC-12) ----------


@pytest.mark.parametrize(
    ("visit", "expected"),
    [
        (date(2025, 12, 5), None),  # a year and a week ago: still earns the segment
        (date(2024, 12, 12), None),  # exactly 24 calendar months
        (date(2024, 12, 11), "service_gap"),  # one day past
    ],
)
def test_a_visit_earns_service_for_24_calendar_months(visit: date, expected: str | None) -> None:
    owned = DatePoint(date(2005, 3, 1))
    candidate = actions.service_candidate(owned, visit, "visit-1", TODAY)
    assert (candidate.kind if candidate else None) == expected


def test_after_24_months_the_seller_is_asked_once_from_the_day_after_the_visit() -> None:
    candidate = actions.service_candidate(
        DatePoint(date(2005, 3, 1)), date(2019, 6, 30), "visit-9", TODAY
    )
    assert candidate is not None
    assert candidate.prompt is True
    assert candidate.missing == (Period(DatePoint(date(2019, 7, 1)), DatePoint(TODAY)),)
    assert set(candidate.document_types) == {"garage_invoice"}


@pytest.mark.parametrize(
    ("owned_since", "kind", "prompt"),
    [
        (date(2024, 12, 12), "missing_evidence", False),  # exactly 24 months: quiet
        (date(2024, 12, 11), "service_gap", True),  # the next day: ask
        (date(2026, 12, 1), "missing_evidence", False),  # this month
    ],
)
def test_a_recent_owner_without_a_visit_sees_the_gap_quietly_until_month_24(
    owned_since: date, kind: str, prompt: bool
) -> None:
    candidate = actions.service_candidate(DatePoint(owned_since), None, None, TODAY)
    assert candidate is not None
    assert (candidate.kind, candidate.prompt) == (kind, prompt)


def test_month_precision_asks_only_once_24_months_are_certain() -> None:
    owned = DatePoint(date(2024, 12, 20), "month")
    quiet = actions.service_candidate(owned, None, None, TODAY)
    assert quiet is not None and quiet.prompt is False
    assert quiet.missing[0].start == DatePoint(date(2024, 12, 1), "month")
    last_quiet_day = actions.service_candidate(owned, None, None, date(2026, 12, 31))
    assert last_quiet_day is not None and last_quiet_day.prompt is False
    asked = actions.service_candidate(owned, None, None, date(2027, 1, 1))
    assert asked is not None and asked.prompt is True
    # Dismissing the quiet gap does not silence the one question asked after month 24.
    assert quiet.gap_key != asked.gap_key


def test_unknown_ownership_measures_from_the_last_visit_or_not_at_all() -> None:
    assert actions.service_candidate(None, None, None, TODAY) is None
    assert actions.service_candidate(None, date(2025, 1, 1), "visit-1", TODAY) is None
    late = actions.service_candidate(None, date(2024, 1, 1), "visit-1", TODAY)
    assert late is not None and late.kind == "service_gap"
    assert late.episode == "unknown"


def test_the_service_gap_survives_tomorrow_and_a_later_invoice_starts_a_new_one() -> None:
    owned = DatePoint(date(2005, 3, 1))
    first = actions.service_candidate(owned, date(2019, 6, 30), "visit-9", TODAY)
    tomorrow = actions.service_candidate(owned, date(2019, 6, 30), "visit-9", date(2026, 12, 13))
    assert first and tomorrow and first.gap_key == tomorrow.gap_key
    later = actions.service_candidate(owned, date(2025, 6, 1), "visit-10", TODAY)
    assert later is None
    much_later = actions.service_candidate(owned, date(2025, 6, 1), "visit-10", date(2027, 6, 2))
    assert much_later is not None and much_later.gap_key != first.gap_key


def test_add_months_clamps_to_the_end_of_a_shorter_month() -> None:
    assert actions.add_months(date(2024, 2, 29), 24) == date(2026, 2, 28)
    assert actions.add_months(date(2024, 8, 31), 6) == date(2025, 2, 28)
    assert actions.add_months(date(2024, 11, 30), 1) == date(2024, 12, 30)


# ---------- choices (051c wire contract) ----------


def service_gap_action() -> actions.Action:
    candidate = actions.service_candidate(
        DatePoint(date(2005, 3, 1)), date(2019, 6, 30), "visit-9", TODAY
    )
    assert candidate is not None
    return actions.merge_candidates([candidate])[0]


def test_dismiss_then_reopen() -> None:
    action = actions.merge_candidates([claims_gap({"car"})])[0]
    dismissed = actions.apply_choice(action, ActionState(), "dismiss", False)
    assert dismissed == ActionState(dismissed=True)
    assert actions.allowed_choices(action, dismissed) == {"reopen"}
    assert actions.apply_choice(action, dismissed, "reopen", False) == ActionState()


def test_a_repeated_choice_has_a_single_effect() -> None:
    action = actions.merge_candidates([claims_gap({"car"})])[0]
    dismissed = actions.apply_choice(action, ActionState(), "dismiss", False)
    assert actions.apply_choice(action, dismissed, "dismiss", False) == dismissed
    gap = service_gap_action()
    stored = actions.apply_choice(gap, ActionState(), "stored_unused", False)
    assert actions.apply_choice(gap, stored, "stored_unused", False) == stored


@pytest.mark.parametrize("choice", ["serviced_without_records", "stored_unused"])
def test_a_service_answer_can_be_reopened(choice: actions.Choice) -> None:
    gap = service_gap_action()
    answered = actions.apply_choice(gap, ActionState(), choice, False)
    assert answered == ActionState(response=choice)
    assert actions.apply_choice(gap, answered, "reopen", False) == ActionState()


def test_confirmed_missed_service_is_final_and_needs_confirmation() -> None:
    gap = service_gap_action()
    with pytest.raises(ChoiceRejected) as unconfirmed:
        actions.apply_choice(gap, ActionState(), "missed_service", False)
    assert (unconfirmed.value.status, unconfirmed.value.code) == (422, "confirmation_required")
    missed = actions.apply_choice(gap, ActionState(), "missed_service", True)
    assert actions.allowed_choices(gap, missed) == frozenset()
    with pytest.raises(ChoiceRejected) as reopen:
        actions.apply_choice(gap, missed, "reopen", False)
    assert (reopen.value.status, reopen.value.code) == (409, "invalid_badge_action")


def test_a_dismissed_service_gap_must_be_reopened_before_answering() -> None:
    gap = service_gap_action()
    dismissed = actions.apply_choice(gap, ActionState(), "dismiss", False)
    with pytest.raises(ChoiceRejected) as rejected:
        actions.apply_choice(gap, dismissed, "stored_unused", False)
    assert rejected.value.status == 409


@pytest.mark.parametrize(
    ("candidate", "choice"),
    [
        (claims_gap({"car"}), "missed_service"),
        (claims_gap({"car"}), "acknowledge_conflict"),
        (mileage_conflict(85_000), "dismiss"),
        (mileage_conflict(85_000), "stored_unused"),
    ],
)
def test_a_choice_outside_the_kind_is_unsupported(
    candidate: ActionCandidate, choice: actions.Choice
) -> None:
    action = actions.merge_candidates([candidate])[0]
    with pytest.raises(ChoiceRejected) as rejected:
        actions.apply_choice(action, ActionState(), choice, True)
    assert (rejected.value.status, rejected.value.code) == (422, "unsupported_choice")


def test_only_a_non_blocking_conflict_can_be_acknowledged() -> None:
    open_conflict = actions.merge_candidates([mileage_conflict(85_000)])[0]
    acknowledged = actions.apply_choice(open_conflict, ActionState(), "acknowledge_conflict", True)
    assert acknowledged == ActionState(response="acknowledge_conflict")
    blocking = actions.merge_candidates([mileage_conflict(85_000, blocking=True)])[0]
    assert actions.allowed_choices(blocking, ActionState()) == frozenset()
    with pytest.raises(ChoiceRejected) as rejected:
        actions.apply_choice(blocking, ActionState(), "acknowledge_conflict", True)
    assert rejected.value.status == 409


# ---------- claims requests and acknowledgements (051c tests 3 and 4) ----------


def test_the_audi_gets_one_request_for_the_uncovered_part_of_its_ownership() -> None:
    owned = DatePoint(date(2024, 7, 1), "month")
    uncovered = (Period(DatePoint(date(2024, 7, 1), "month"), DatePoint(date(2026, 7, 31))),)
    candidate = actions.claims_candidate(owned, uncovered, "claims-doc-1")
    assert candidate is not None
    assert candidate.missing == uncovered
    assert candidate.missing[0].start.on >= owned.on  # never the previous owner's period
    assert actions.claims_candidate(owned, (), "claims-doc-1") is None


def test_a_conflict_shows_both_sources() -> None:
    conflict = mileage_conflict(85_000)
    assert [value.source for value in conflict.source_values] == ["seller", "document"]
    assert conflict.document_types == ("odometer_photo",)
    assert conflict.reason_code == "mileage_contradicts_document"


def test_an_acknowledgement_covers_only_the_conflict_it_was_given_for() -> None:
    acknowledged = frozenset({mileage_conflict(85_000).gap_key})
    same = [mileage_conflict(85_000)]
    assert actions.acknowledged_conflicts(same, acknowledged) == acknowledged
    corrected = [mileage_conflict(85_000, seller_km=85_000)]
    assert actions.acknowledged_conflicts(corrected, acknowledged) == frozenset()
    replaced = [mileage_conflict(86_000)]
    assert actions.acknowledged_conflicts(replaced, acknowledged) == frozenset()


def test_a_blocking_conflict_is_never_acknowledged_away() -> None:
    blocking = mileage_conflict(85_000, blocking=True)
    assert actions.acknowledged_conflicts([blocking], frozenset({blocking.gap_key})) == set()
