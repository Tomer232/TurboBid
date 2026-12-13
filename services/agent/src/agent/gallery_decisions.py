"""Turn validated per-photo observations into one decision per gallery photo (056 J1).

The model only describes each photo. These rules decide, in the order J1 sets: is it a car
or a genuine vehicle detail, do make, model family and paint agree with the registry, is
there one unambiguous reference exterior, and is every other photo supported by it.
Uncertainty asks for a better photo; it never becomes a conflict.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import Field, StrictBool, StrictInt
from tb_common.colour_review import ReviewModel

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
from agent.vehicle_match import Comparison, compare_make, compare_model_family, compare_paint

ModelCheck = Literal["match", "conflict", "unknown", "not_visible"]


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


@dataclass
class _Draft:
    photo_id: uuid.UUID
    observation: PhotoObservation | None
    fields: FieldChecks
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
) -> FieldResult:
    if expected is None:
        return "unknown"
    if observed is None:
        # A match or conflict the model cannot name is not evidence either way.
        return "not_visible" if model_check == "not_visible" else "unknown"
    comparison = compare(expected, observed)
    if comparison == "compatible":
        return "match"
    if comparison == "conflict" and model_check == "conflict":
        return "conflict"
    return "unknown"


def field_checks(observation: PhotoObservation, vehicle: ExpectedVehicle) -> FieldChecks:
    paint = _field(vehicle.paint, observation.paint, observation.paint_check, compare_paint)
    if observation.shot_type == "interior":
        # Upholstery and trim are never body paint.
        paint = "not_visible"
    elif paint == "conflict" and (vehicle.official_colour_change or observation.quality != "good"):
        # A recorded repaint or doubtful light explains a difference; it is not a contradiction.
        paint = "unknown"
    return FieldChecks(
        make=_field(vehicle.make, observation.make, observation.make_check, compare_make),
        model=_field(
            vehicle.model_family,
            observation.model_family,
            observation.model_check,
            lambda expected, seen: compare_model_family(expected, seen, vehicle.make),
        ),
        paint=paint,
    )


def _paint_explained_by_change(draft: _Draft, vehicle: ExpectedVehicle) -> bool:
    observation = draft.observation
    return bool(
        vehicle.official_colour_change
        and vehicle.paint
        and observation
        and observation.paint
        and compare_paint(vehicle.paint, observation.paint) == "conflict"
    )


def _required_fields(vehicle: ExpectedVehicle) -> list[str]:
    required = []
    if vehicle.make is not None:
        required.append("make")
    if vehicle.model_family is not None:
        required.append("model")
    if vehicle.paint is not None and not vehicle.official_colour_change:
        required.append("paint")
    return required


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
    fields = draft.fields.model_dump()
    conflicts = [CONFLICT_REASONS[name] for name, result in fields.items() if result == "conflict"]
    if conflicts:
        draft.settle("rejected", conflicts, "replace")
        return
    if observation.contradiction:
        draft.settle("unclear", ["contradictory_cues"], "retake")
        return
    if observation.shot_type != "exterior":
        return
    if observation.vehicles == "none":
        draft.settle("unclear", ["unclear_subject"], "retake")
        return
    if observation.quality != "good":
        return
    required = _required_fields(vehicle)
    if vehicle.make is None and vehicle.model_family is None:
        # Without make and model only a legible plate can tie the car to the registry.
        if observation.plate != "readable" or any(fields[name] != "match" for name in required):
            return
        draft.role, draft.plate_required = "reference", True
        draft.settle("accepted", ["plate_check_required"], "none")
        return
    if all(fields[name] == "match" for name in required):
        draft.role = "reference"
        draft.settle("accepted", [], "none")


def _second_pass(draft: _Draft, references: dict[uuid.UUID, int]) -> None:
    """Every photo still open depends on a reference exterior in the same gallery."""
    observation = draft.observation
    assert observation is not None
    if not references:
        draft.settle("needs_reference", ["reference_required"], "add_reference")
        return
    connected = tuple(
        reference for reference, index in references.items() if index in observation.connects_to
    )
    if observation.shot_type == "exterior":
        if "match" not in draft.fields.model_dump().values():
            draft.settle("unclear", ["insufficient_support"], "retake")
            return
        draft.role, draft.supported_by = "exterior", connected or tuple(references)
        draft.settle("accepted", [], "none")
        return
    if not connected:
        draft.settle("unclear", ["no_connecting_evidence"], "retake")
        return
    draft.role, draft.supported_by = "detail", connected
    draft.settle("accepted", [], "none")


def _review(draft: _Draft, vehicle: ExpectedVehicle) -> PhotoReview:
    observation = draft.observation
    reasons = list(draft.reasons)
    if draft.decision == "accepted" and _paint_explained_by_change(draft, vehicle):
        reasons.append("colour_change_review")
    digits = None
    if (
        observation is not None
        and observation.plate == "readable"
        and observation.shot_type in ("exterior", "vehicle_detail")
        and observation.vehicles != "several"
    ):
        digits = observation.plate_digits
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
        fields=draft.fields,
        plate=PlateReading(
            visibility=observation.plate if observation else "not_visible", digits=digits
        ),
        plate_required=draft.plate_required,
        supported_by=list(draft.supported_by),
        reasons=reasons,
        action=draft.action,
    )


UNREADABLE_FIELDS = FieldChecks(make="unknown", model="unknown", paint="unknown")


def decide_gallery(
    photos: Sequence[ReviewedPhoto], vehicle: ExpectedVehicle
) -> tuple[list[PhotoReview], list[uuid.UUID]]:
    """One decision per photo, in the order given, and the IDs of the reference exteriors."""
    drafts = [
        _Draft(
            photo.photo_id,
            photo.observation,
            field_checks(photo.observation, vehicle) if photo.observation else UNREADABLE_FIELDS,
        )
        for photo in photos
    ]
    for draft in drafts:
        _first_pass(draft, vehicle)
    references = {
        draft.photo_id: draft.observation.photo
        for draft in drafts
        if draft.role == "reference" and draft.observation is not None
    }
    for draft in drafts:
        if draft.decision is None:
            _second_pass(draft, references)
    return [_review(draft, vehicle) for draft in drafts], list(references)
