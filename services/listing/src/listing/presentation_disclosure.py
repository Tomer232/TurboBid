"""Spec 064: simulated Seller disclosure stages for the presentation's demo listings.

A demo listing opts in only when every gate holds: the database runs with
`HISTORY_ORIGIN=presentation`, its seller is a batch importer account that nobody can sign
in to, both descriptions open with the simulation disclosure, and both titles end with the
same stage marker. A title or an email alone never opts in. Only the Seller verdict changes;
the Car verdict, the evidence, vehicle history and document checks stay genuine.
"""

from __future__ import annotations

import re
from dataclasses import replace
from typing import TYPE_CHECKING

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from listing.disclosure import Group, SellerVerdict
from listing.disclosure_rules import GREEN, GREY, RED, finding
from listing.disclosure_text import SIMULATED_HEADLINE
from listing.models import Listing, User, UserIdentity

if TYPE_CHECKING:
    from listing.vehicle_history import HistoryEvaluation

SIMULATED_RULE = "seller.simulated_disclosure"
IMPORTER_SELLER_EMAIL = re.compile(r"batch300-seller-\d{3}@example\.com")
TITLE_MARKER = {
    "en": re.compile(r" · Demo S([0-3])/3\Z"),
    "he": re.compile(r" · הדמיה S([0-3])/3\Z"),
}
DESCRIPTION_OPENING = {"en": "Simulated demo listing.", "he": "מודעת הדמיה."}
# A stage earns the groups in this order, so the shield's segments match its level.
STAGE_GROUPS: tuple[Group, ...] = ("basics", "service", "claims")


def title_stage(title_en: str, title_he: str) -> int | None:
    """The stage both titles end with, or None when either marker is missing or they differ."""
    stages = set()
    for locale, title in (("en", title_en), ("he", title_he)):
        marker = TITLE_MARKER[locale].search(title)
        if marker is None:
            return None
        stages.add(int(marker.group(1)))
    return stages.pop() if len(stages) == 1 else None


def _discloses_simulation(listing: Listing) -> bool:
    texts = {"en": listing.description_en or "", "he": listing.description_he or ""}
    return all(texts[locale].startswith(opening) for locale, opening in DESCRIPTION_OPENING.items())


def _is_importer_seller(db: Session, listing: Listing) -> bool:
    """An importer account: the reserved address, no password and no external identity."""
    seller = db.get(User, listing.seller_id)
    if seller is None or not IMPORTER_SELLER_EMAIL.fullmatch(seller.email):
        return False
    if seller.password_hash is not None:
        return False
    return not db.scalar(select(exists().where(UserIdentity.user_id == seller.id)))


def simulated_stage(db: Session, listing: Listing) -> int | None:
    """The simulated stage (0 to 3) of a demo listing that passes every gate, else None."""
    settings = db.info.get("settings")
    if getattr(settings, "history_origin", None) != "presentation":
        return None
    stage = title_stage(listing.title_en or "", listing.title_he or "")
    if stage is None or not _discloses_simulation(listing):
        return None
    return stage if _is_importer_seller(db, listing) else None


def simulated_seller(genuine: SellerVerdict, stage: int) -> SellerVerdict:
    """The Seller verdict at a simulated stage. It keeps the genuine coverage, and the one
    reason says the level is simulated, so nothing claims a checked document."""
    groups = STAGE_GROUPS[:stage]
    return SellerVerdict(
        colour=GREEN if stage else GREY,
        headline_code=SIMULATED_HEADLINE,
        reasons=(finding(SIMULATED_RULE),),
        notices=(),
        coverage=genuine.coverage,
        level=stage or None,
        earned=groups,
    )


def with_simulated_seller(
    db: Session, listing: Listing, history: HistoryEvaluation
) -> HistoryEvaluation:
    """The history with its Seller verdict simulated when the listing opts in. A genuine
    conflict is never hidden: a red Seller verdict stays as it is."""
    stage = simulated_stage(db, listing)
    genuine = history.disclosure.seller
    if stage is None or genuine.colour == RED:
        return history
    seller = simulated_seller(genuine, stage)
    return replace(history, disclosure=replace(history.disclosure, seller=seller))
