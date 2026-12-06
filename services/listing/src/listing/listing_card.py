"""The listing card text (R-5, spec 006a K-1): a fixed template over the listing's facts.

No model call. Badge and reason labels come from the web app's message catalogues
(K-2), the same files the web UI, emails and MCP results read.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any

from listing.badge_rules import BadgeResult

MESSAGES_DIR = Path(__file__).resolve().parents[4] / "web" / "messages"
LOCALES = ("he", "en")


@cache
def catalogue(locale: str) -> dict[str, Any]:
    return json.loads((MESSAGES_DIR / f"{locale}.json").read_text(encoding="utf-8"))


def label(locale: str, key: str) -> str:
    """A catalogue entry by its dotted key, for example `badge_rules.history.clean`."""
    entry: Any = catalogue(locale)
    for part in key.split("."):
        entry = entry[part]
    return entry


def _both(key: str) -> str:
    """The Hebrew label, then the English one."""
    return " / ".join(label(locale, key) for locale in LOCALES)


@dataclass(frozen=True)
class CardInputs:
    car: dict[str, Any]  # the car card snapshot on the listing
    seats: int | None
    mileage: int
    mileage_label: str
    price: int
    badges: tuple[BadgeResult, ...]


def _sentence(parts: list[tuple[str, Any]]) -> str | None:
    known = [f"{name}: {value}" for name, value in parts if value is not None]
    return ". ".join(known) + "." if known else None


def _english_car_name(make: str | None, commercial_name: str | None) -> str:
    """The registry's commercial name often starts with the make ("MAZDA 3"), so repeating the
    make would read "Mazda MAZDA 3"."""
    make = (make or "").strip()
    commercial_name = (commercial_name or "").strip()
    if not make or not commercial_name:
        return make or commercial_name
    make_words = make.casefold().split()
    commercial_words = commercial_name.casefold().split()
    if commercial_words[: len(make_words)] == make_words:
        return commercial_name
    return f"{make} {commercial_name}"


def _car_lines(car: dict[str, Any], seats: int | None) -> list[str | None]:
    specs = car.get("specs") or {}
    english = _english_car_name(car.get("make_en"), car.get("commercial_name"))
    hebrew = " ".join(str(v) for v in (car.get("make_he"), car.get("model_he")) if v)
    fuel = car.get("fuel")
    return [
        " | ".join(name for name in (english, hebrew) if name) or None,
        _sentence(
            [
                ("Year", car.get("year")),
                ("Body", specs.get("body_type_he")),
                ("Fuel", f"{fuel} ({car.get('fuel_he')})" if fuel else None),
                ("Gearbox", specs.get("gearbox")),
                ("Seats", seats),
            ]
        ),
    ]


def _badge_line(badge: BadgeResult) -> str:
    reasons = "; ".join(_both(f"badge_rules.{reason.rule_id}") for reason in badge.reasons)
    return f"{badge.badge.capitalize()}: {_both(f'badge_colours.{badge.colour}')}. {reasons}."


def render_card(inputs: CardInputs) -> str:
    lines = [
        *_car_lines(inputs.car, inputs.seats),
        f"Mileage: {inputs.mileage} km ({inputs.mileage_label}).",
        _sentence([("Owners", inputs.car.get("owner_count"))]),
        *(_badge_line(badge) for badge in inputs.badges),
        f"Price: {inputs.price} NIS.",
    ]
    return "\n".join(line for line in lines if line)
