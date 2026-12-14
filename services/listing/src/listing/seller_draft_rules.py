"""What a private seller draft may hold, what it still needs, and where the seller resumes
(059F PD-1, PD-3, PD-4).

A change is checked against the stored values with the same rules as the sell form (L-16,
L-20, LS-8 to LS-10) and then applied whole or not at all. A value is never adjusted to fit
another: a conflict is a field error. A reserve given before the starting price waits for it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from tb_common.errors import ProblemError

from listing.auction_rules import reserve_price_too_high, starting_price_problem
from listing.listing_title import LOCALES, automatic_title
from listing.listings import (
    CUSTOM_END_MAX_AHEAD,
    CUSTOM_END_MIN_AHEAD,
    below_registry_reading,
    car_without_vin,
    reserve_below_start,
)
from listing.models import DraftStep, Duration, SellerDraft
from listing.schemas import (
    DraftDescriptionIn,
    DraftFileOut,
    DraftTitleSources,
    LocalizedText,
    SellDraftOut,
    SellDraftPatchIn,
    SellDraftSummary,
    SellDraftTerms,
)

TERM_FIELDS = ("mileage", "starting_price", "reserve_price", "duration", "custom_ends_at")
REQUIRED_TERMS = ("mileage", "starting_price", "duration")
NOT_NULLABLE = ("title_overrides", "deferred_steps", "gallery_order")
EVIDENCE = frozenset({"odometer", "document"})
REVIEW = "review"


@dataclass(frozen=True)
class FieldProblem:
    field: str
    code: str
    message: str | None = None


# ---------- what is missing and what comes next ----------


def missing_terms(draft: SellerDraft) -> list[str]:
    """The terms a listing cannot be created without, in the order the chat asks them."""
    missing = [name for name in REQUIRED_TERMS if getattr(draft, name) is None]
    if draft.duration == Duration.custom.value and draft.custom_ends_at is None:
        missing.append("custom_ends_at")
    return missing


def step_done(draft: SellerDraft, step: DraftStep, attached: frozenset[str]) -> bool:
    """`attached` holds the purposes of the draft's files (059G)."""
    if step == DraftStep.photos:
        return "gallery" in attached
    if step == DraftStep.documents:
        return bool(attached & EVIDENCE)
    if step == DraftStep.duration:
        return draft.duration is not None and "custom_ends_at" not in missing_terms(draft)
    return getattr(draft, step.value) is not None


def next_step(draft: SellerDraft, attached: frozenset[str] = frozenset()) -> str:
    """PD-4: the first step neither done nor deferred, from server state alone."""
    for step in DraftStep:
        if not step_done(draft, step, attached) and step.value not in draft.deferred_steps:
            return step.value
    return REVIEW


# ---------- checking and applying a change ----------


def _terms_after(draft: SellerDraft, changes: dict[str, Any]) -> dict[str, Any]:
    terms = {name: changes.get(name, getattr(draft, name)) for name in TERM_FIELDS}
    # LS-9 as on the listing: leaving `custom` drops a custom end that was not resent.
    if "custom_ends_at" not in changes and terms["duration"] != Duration.custom.value:
        terms["custom_ends_at"] = None
    return terms


def _price_problems(changes: dict[str, Any], terms: dict[str, Any]) -> list[FieldProblem]:
    problems = []
    if changes.get("starting_price") is not None:
        code = starting_price_problem(changes["starting_price"])
        if code is not None:
            problems.append(FieldProblem("starting_price", code))
    if reserve_price_too_high(changes.get("reserve_price")):
        problems.append(FieldProblem("reserve_price", "reserve_price_too_high"))
    price_changed = "starting_price" in changes or "reserve_price" in changes
    if (
        price_changed
        and terms["starting_price"] is not None
        and reserve_below_start(terms["starting_price"], terms["reserve_price"])
    ):
        field = "reserve_price" if "reserve_price" in changes else "starting_price"
        problems.append(FieldProblem(field, "reserve_below_start"))
    return problems


def _custom_end_problems(
    changes: dict[str, Any], terms: dict[str, Any], now: datetime
) -> list[FieldProblem]:
    custom_ends_at = changes.get("custom_ends_at")
    if custom_ends_at is None:
        return []
    if terms["duration"] != Duration.custom.value:
        return [FieldProblem("custom_ends_at", "validation_error", "only_with_custom_duration")]
    if not CUSTOM_END_MIN_AHEAD <= custom_ends_at - now <= CUSTOM_END_MAX_AHEAD:
        return [FieldProblem("custom_ends_at", "custom_end_out_of_range")]
    return []


