"""Spec 051c: the private action policy over 051a evaluations, without a database.

All evidence is synthetic (disclosure_testkit).
"""

from dataclasses import replace
from datetime import date

import pytest
from disclosure_testkit import BASICS, claims_report, evaluate, garage, licence, odometer, routine
from listing import badge_actions as actions
from listing.badge_actions import Action, ActionState, ChoiceRejected, DatePoint, Period

pytestmark = pytest.mark.nodb


def merged(*documents, **options) -> list[Action]:
    return actions.merge_candidates(actions.candidates_from(evaluate(*documents, **options)))


def only(found: list[Action], item: str) -> Action:
    matching = [action for action in found if action.item == item]
    assert len(matching) == 1, [action.item for action in found]
    return matching[0]


def conflict(seller_km: int = 60_000, dashboard_km: int = 85_000) -> Action:
    candidate = actions.mileage_contradiction(seller_km, dashboard_km, "2024-07-15/day")
    assert candidate is not None
    return actions.merge_candidates([candidate])[0]


# ---------- one action per gap (051c test 1, 051 AC-2) ----------


def test_the_audi_gets_one_request_for_its_uncovered_claims_period() -> None:
    partial = claims_report(("2026-08-01", "2026-12-01"))
    claims = only(merged(*BASICS, garage(routine("2026-01-10")), partial), "claims_history")
    assert claims.missing == (Period(DatePoint(date(2024, 7, 15)), DatePoint(date(2026, 7, 31))),)
    assert claims.affected_groups == {"seller.claims", "car"}
    assert claims.document_types == ("claims_report",)
    assert claims.consequence == "disclosure_gain"


def test_every_claims_gap_shares_one_action() -> None:
    gaps = claims_report(("2024-10-01", "2025-06-30"), ("2026-01-01", "2026-11-01"))
    claims = only(merged(*BASICS, gaps), "claims_history")
    starts = [period.start.on for period in claims.missing]
    assert starts == [date(2024, 7, 15), date(2025, 7, 1), date(2026, 11, 2)]


def test_a_moving_daily_cutoff_keeps_the_gap_identity() -> None:
    today = only(merged(*BASICS), "claims_history")
    tomorrow = only(merged(*BASICS, today=date(2026, 12, 13)), "claims_history")
    assert today.gap_key == tomorrow.gap_key
    assert today.missing != tomorrow.missing


def test_new_claims_evidence_makes_a_distinct_gap() -> None:
    before = only(merged(*BASICS, claims_report(("2026-08-01", "2026-09-01"))), "claims_history")
    after = only(merged(*BASICS, claims_report(("2026-06-01", "2026-10-01"))), "claims_history")
    assert before.gap_key != after.gap_key


def test_missing_basics_are_listed_without_blocking() -> None:
    found = merged()
    assert {"vehicle_licence", "odometer_photo"} <= {action.item for action in found}
    assert not any(action.blocking for action in found)


def test_a_licence_contradicting_the_registry_shows_both_values() -> None:
    found = merged(licence(ownership_date="2023-03-01"), odometer())
    contradiction = only(found, "seller.licence_ownership_date_mismatch")
    assert contradiction.kind == "seller_conflict"
    assert [value.source for value in contradiction.source_values] == ["document", "registry"]
    assert found[0] == contradiction  # conflicts first
    assert contradiction.consequence == "seller_red"


# ---------- the service gap (051c test 2, 051 AC-4, AC-5, AC-12) ----------


@pytest.mark.parametrize(
    ("visit", "kind"),
    [
        ("2025-12-05", None),  # a year and a week ago: earns the segment
        ("2024-12-12", None),  # exactly 24 calendar months
        ("2024-12-11", "service_gap"),  # one day past: ask once
    ],
)
def test_a_visit_earns_service_for_24_calendar_months(visit: str, kind: str | None) -> None:
    found = merged(*BASICS, garage(routine(visit)), registry={"last_owner_since": "2005-03"})
    service = [action for action in found if action.item == "routine_service"]
    assert [action.kind for action in service] == ([kind] if kind else [])


def test_a_long_gap_offers_every_answer_and_keeps_the_old_visits() -> None:
    owned_2005 = {"last_owner_since": "2005-03"}
    found = merged(*BASICS, garage(routine("2019-06-30")), registry=owned_2005)
    gap = only(found, "routine_service")
    assert gap.prompt is True
    assert gap.allowed_choices == {
        "dismiss",
        "reopen",
        "serviced_without_records",
        "stored_unused",
        "missed_service",
    }
    assert gap.missing[0].start.on == date(2019, 6, 30)


@pytest.mark.parametrize(
    ("today", "kind", "prompt"),
    [
        (date(2026, 7, 15), "missing_evidence", False),  # exactly 24 months: quiet
        (date(2026, 7, 16), "service_gap", True),  # the next day: ask
    ],
)
def test_a_recent_owner_sees_the_gap_quietly_until_month_24(
    today: date, kind: str, prompt: bool
) -> None:
    service = only(merged(*BASICS, today=today), "routine_service")
    assert (service.kind, service.prompt) == (kind, prompt)


def test_the_quiet_and_the_asked_gap_are_different_actions() -> None:
    quiet = only(merged(*BASICS, today=date(2026, 7, 15)), "routine_service")
    asked = only(merged(*BASICS, today=date(2026, 12, 12)), "routine_service")
    # Dismissing the quiet gap does not silence the one question asked after month 24.
    assert quiet.gap_key != asked.gap_key


