"""065Q: what makes a listed car a credible family car, from the Ministry catalog alone.

"Family car" (״רכב משפחתי״) keeps the five-seat default of 048 B072, but five seats alone
never make a family car. A car qualifies only on catalog evidence of a family body and,
where the catalog states them, rear doors and a size class above a city car.

Evidence the catalog can give, by catalog key (docs/data/israel-vehicle-data.md):

- `body_type` (merkav): sedan, station wagon, SUV and MPV are family bodies. A hatchback is
  one only with known rear doors and a known size class, since city minis are hatchbacks.
  Coupé, convertible, pickup, van and other bodies are not.
- `catalog.mispar_dlatot`, doors (count): fewer than four means no rear doors.
- `weight_kg` (mishkal_kolel), maximum gross weight (kg): the only rankable size-class
  figure. It is a weight rating, not a dimension, and says nothing about interior or boot
  room. Below `CITY_CAR_MAX_GROSS_KG` the car is a city car.
- `seats`: read only by the seat filter; the buyer's own seat count always wins.

The catalog has no wheelbase, length, width or boot volume, and its height (`gova`) has an
unverified unit, so none of them is used. Missing, stale or conflicting evidence never
counts for a car: a value that is not known is not guessed. Child-seat fit is never
inferred.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

from listing.catalog_evidence import CatalogEvidence, EvidenceState
from listing.schemas import FindFiltersResult, UnsupportedRequest

# 048 B072 (Tomer, 12 Dec 2026): a family car seats at least five unless the buyer says.
FAMILY_CAR_SEATS = 5
REQUIRED_FAMILY = UnsupportedRequest(topic="family", required=True)

BODY_TYPE = "body_type"
DOORS = "catalog.mispar_dlatot"
GROSS_WEIGHT = "weight_kg"
FAMILY_CATALOG_KEYS = (BODY_TYPE, DOORS, "seats", GROSS_WEIGHT)

FAMILY_BODIES = frozenset({"sedan", "station", "suv", "mpv"})
HATCHBACK = "hatchback"
MIN_FAMILY_DOORS = 4
# City minis (Picanto, i10, Aygo, Up, Spark, Space Star) are rated about 1,250-1,450 kg;
# superminis and compact family hatchbacks (Rio, Yaris, i20, Golf, i30) 1,500 kg and up.
CITY_CAR_MAX_GROSS_KG = 1_499


@dataclass(frozen=True)
class FamilyFit:
    """A car the catalog shows to be a family car, and the known evidence that shows it,
    in the order the reason line gives it."""

    facts: tuple[CatalogEvidence, ...]
    gross_weight_kg: int | None

    @property
    def evidence(self) -> tuple[int]:
        """The ranking key among family cars, larger first: the gross weight rating, the
        one size-class figure the catalog gives. Unknown ranks last."""
        return (self.gross_weight_kg or 0,)


def read_family_request(wanted: FindFiltersResult) -> tuple[FindFiltersResult, bool]:
    """048 B072, 065Q: a required family car is answered here, never asked about. It means
    at least 5 seats unless the buyer gave a seat count, which wins. Returns the request
    without the family requirement, and whether family intent applies."""
    if REQUIRED_FAMILY not in wanted.unsupported:
        return wanted, False
    unsupported = [request for request in wanted.unsupported if request != REQUIRED_FAMILY]
    update: dict[str, object] = {"unsupported": unsupported}
    if wanted.filters.min_seats is None and wanted.constraints.max_seats is None:
        update["filters"] = wanted.filters.model_copy(update={"min_seats": FAMILY_CAR_SEATS})
    return wanted.model_copy(update=update), True


def _known(evidence: Mapping[str, CatalogEvidence], key: str) -> CatalogEvidence | None:
    reading = evidence.get(key)
    return reading if reading is not None and reading.state is EvidenceState.known else None


def family_fit(evidence: Mapping[str, CatalogEvidence]) -> FamilyFit | None:
    """The family evidence of one listing's catalog row, or None when the catalog does not
    show a family car: no known family body, no rear doors, or a city car's weight rating.
    A hatchback needs both its doors and its weight known."""
    body = _known(evidence, BODY_TYPE)
    doors = _known(evidence, DOORS)
    weight = _known(evidence, GROSS_WEIGHT)
    if body is None or body.value not in FAMILY_BODIES | {HATCHBACK}:
        return None
    if body.value == HATCHBACK and (doors is None or weight is None):
        return None
    if doors is not None and int(doors.value) < MIN_FAMILY_DOORS:
        return None
    if weight is not None and int(weight.value) <= CITY_CAR_MAX_GROSS_KG:
        return None
    facts = tuple(reading for reading in (body, doors, weight) if reading is not None)
    return FamilyFit(facts=facts, gross_weight_kg=int(weight.value) if weight else None)
