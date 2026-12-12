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
from listing.disclosure_text import description, heading
from listing.models import HYBRID_DRIVE_TECHNOLOGIES
from listing.registry_sources import drive_technology_of
from listing.schemas import BadgeOut

MESSAGES_DIR = Path(__file__).resolve().parents[4] / "web" / "messages"
LOCALES = ("he", "en")


@cache
def catalogue(locale: str) -> dict[str, Any]:
    return json.loads((MESSAGES_DIR / f"{locale}.json").read_text(encoding="utf-8"))


@cache
def ui_catalogue(locale: str) -> dict[str, Any]:
    return json.loads((MESSAGES_DIR / "ui" / f"{locale}.json").read_text(encoding="utf-8"))


def badge_name(locale: str, badge: str) -> str:
    return ui_label(locale, f"badges.{badge}")


def ui_label(locale: str, key: str) -> str:
    """A UI catalogue entry by its dotted key, for example `enums.gearbox.automatic`."""
    entry: Any = ui_catalogue(locale)
    for part in key.split("."):
        entry = entry[part]
    return entry


def label(locale: str, key: str) -> str:
    """A catalogue entry by its dotted key, for example `badge_rules.car.clean`."""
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
    badges: tuple[BadgeResult | BadgeOut, ...]


def _sentence(parts: list[tuple[str, Any]]) -> str | None:
    known = [f"{name}: {value}" for name, value in parts if value is not None]
    return ". ".join(known) + "." if known else None


def _car_name(make: str | None, model: str | None) -> str:
    """The registry's model name often starts with the make ("MAZDA 3", "מאזדה 3"), so
    repeating the make would read "Mazda MAZDA 3"."""
    make = (make or "").strip()
    model = (model or "").strip()
    if not make or not model:
        return make or model
    make_words = make.casefold().split()
    model_words = model.casefold().split()
    if model_words[: len(make_words)] == make_words:
        return model
    return f"{make} {model}"


def _car_lines(car: dict[str, Any], seats: int | None) -> list[str | None]:
    specs = car.get("specs") or {}
    english = _car_name(car.get("make_en"), car.get("commercial_name"))
    hebrew = _car_name(car.get("make_he"), car.get("model_he"))
    fuel = car.get("fuel")
    drive = drive_technology_of(specs)
    drive_labels = (
        " / ".join(ui_label(locale, f"enums.drive_technology.{drive}") for locale in LOCALES)
        if drive in HYBRID_DRIVE_TECHNOLOGIES
        else None
    )
    return [
        " | ".join(name for name in (english, hebrew) if name) or None,
        _sentence(
            [
                ("Year", car.get("year")),
                ("Body", specs.get("body_type_he")),
                ("Fuel", f"{fuel} ({car.get('fuel_he')})" if fuel else None),
                (ui_label("en", "listing.drive_technology"), drive_labels),
                ("Gearbox", specs.get("gearbox")),
                ("Seats", seats),
            ]
        ),
    ]


def _and_list(locale: str, items: list[str]) -> str:
    """Items joined with the catalogue's "and", as the web joins them."""
    if len(items) < 2:
        return "".join(items)
    return ui_label(locale, "badges.list_and").format(items=", ".join(items[:-1]), last=items[-1])


def _licence_text(locale: str, params: dict[str, Any], *, for_seller: bool) -> str:
    """045 LI-2, LI-3: the seller reads the differing values; a buyer only the field names."""
    texts = ui_catalogue(locale)["badges"]["licence_check"]
    names = texts["fields"]
    unconfirmed = [names[field] for field in params["unconfirmed"]]
    different = params["different"]
    if not for_seller:
        failed = unconfirmed + [names[item["field"]] for item in different]
        return texts["buyer"].format(fields=_and_list(locale, failed))
    sentences = [
        texts["different"].format(
            field=names[item["field"]], licence=item["licence"], registry=item["registry"]
        )
        for item in different
    ]
    if unconfirmed:
        sentences.insert(0, texts["unconfirmed"].format(fields=_and_list(locale, unconfirmed)))
    return " ".join([*sentences, texts["recheck"]])


def _gaps_text(locale: str, gaps: list[dict[str, str]]) -> str:
    """045 GP-1: the uncovered stretches of the ownership period, as one list."""
    template = ui_label(locale, "badges.date_range")
    return _and_list(locale, [template.format_map(gap) for gap in gaps])


def reason_text(
    locale: str, rule_id: str, params: dict[str, Any], *, for_seller: bool = False
) -> str:
    """Fill the values a reason's sentence names (spec 019 MM-5, spec 012 MC-3). The text is
    the one a buyer reads unless it is for the listing's seller (045 LI-2)."""
    badge, rule = rule_id.split(".", 1)
    texts = ui_catalogue(locale)["badges"]
    if rule_id == "seller.licence_incomplete" and "unconfirmed" in params:
        return _licence_text(locale, params, for_seller=for_seller).removesuffix(".")
    with_gaps = texts["with_gaps"].get(badge, {}).get(rule)
    if with_gaps is not None and params.get("gaps"):
        return with_gaps.format(gaps=_gaps_text(locale, params["gaps"])).removesuffix(".")
    if "from" not in params:
        empty = texts["empty_period"].get(badge, {}).get(rule)
        if empty is not None:
            return empty.removesuffix(".")
    return label(locale, f"badge_rules.{rule_id}").format_map(params)


def _badge_line(badge: BadgeResult | BadgeOut) -> str:
    if isinstance(badge, BadgeOut):
        return " / ".join(
            f"{heading(locale, badge)} ({label(locale, f'badge_colours.{badge.colour}')}). "
            + ". ".join(description(locale, reason) for reason in badge.reasons[:4])
            for locale in LOCALES
        )
    names = " / ".join(badge_name(locale, badge.badge) for locale in LOCALES)
    reasons = "; ".join(
        " / ".join(reason_text(locale, reason.rule_id, reason.params) for locale in LOCALES)
        for reason in badge.reasons
    )
    return f"{names}: {_both(f'badge_colours.{badge.colour}')}. {reasons}."


def render_card(inputs: CardInputs) -> str:
    lines = [
        *_car_lines(inputs.car, inputs.seats),
        f"Mileage: {inputs.mileage} km ({inputs.mileage_label}).",
        _sentence([("Owners", inputs.car.get("owner_count"))]),
        *(_badge_line(badge) for badge in inputs.badges),
        f"Price: {inputs.price} NIS.",
    ]
    return "\n".join(line for line in lines if line)