def test_unknown_ownership_asks_for_the_date_instead_of_service() -> None:
    found = merged(licence(ownership_date=None), odometer(), registry={"last_owner_since": None})
    assert "ownership_date" in {action.item for action in found}
    assert "routine_service" not in {action.item for action in found}


def test_a_later_invoice_starts_a_new_service_gap() -> None:
    owned = {"last_owner_since": "2005-03"}
    first = only(merged(*BASICS, garage(routine("2019-06-30")), registry=owned), "routine_service")
    later = garage(routine("2024-06-01"), key="later_invoice")
    second = merged(*BASICS, garage(routine("2019-06-30")), later, registry=owned)
    assert only(second, "routine_service").gap_key != first.gap_key


# ---------- mileage contradiction (051c test 3) ----------


def test_a_mileage_far_from_the_dashboard_is_a_conflict_with_both_sources() -> None:
    contradiction = conflict()
    assert [value.source for value in contradiction.source_values] == ["seller", "document"]
    assert contradiction.document_types == ("odometer_photo",)
    assert actions.mileage_contradiction(85_001, 85_000, "episode") is not None
    assert actions.mileage_contradiction(None, 85_000, "episode") is None


def test_an_acknowledgement_covers_only_the_conflict_it_was_given_for() -> None:
    acknowledged = frozenset({conflict().gap_key})
    assert actions.unacknowledged_conflicts([conflict()], acknowledged) == [conflict()]
    replaced = conflict(dashboard_km=86_000)
    assert actions.unacknowledged_conflicts([replaced], acknowledged) == [replaced]


def test_a_blocking_conflict_is_never_acknowledged_away() -> None:
    blocking = replace(conflict(), blocking=True)
    acknowledged = frozenset({blocking.gap_key})
    assert actions.unacknowledged_conflicts([blocking], acknowledged) == [blocking]
    assert actions.allowed_choices(blocking, ActionState()) == frozenset()
    with pytest.raises(ChoiceRejected) as rejected:
        actions.apply_choice(blocking, ActionState(), "acknowledge_conflict", True)
    assert rejected.value.status == 409


# ---------- choices (051c wire contract) ----------


def service_gap() -> Action:
    owned_2005 = {"last_owner_since": "2005-03"}
    return only(
        merged(*BASICS, garage(routine("2019-06-30")), registry=owned_2005), "routine_service"
    )


def test_dismiss_then_reopen() -> None:
    claims = only(merged(*BASICS), "claims_history")
    dismissed = actions.apply_choice(claims, ActionState(), "dismiss", False)
    assert dismissed == ActionState(dismissed=True)
    assert actions.allowed_choices(claims, dismissed) == {"reopen"}
    assert actions.apply_choice(claims, dismissed, "reopen", False) == ActionState()


def test_a_repeated_choice_has_a_single_effect() -> None:
    claims = only(merged(*BASICS), "claims_history")
    dismissed = actions.apply_choice(claims, ActionState(), "dismiss", False)
    assert actions.apply_choice(claims, dismissed, "dismiss", False) == dismissed
    stored = actions.apply_choice(service_gap(), ActionState(), "stored_unused", False)
    assert actions.apply_choice(service_gap(), stored, "stored_unused", False) == stored


@pytest.mark.parametrize("choice", ["serviced_without_records", "stored_unused"])
def test_a_service_answer_can_be_reopened(choice: actions.Choice) -> None:
    answered = actions.apply_choice(service_gap(), ActionState(), choice, False)
    assert answered == ActionState(response=choice)
    assert actions.apply_choice(service_gap(), answered, "reopen", False) == ActionState()


def test_confirmed_missed_service_is_final_and_needs_confirmation() -> None:
    gap = service_gap()
    with pytest.raises(ChoiceRejected) as unconfirmed:
        actions.apply_choice(gap, ActionState(), "missed_service", False)
    assert (unconfirmed.value.status, unconfirmed.value.code) == (422, "confirmation_required")
    missed = actions.apply_choice(gap, ActionState(), "missed_service", True)
    assert actions.allowed_choices(gap, missed) == frozenset()
    with pytest.raises(ChoiceRejected) as reopen:
        actions.apply_choice(gap, missed, "reopen", False)
    assert (reopen.value.status, reopen.value.code) == (409, "invalid_badge_action")


def test_a_dismissed_service_gap_must_be_reopened_before_answering() -> None:
    dismissed = actions.apply_choice(service_gap(), ActionState(), "dismiss", False)
    with pytest.raises(ChoiceRejected) as rejected:
        actions.apply_choice(service_gap(), dismissed, "stored_unused", False)
    assert rejected.value.status == 409


@pytest.mark.parametrize(
    ("kind", "choice"),
    [
        ("missing_evidence", "missed_service"),
        ("missing_evidence", "acknowledge_conflict"),
        ("seller_conflict", "dismiss"),
        ("seller_conflict", "stored_unused"),
    ],
)
def test_a_choice_outside_the_kind_is_unsupported(kind: str, choice: actions.Choice) -> None:
    action = conflict() if kind == "seller_conflict" else only(merged(*BASICS), "claims_history")
    with pytest.raises(ChoiceRejected) as rejected:
        actions.apply_choice(action, ActionState(), choice, True)
    assert (rejected.value.status, rejected.value.code) == (422, "unsupported_choice")


def test_a_non_blocking_conflict_can_be_acknowledged_once_confirmed() -> None:
    acknowledged = actions.apply_choice(
        replace(conflict(), item="ownership_date", blocking=False),
        ActionState(),
        "acknowledge_conflict",
        True,
    )
    assert acknowledged == ActionState(response="acknowledge_conflict")
    assert actions.allowed_choices(conflict(), acknowledged) == frozenset()
