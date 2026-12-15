"""065Q: what makes a listed car a credible family car, from verified catalog evidence.

"Family car" (״רכב משפחתי״) keeps the five-seat default of 048 B072, but five seats alone
never make a family car. Family evidence comes from the Ministry catalog, by catalog key
(docs/data/israel-vehicle-data.md):

- `body_type` (merkav): sedan, station wagon, SUV and MPV are family bodies. A hatchback
  is not family evidence on its own, since city minis are hatchbacks too; it needs a
  corroborated size or segment, which the catalog does not give. Coupé, convertible,
  pickup, van and other bodies are no family car.
- `catalog.mispar_dlatot`, doors (count): four or more is rear-door access; fewer means
  no rear doors and no family car.
- `seats` (count): five or more is family seating. The buyer's own seat count is applied
  by the seat filter and always wins.

Evidence priority, strongest first: family body, rear-door access, family seating. A car
earns a point only for evidence the catalog states; missing, stale or conflicting values
earn nothing. Find requires a verified family body (`suitable`) and rejects known
door counts below four. Missing optional door evidence is fine. Without reliable size
or segment data this can miss suitable hatchbacks.

The catalog has no wheelbase, length, width or boot volume, its height (`gova`) has an
unverified unit, and its gross weight rating is no dimension, so none of them is used.
The catalog lists no child-seat anchors, and child-seat fit is never inferred.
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
SEATS = "seats"
FAMILY_CATALOG_KEYS = (BODY_TYPE, DOORS, SEATS)

FAMILY_BODIES = frozenset({"sedan", "station", "suv", "mpv"})
# A hatchback can be a family car, but its body alone does not show it.
POSSIBLE_FAMILY_BODIES = FAMILY_BODIES | {"hatchback"}
MIN_FAMILY_DOORS = 4


@dataclass(frozen=True)
class FamilyFit:
    """A car the catalog does not rule out as a family car, and the known evidence for it,
    in priority order. A car with no evidence keeps an empty `facts`."""

    facts: tuple[CatalogEvidence, ...]

    @property
    def evidence(self) -> tuple[int, int, int]:
        """The ranking key among family matches, larger first: one point each for a family
        body, rear-door access and family seating, in that priority."""
        keys = {fact.key for fact in self.facts}
        return (int(BODY_TYPE in keys), int(DOORS in keys), int(SEATS in keys))

    @property
    def suitable(self) -> bool:
        """Whether the catalog shows a family body. Rear doors alone do not count, since
        five-door city minis have them too; without size data a hatchback stays out."""
        return any(fact.key == BODY_TYPE for fact in self.facts)

    @property
    def reasons(self) -> tuple[CatalogEvidence, ...]:
        """The facts a card states. Seats are left out: the seat filter already shows them."""
        return tuple(fact for fact in self.facts if fact.key != SEATS)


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
    """The family evidence of one listing's catalog row, or None when the catalog rules
    the car out: a known non-family body or fewer than four known doors."""
    body = _known(evidence, BODY_TYPE)
    doors = _known(evidence, DOORS)
    seats = _known(evidence, SEATS)
    if body is not None and body.value not in POSSIBLE_FAMILY_BODIES:
        return None
    if doors is not None and int(doors.value) < MIN_FAMILY_DOORS:
        return None
    facts = (
        body if body is not None and body.value in FAMILY_BODIES else None,
        doors,
        seats if seats is not None and int(seats.value) >= FAMILY_CAR_SEATS else None,
    )
    return FamilyFit(facts=tuple(fact for fact in facts if fact is not None))
