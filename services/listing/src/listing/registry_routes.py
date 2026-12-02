"""GET /registry/plates/{plate} (G-8, G-9 first slice)."""

from __future__ import annotations

from fastapi import APIRouter
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB
from listing.registry import lookup_plate, normalize_plate
from listing.schemas import PlateLookupOut

router = APIRouter(tags=["registry"])


@router.get(
    "/registry/plates/{plate}",
    response_model=PlateLookupOut,
    responses=errors((422, "invalid_plate")),
)
def get_plate(plate: str, db: DB) -> PlateLookupOut:
    digits = normalize_plate(plate)
    if digits is None:
        raise ProblemError(
            422, "invalid_plate", "A plate is 7 or 8 digits; dashes and spaces are ignored."
        )
    result = lookup_plate(db, digits)
    return PlateLookupOut(outcome=result.outcome, plate=result.plate, car=result.car)
