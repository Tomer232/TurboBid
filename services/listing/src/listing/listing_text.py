"""The generated listing text (spec 021b): `POST /api/v1/listings/text` (LS-1 to LS-4).

agent-service writes the title and description in Hebrew and English from the registry's
car card and the typed mileage. This route only checks the request and passes the facts
on: nothing it returns is stored, so the seller can edit or throw the text away.

065E: a request may carry the seller's words and the copy they see now, to rewrite it. The
facts are still read here from this plate's registry card, so a rewrite can never carry
another car's facts or change a term.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from babel.dates import get_timezone
from fastapi import APIRouter, Request
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentClient, AgentUnavailable
from listing.auth import DB, CurrentUser
from listing.clock import Clock
from listing.listings import check_mileage_against_registry, listable_car, plate_or_422
from listing.models import ListingTextRequest, User
from listing.rate_limit import check_hourly_limit, lock_requester
from listing.registry import LISTABLE_OUTCOMES, LookupOutcome
from listing.schemas import ListingTextEditIn, ListingTextFacts, ListingTextIn, ListingTextOut

router = APIRouter(tags=["listings"])

RATE_LIMIT_PER_HOUR = 20  # LS-3
ISRAEL_TIME = get_timezone("Asia/Jerusalem")
# LT-3: the model never sees the plate, the VIN or the owners' periods.
WITHHELD_CAR_FIELDS = frozenset({"plate", "vin", "owners"})


def count_request(db: Session, user: User, now: datetime) -> None:
    """LS-3, counted as find counts (spec 015 FB-1): every request is stored and counts,
    whatever its outcome."""
    lock_requester(db, f"listing_text:user:{user.id}")
    check_hourly_limit(
        db,
        ListingTextRequest.created_at,
        ListingTextRequest.user_id == user.id,
        now,
        RATE_LIMIT_PER_HOUR,
        f"At most {RATE_LIMIT_PER_HOUR} listing texts an hour.",
    )
    db.add(ListingTextRequest(id=uuid.uuid4(), user_id=user.id, created_at=now))
    db.commit()


def facts_for_model(
    car: dict[str, Any], mileage: int, now: datetime, edit: ListingTextEditIn | None = None
) -> ListingTextFacts:
    model_car = {name: value for name, value in car.items() if name not in WITHHELD_CAR_FIELDS}
    return ListingTextFacts(
        car=model_car, mileage=mileage, today=now.astimezone(ISRAEL_TIME).date(), edit=edit
    )


@router.post(
    "/listings/text",
    response_model=ListingTextOut,
    responses=errors(
        (401, "not_authenticated"),
        (422, "validation_error"),
        (422, "invalid_plate"),
        *[(422, o.value) for o in LookupOutcome if o not in LISTABLE_OUTCOMES],
        (422, "mileage_below_registry"),
        (429, "rate_limited"),
        (503, "text_unavailable"),
    ),
)
def write_listing_text(
    body: ListingTextIn, user: CurrentUser, db: DB, request: Request, clock: Clock
) -> ListingTextOut:
    """LS-1 to LS-4. No transaction is open while agent-service works."""
    now = clock()
    count_request(db, user, now)
    plate = plate_or_422(body.plate)
    car = listable_car(db, plate, request.app.state.settings.registry_stale_days)
    check_mileage_against_registry(car, body.mileage)
    db.commit()
    agent: AgentClient = request.app.state.agent_client
    try:
        return agent.listing_text(facts_for_model(car, body.mileage, now, body.edit))
    except AgentUnavailable as exc:
        raise ProblemError(
            503, "text_unavailable", "Writing the listing text is unavailable. Type it instead."
        ) from exc
