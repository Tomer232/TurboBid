"""GET /healthz (NF-31)."""

from __future__ import annotations

import logging

from fastapi import APIRouter
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB
from listing.schemas import HealthOut

router = APIRouter(tags=["health"])
log = logging.getLogger("listing.health")


@router.get("/healthz", response_model=HealthOut, responses=errors((503, "unhealthy")))
def healthz(db: DB) -> HealthOut:
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        log.warning("database unreachable", extra={"error": type(exc).__name__})
        raise ProblemError(503, "unhealthy", "The database is unreachable.") from exc
    return HealthOut(status="ok")
