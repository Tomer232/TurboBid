"""A listing's model key and its model's statistics (G-13, C-19).

The statistics describe the model, never this car: they are shown beside the badges and
never read by the badge rules (spec 016 MS-2).
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from listing.models import ModelStats
from listing.schemas import ListingModelStatsOut, ModelRef


def model_ref(car: dict) -> ModelRef | None:
    """The car's model key; None when the registry has no model details (a personal import)."""
    if car.get("make_code") is None or car.get("model_code") is None or car.get("year") is None:
        return None
    return ModelRef(make_code=car["make_code"], model_code=car["model_code"], year=car["year"])


def listing_model_stats(db: Session, car: dict) -> ListingModelStatsOut | None:
    """MS-1: the statistics of the car's model, or None when it has no key or no statistics."""
    key = model_ref(car)
    if key is None:
        return None
    row = db.get(ModelStats, (key.make_code, key.model_code, key.year))
    if row is None:
        return None
    return ListingModelStatsOut.model_validate(row, from_attributes=True)