def change_problems(
    draft: SellerDraft, changes: dict[str, Any], terms: dict[str, Any], now: datetime
) -> list[FieldProblem]:
    problems = [
        FieldProblem(name, "validation_error", "null_not_allowed")
        for name in NOT_NULLABLE
        if name in changes and changes[name] is None
    ]
    mileage = changes.get("mileage")
    if mileage is not None and below_registry_reading(draft.car, mileage):
        problems.append(FieldProblem("mileage", "mileage_below_registry"))
    return problems + _price_problems(changes, terms) + _custom_end_problems(changes, terms, now)


def raise_field_problems(problems: list[FieldProblem]) -> None:
    """422 with the first problem's code and every problem by field; nothing is saved."""
    raise ProblemError(
        422,
        problems[0].code,
        "Some values cannot be saved. The draft is unchanged.",
        errors=[{"field": p.field, "message": p.message or p.code} for p in problems],
    )


def _stored_values(draft: SellerDraft) -> tuple[Any, ...]:
    return tuple(
        getattr(draft, name)
        for name in (
            *TERM_FIELDS,
            "title_override_he",
            "title_override_en",
            "description_he",
            "description_en",
            "deferred_steps",
        )
    )


def _apply_texts(draft: SellerDraft, body: SellDraftPatchIn) -> None:
    if body.title_overrides is not None:
        for locale in body.title_overrides.model_fields_set:
            setattr(draft, f"title_override_{locale}", body.title_overrides.text_for(locale))
    if "description" in body.model_fields_set:
        _apply_description(draft, body.description)


def _apply_description(draft: SellerDraft, sent: DraftDescriptionIn | None) -> None:
    """PD-3: the languages sent replace their saved text and the other is kept exactly. An
    empty language takes the other one's text; both empty, or null, clear the description."""
    if sent is None:
        draft.description_he = draft.description_en = None
        return
    he = sent.he if "he" in sent.model_fields_set else draft.description_he or ""
    en = sent.en if "en" in sent.model_fields_set else draft.description_en or ""
    if not (he or en):
        draft.description_he = draft.description_en = None
        return
    draft.description_he = he or en
    draft.description_en = en or he


def apply_changes(draft: SellerDraft, body: SellDraftPatchIn, now: datetime) -> bool:
    """PD-3: every sent field is checked first; then all are applied. True when a stored
    value changed, so one logical edit is one revision."""
    changes = body.model_dump(exclude_unset=True, exclude={"expected_revision", "operation_id"})
    terms = _terms_after(draft, changes)
    problems = change_problems(draft, changes, terms, now)
    if problems:
        raise_field_problems(problems)
    before = _stored_values(draft)
    for name, value in terms.items():
        setattr(draft, name, value)
    _apply_texts(draft, body)
    if body.deferred_steps is not None:
        chosen = set(body.deferred_steps)
        draft.deferred_steps = [step.value for step in DraftStep if step.value in chosen]
    return _stored_values(draft) != before


# ---------- what the owner sees ----------


def _title(draft: SellerDraft, locale: str) -> tuple[str, str]:
    override = getattr(draft, f"title_override_{locale}")
    if override:
        return override, "manual"
    return automatic_title(draft.car, locale), "automatic"


def draft_title(draft: SellerDraft) -> LocalizedText:
    return LocalizedText(**{locale: _title(draft, locale)[0] for locale in LOCALES})


def draft_out(
    draft: SellerDraft, now: datetime, files: Sequence[DraftFileOut] = ()
) -> SellDraftOut:
    has_description = draft.description_he is not None
    attached = frozenset(f.purpose for f in files)
    return SellDraftOut(
        id=draft.id,
        revision=draft.revision,
        car=car_without_vin(draft.car),
        title=draft_title(draft),
        title_source=DraftTitleSources(**{locale: _title(draft, locale)[1] for locale in LOCALES}),
        title_automatic=LocalizedText(
            **{locale: automatic_title(draft.car, locale) for locale in LOCALES}
        ),
        terms=SellDraftTerms(**{name: getattr(draft, name) for name in TERM_FIELDS}),
        description=(
            LocalizedText(he=draft.description_he, en=draft.description_en)
            if has_description
            else None
        ),
        deferred_steps=list(draft.deferred_steps),
        missing=missing_terms(draft),
        next_step=next_step(draft, attached),
        files=list(files),
        created_at=draft.created_at,
        saved_at=draft.updated_at,
        server_time=now,
    )


def draft_summary(draft: SellerDraft, attached: frozenset[str]) -> SellDraftSummary:
    return SellDraftSummary(
        id=draft.id,
        car_name=draft_title(draft),
        revision=draft.revision,
        saved_at=draft.updated_at,
        next_step=next_step(draft, attached),
        missing=missing_terms(draft),
    )
