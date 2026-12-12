"""051b. The complete boundary between private provenance and Car rules."""

from dataclasses import dataclass
from datetime import date
from typing import Literal


@dataclass(frozen=True)
class Event:
    on: date
    kind: Literal["mileage", "service", "repair", "safety", "claim"]
    value: str | int
    precision: Literal["day", "month"] = "day"
    incident: date | None = None
