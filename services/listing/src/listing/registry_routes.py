"""Registry routes (spec 014).

Public: plate lookup and data freshness. Internal: start and follow a load, per-model stats.
No route here reaches data.gov.il; a load runs in a background thread (NF-39.a).
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Request
from sqlalchemy import select
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, OptionalUser
from listing.clock import Clock
from listing.guest_quota import GuestLimits, Purpose, guest_keys, reserve
from listing.model_stats import internal_model_stats, listing_model_stats
from listing.models import Dataset
from listing.registry import LookupOutcome, is_stale, lookup_plate, normalize_plate
from listing.registry_load import LoadInProgress, get_run, start_background_run
from listing.registry_sources import DATASET_NAMES
from listing.schemas import (
    LoadIn,
    LoadRunOut,
    LoadStartedOut,
    ModelRef,
    ModelStatsOut,
    PlateLookupOut,
    RegistryStatusOut,
)

router = APIRouter(tags=["registry"])
internal_router = APIRouter(tags=["internal"])


@router.get(
    "/registry/plates/{plate}",
    response_model=PlateLookupOut,
    responses=errors((422, "invalid_plate"), (429, "rate_limited")),
)
def get_plate(
    plate: str, visitor: OptionalUser, db: DB, request: Request, clock: Clock
) -> PlateLookupOut:
    """A signed-out lookup counts toward the guest and address limits (056 Demo A); a
    signed-in one is not limited."""
    digits = normalize_plate(plate)
    if digits is None:
        raise ProblemError(
            422, "invalid_plate", "A plate is 7 or 8 digits; dashes and spaces are ignored."
        )
    if visitor is None:
        limits = GuestLimits.from_settings(request.app.state.settings)
        reserve(db, guest_keys(request), Purpose.plate, clock(), limits)
        db.commit()
    stale_days = request.app.state.settings.registry_stale_days
    result = lookup_plate(db, digits, stale_days)
    model_stats = (
        listing_model_stats(db, result.car, stale_days)
        if result.outcome is LookupOutcome.ok and result.car
        else None
    )
    return PlateLookupOut(
        outcome=result.outcome, plate=result.plate, car=result.car, model_stats=model_stats
    )


@router.get("/registry/status", response_model=RegistryStatusOut)
def registry_status(db: DB, request: Request) -> RegistryStatusOut:
    """G-3, NF-5.a: per dataset, the last good load and whether it is stale."""
    stale_days = request.app.state.settings.registry_stale_days
    rows = {d.name: d for d in db.scalars(select(Dataset)).all()}
    out = []
    for name in DATASET_NAMES:
        d = rows.get(name)
        out.append(
            {
                "name": name,
                "data_date": d.data_date.isoformat() if d and d.data_date else None,
                "row_count": d.row_count if d else None,
                "last_status": d.last_status if d else None,
                "last_run_at": d.last_run_at if d else None,
                "last_error": d.last_error if d else None,
                "stale": is_stale(d.data_date if d else None, stale_days),
            }
        )
    return RegistryStatusOut(datasets=out, stale=any(d["stale"] for d in out))


@internal_router.post(
    "/registry/load",
    status_code=202,
    response_model=LoadStartedOut,
    responses=errors((409, "load_in_progress"), (422, "validation_error")),
)
def start_load(request: Request, body: LoadIn | None = None) -> LoadStartedOut:
    """G-11.a: start a load of the named datasets (default all) in the background."""
    names = body.datasets if body else None
    try:
        run_id, _thread = start_background_run(
            request.app.state.engine, request.app.state.registry_loader, names
        )
    except LoadInProgress as exc:
        raise ProblemError(409, "load_in_progress", "A registry load is already running.") from exc
    return LoadStartedOut(run_id=run_id, status="running")


@internal_router.get(
    "/registry/load/{run_id}",
    response_model=LoadRunOut,
    responses=errors((404, "run_not_found")),
)
def load_status(run_id: uuid.UUID, request: Request) -> LoadRunOut:
    run = get_run(request.app.state.engine, run_id)
    if run is None:
        raise ProblemError(404, "run_not_found", "No such load run.")
    return LoadRunOut(
        run_id=run["id"],
        status=run["status"],
        datasets=run["datasets"],
        results=run["results"],
        error=run["error"],
        started_at=run["started_at"],
        finished_at=run["finished_at"],
        model_stats=run["model_stats"],
    )


@internal_router.get(
    "/registry/model-stats",
    response_model=ModelStatsOut,
    responses=errors((404, "no_stats"), (422, "validation_error")),
)
def model_stats(
    db: DB,
    request: Request,
    make_code: Annotated[str, Query(min_length=1, max_length=20)],
    model_code: Annotated[str, Query(min_length=1, max_length=20)],
    year: Annotated[int, Query(ge=1900, le=2100)],
) -> ModelStatsOut:
    """G-13, spec 060: one model key's published comparison, for agent-service. A key with no
    publishable cohort, an ambiguous key, a pre-060 row and an expired one all have none."""
    stats = internal_model_stats(
        db,
        ModelRef(make_code=make_code, model_code=model_code, year=year),
        request.app.state.settings.registry_stale_days,
    )
    if stats is None:
        raise ProblemError(404, "no_stats", "No statistics for this model.")
    return stats
