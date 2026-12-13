"""Turn validated per-photo observations into one decision per gallery photo (056 J1).

The model only describes each photo. These rules decide, in the order J1 sets: is it a car
or a genuine vehicle detail, do make, model family and paint agree with the registry, does a
reference exterior qualify on its own, and is every other photo explicitly linked to one.
A field counts only when the model's check and the deterministic comparison agree. Where the
registry lacks a field, accepted photos are compared with the references and with each other
instead: a clearly different reading is held for review, never treated as a registry match or
conflict.
Uncertainty asks for a better photo or a review; it never becomes a conflict.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import Field, StrictBool, StrictInt
from tb_common.colour_review import ColourReviewOut, PairJudgements, ReviewModel

from agent.photo_evidence import (
    Action,
    Decision,
    ExpectedVehicle,
    FieldChecks,
    FieldResult,
    Limitation,
    ObservedName,
    ObservedVehicle,
    PaintLabel,
    PhotoReview,
    PlateDigits,
    PlateReading,
    PlateVisibility,
    Reason,
    Role,
    ShotType,
)
from agent.vehicle_match import (
    Comparison,
    compare_make,
    compare_model_family,
    compare_observed_families,
    compare_paint,
)

ModelCheck = Literal["match", "conflict", "unknown", "not_visible"]
# Why a paint reading did not become a plain match or conflict.
PaintNote = Literal["none", "licence_colour", "colour_review", "doubtful_light"]


class PhotoObservation(ReviewModel):
    """What the model reports for one photo, before any decision."""

    photo: StrictInt
    shot_type: ShotType
    vehicles: Literal["none", "one", "several"]
    quality: Literal["good", "dark", "blurred", "partial_crop"]
    make: ObservedName | None
    make_check: ModelCheck
    model_family: ObservedName | None
    model_check: ModelCheck
    paint: PaintLabel | None
    paint_check: ModelCheck
    plate: PlateVisibility
    plate_digits: PlateDigits | None
    connects_to: Annotated[list[StrictInt], Field(max_length=8)]
    contradiction: StrictBool


@dataclass(frozen=True)
class ReviewedPhoto:
    photo_id: uuid.UUID
    observation: PhotoObservation | None  # None: the stored image could not be opened


@dataclass(frozen=True)
class FieldReading:
    result: FieldResult
    # The model's check disagrees with what it named (a Q5 reported as a Q3 match).
    inconsistent: bool = False


@dataclass(frozen=True)
class PhotoReading:
    fields: FieldChecks
    inconsistent: bool
    paint_note: PaintNote


@dataclass
class _Draft:
    photo_id: uuid.UUID
    observation: PhotoObservation | None
    reading: PhotoReading
    decision: Decision | None = None
    role: Role = "none"
    reasons: tuple[Reason, ...] = ()
    action: Action = "none"
    plate_required: bool = False
    supported_by: tuple[uuid.UUID, ...] = ()

    def settle(
        self,
        decision: Decision,
        reasons: Sequence[Reason],
        action: Action,
    ) -> None:
        self.decision, self.reasons, self.action = decision, tuple(reasons), action


REFERENCE_ROLES: frozenset[Role] = frozenset({"reference"})
SECONDARY_ROLES: frozenset[Role] = frozenset({"exterior", "detail"})
VEHICLE_COUNTS = {"none": 0, "one": 1, "several": 2}
CONFLICT_REASONS: dict[str, Reason] = {
    "make": "make_conflict",
    "model": "model_conflict",
    "paint": "paint_conflict",
}


def gallery_limitations(vehicle: ExpectedVehicle) -> list[Limitation]:
    limitations: list[Limitation] = []
    if vehicle.make is None:
        limitations.append("registry_make_missing")
    if vehicle.model_family is None:
        limitations.append("registry_model_missing")
    if vehicle.paint is None:
        limitations.append("registry_paint_missing")
    if vehicle.official_colour_change:
        limitations.append("colour_change_recorded")
    return limitations


def _field(
    expected: str | None,
    observed: str | None,
    model_check: ModelCheck,
    compare: Callable[[str, str], Comparison],
) -> FieldReading:
    if expected is None:
        return FieldReading("unknown")
    if observed is None:
        # A match or conflict the model cannot name is not evidence either way.
        return FieldReading("not_visible" if model_check == "not_visible" else "unknown")
    comparison = compare(expected, observed)
    if comparison == "uncertain":
        # A less specific family ("Range Rover" for an Evoque) is neither match nor conflict.
        return FieldReading("unknown")
    if model_check not in ("match", "conflict"):
        # A reported unknown never turns into a match because the name happens to agree, and a
        # name that differs from the registry (a Q5 for a Q3) still contradicts it.
        return FieldReading("unknown", inconsistent=comparison == "conflict")
    if (comparison == "compatible") != (model_check == "match"):
        return FieldReading("unknown", inconsistent=True)
    return FieldReading(model_check)


def _paint_reading(
    observation: PhotoObservation, vehicle: ExpectedVehicle
) -> tuple[FieldReading, PaintNote]:
    if observation.shot_type == "interior":
        # Upholstery and trim are never body paint.
        return FieldReading("not_visible"), "none"
    observed = observation.paint
    if (
        vehicle.official_colour_change
        and vehicle.paint
        and observed
        and compare_paint(vehicle.paint, observed) == "conflict"
    ):
        # A flag alone proves no colour: only the verified licence colour explains a change,
        # and it counts only when the model also reports a definite reading.
        licence = vehicle.licence_paint
        if not licence or compare_paint(licence, observed) != "compatible":
            return FieldReading("unknown"), "colour_review"
        if observation.paint_check in ("match", "conflict"):
            return FieldReading("match"), "licence_colour"
        return FieldReading("unknown"), "none"
    reading = _field(vehicle.paint, observed, observation.paint_check, compare_paint)
    if reading.result == "conflict" and observation.quality != "good":
        # Doubtful light explains a different shade; it is not a contradiction.
        return FieldReading("unknown"), "doubtful_light"
    return reading, "none"


def read_photo(observation: PhotoObservation, vehicle: ExpectedVehicle) -> PhotoReading:
    make = _field(vehicle.make, observation.make, observation.make_check, compare_make)
    model = _field(
        vehicle.model_family,
        observation.model_family,
        observation.model_check,
        lambda expected, seen: compare_model_family(expected, seen, vehicle.make),
    )
    paint, paint_note = _paint_reading(observation, vehicle)
    return PhotoReading(
        fields=FieldChecks(make=make.result, model=model.result, paint=paint.result),
        inconsistent=make.inconsistent or model.inconsistent or paint.inconsistent,
        paint_note=paint_note,
    )


def _plate_identifies(vehicle: ExpectedVehicle) -> bool:
    """When the registry lacks make or model family only a legible plate ties a photo to the
    car, and listing-service must confirm it."""
    return vehicle.make is None or vehicle.model_family is None


def _qualifies_as_reference(draft: _Draft, vehicle: ExpectedVehicle) -> bool:
    observation = draft.observation
    assert observation is not None
    fields = draft.reading.fields.model_dump()
    known = {"make": vehicle.make, "model": vehicle.model_family, "paint": vehicle.paint}
    if any(fields[name] != "match" for name, value in known.items() if value is not None):
        return False
    return not _plate_identifies(vehicle) or observation.plate == "readable"


def _first_pass(draft: _Draft, vehicle: ExpectedVehicle) -> None:
    """Settle what does not depend on another photo; mark reference exteriors."""
    observation = draft.observation
    if observation is None:
        draft.settle("unclear", ["image_unreadable"], "replace")
        return
    if observation.shot_type == "non_vehicle":
        draft.settle("rejected", ["non_vehicle_content"], "replace")
        return
    if observation.shot_type == "document_or_screenshot":
        draft.settle("rejected", ["screenshot_or_document"], "replace")
        return
    if observation.shot_type == "unclear":
        draft.settle("unclear", ["unclear_subject"], "retake")
        return
    if observation.quality in ("dark", "blurred"):
        draft.settle("unclear", ["poor_image"], "retake")
        return
    if observation.vehicles == "several":
        draft.settle("unclear", ["multiple_vehicles"], "retake")
        return
    fields = draft.reading.fields.model_dump()
    conflicts = [CONFLICT_REASONS[name] for name, result in fields.items() if result == "conflict"]
    if conflicts:
        draft.settle("rejected", conflicts, "replace")
        return
    if observation.contradiction or draft.reading.inconsistent:
        draft.settle("unclear", ["contradictory_cues"], "retake")
        return
    if draft.reading.paint_note == "colour_review":
        draft.settle("unclear", ["colour_change_review"], "retake")
        return
    if draft.reading.paint_note == "doubtful_light":
        draft.settle("unclear", ["poor_image"], "retake")
        return
    if observation.shot_type != "exterior":
        return
    if observation.vehicles == "none":
        draft.settle("unclear", ["unclear_subject"], "retake")
        return
    if observation.quality == "good" and _qualifies_as_reference(draft, vehicle):
        draft.role = "reference"
        draft.plate_required = _plate_identifies(vehicle)
        draft.settle("accepted", ["plate_check_required"] if draft.plate_required else [], "none")


def _body_paint(observation: PhotoObservation) -> PaintLabel | None:
    return None if observation.shot_type == "interior" else observation.paint


def _disagrees(first: PhotoObservation, second: PhotoObservation, vehicle: ExpectedVehicle) -> bool:
    """Whether two photos name clearly different values for a field the registry lacks. An
    absent reading, a less specific family or a trim suffix is no disagreement; known fields
    are compared with the registry instead."""
    makes = (
        vehicle.make is None
        and first.make is not None
        and second.make is not None
        and compare_make(first.make, second.make) == "conflict"
    )
    families = (
        vehicle.model_family is None
        and first.model_family is not None
        and second.model_family is not None
        and compare_observed_families(
            first.model_family,
            vehicle.make or first.make,
            second.model_family,
            vehicle.make or second.make,
        )
        == "conflict"
    )
    first_paint, second_paint = _body_paint(first), _body_paint(second)
    paints = (
        vehicle.paint is None
        and first_paint is not None
        and second_paint is not None
        and compare_paint(first_paint, second_paint) == "conflict"
    )
    return makes or families or paints


def _hold_contradictory_peers(
    drafts: Sequence[_Draft], roles: frozenset[Role], vehicle: ExpectedVehicle
) -> None:
    """Accepted photos of the same standing that contradict each other where the registry is
    silent leave no authority to pick one: hold each for review, whatever the order, majority,
    link or plate. Photos already withheld take no part, so they cannot unseat a valid one."""
    candidates = [draft for draft in drafts if draft.decision == "accepted" and draft.role in roles]
    held = [
        draft
        for draft in candidates
        if any(
            other is not draft and _disagrees(draft.observation, other.observation, vehicle)
            for other in candidates
        )
    ]
    for draft in held:
        draft.role, draft.plate_required, draft.supported_by = "none", False, ()
        draft.settle("unclear", ["contradictory_cues"], "retake")


def _identifies_secondary_exterior(draft: _Draft, vehicle: ExpectedVehicle) -> bool:
    """A shared paint colour identifies nothing: a secondary exterior needs a matching make
    or model family, or a legible plate when the registry names neither."""
    observation = draft.observation
    assert observation is not None
    if vehicle.make is None and vehicle.model_family is None:
        return observation.plate == "readable"
    return "match" in (draft.reading.fields.make, draft.reading.fields.model)


def _second_pass(
    draft: _Draft,
    references: dict[uuid.UUID, PhotoObservation],
    links: set[frozenset[int]],
    vehicle: ExpectedVehicle,
) -> None:
    """Every photo still open needs a direct link to a reference exterior in the same gallery
    and no reading that contradicts the references where the registry is silent."""
    observation = draft.observation
    assert observation is not None
    if not references:
        draft.settle("needs_reference", ["reference_required"], "add_reference")
        return
    if any(_disagrees(observation, reference, vehicle) for reference in references.values()):
        draft.settle("unclear", ["contradictory_cues"], "retake")
        return
    is_exterior = observation.shot_type == "exterior"
    if is_exterior and not _identifies_secondary_exterior(draft, vehicle):
        draft.settle("unclear", ["insufficient_support"], "retake")
        return
    linked = tuple(
        reference
        for reference, seen in references.items()
        if frozenset((seen.photo, observation.photo)) in links
    )
    if not linked:
        draft.settle("unclear", ["no_connecting_evidence"], "retake")
        return
    draft.supported_by = linked
    if not is_exterior:
        draft.role = "detail"
        draft.settle("accepted", [], "none")
        return
    draft.role = "exterior"
    draft.plate_required = vehicle.make is None and vehicle.model_family is None
    draft.settle("accepted", ["plate_check_required"] if draft.plate_required else [], "none")


def _review(draft: _Draft) -> PhotoReview:
    observation = draft.observation
    reasons = list(draft.reasons)
    if draft.decision == "accepted" and draft.reading.paint_note == "licence_colour":
        reasons.append("colour_change_review")
    assert draft.decision is not None
    return PhotoReview(
        photo_id=draft.photo_id,
        decision=draft.decision,
        role=draft.role,
        shot_type=observation.shot_type if observation else "unclear",
        main_vehicle_count=VEHICLE_COUNTS[observation.vehicles] if observation else 0,
        observed=ObservedVehicle(
            make=observation.make if observation else None,
            model_family=observation.model_family if observation else None,
            paint=observation.paint if observation else None,
        ),
        fields=draft.reading.fields,
        # The parser admits digits only for a single main vehicle's fully legible plate.
        plate=PlateReading(
            visibility=observation.plate if observation else "not_visible",
            digits=observation.plate_digits if observation else None,
        ),
        plate_required=draft.plate_required,
        supported_by=list(draft.supported_by),
        reasons=reasons,
        action=draft.action,
    )


UNREADABLE = PhotoReading(
    fields=FieldChecks(make="unknown", model="unknown", paint="unknown"),
    inconsistent=False,
    paint_note="none",
)


def _links(drafts: Sequence[_Draft]) -> set[frozenset[int]]:
    """Photo pairs the model explicitly connected, from either side."""
    return {
        frozenset((draft.observation.photo, other))
        for draft in drafts
        if draft.observation is not None
        for other in draft.observation.connects_to
    }


def decide_gallery(
    photos: Sequence[ReviewedPhoto], vehicle: ExpectedVehicle
) -> tuple[list[PhotoReview], list[uuid.UUID]]:
    """One decision per photo, in the order given, and the IDs of the reference exteriors."""
    drafts = [
        _Draft(
            photo.photo_id,
            photo.observation,
            read_photo(photo.observation, vehicle) if photo.observation else UNREADABLE,
        )
        for photo in photos
    ]
    for draft in drafts:
        _first_pass(draft, vehicle)
    # References first, so a secondary photo is compared with surviving references only.
    _hold_contradictory_peers(drafts, REFERENCE_ROLES, vehicle)
    references = {
        draft.photo_id: draft.observation
        for draft in drafts
        if draft.role == "reference" and draft.observation is not None
    }
    links = _links(drafts)
    for draft in drafts:
        if draft.decision is None:
            _second_pass(draft, references, links, vehicle)
    _hold_contradictory_peers(drafts, SECONDARY_ROLES, vehicle)
    return [_review(draft) for draft in drafts], list(references)


def supported_paint_evidence(
    evidence: ColourReviewOut,
    photos: Sequence[ReviewedPhoto],
    reviews: Sequence[PhotoReview],
) -> ColourReviewOut:
    """Keep a usable aggregate paint only when every photo it cites is an accepted, clear
    exterior showing a compatible paint; otherwise withhold it as uncertain. An interior,
    an unrelated or refused photo or an unreadable file cannot establish paint."""
    if evidence.outcome != "usable":
        return evidence
    for index in evidence.photo_indices:
        observation, review = photos[index - 1].observation, reviews[index - 1]
        if not (
            observation is not None
            and review.decision == "accepted"
            and observation.shot_type == "exterior"
            and observation.quality == "good"
            and observation.paint is not None
            and (
                evidence.paint is None
                or compare_paint(evidence.paint, observation.paint) != "conflict"
            )
        ):
            return ColourReviewOut(
                outcome="uncertain",
                paint=None,
                photo_indices=[],
                pairs=PairJudgements(
                    photos_licence="uncertain",
                    photos_registry="uncertain",
                    licence_registry=evidence.pairs.licence_registry,
                ),
            )
    return evidence
