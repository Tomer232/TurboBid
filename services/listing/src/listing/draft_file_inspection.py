"""065C: `POST /api/v1/sell/drafts/{draft_id}/inspect-file`, what a file is before it is stored.

The chat asks this before it uploads a file, so a licence, an odometer or any paper never
reaches the public gallery by default. The owner's draft, the draft write switch, the file
limits of a draft's evidence and the sell chat's hourly limit are all checked before the
image is read. A PDF is a private document with no model call. An image gets one call to
agent-service, bounded at 12 s; when it fails the seller says what the file is.

Nothing is written but the request count: not the file, not the draft, not storage. The
plate the file shows is compared here with the draft's and never returned or logged.
"""

from __future__ import annotations

import logging
import time
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, File, Request, UploadFile
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentClient, AgentUnavailable, UnreadableImage
from listing.auth import DB, CurrentUser
from listing.clock import Clock
from listing.documents import read_document_file
from listing.models import SellerDraftState, SellRequestKind
from listing.schemas import FileInspectionOut
from listing.sell_chat import SELL_RETRY_AFTER_SECONDS, count_request, elapsed_ms
from listing.seller_drafts import (
    CONVERTED,
    DISABLED,
    NOT_FOUND,
    PrivateDraftRoute,
    converted_conflict,
    owned_draft,
    require_draft_writes,
)
from listing.uploads import PDF

log = logging.getLogger("listing.draft_file_inspection")

router = APIRouter(tags=["sell drafts"], route_class=PrivateDraftRoute)

PlateMatch = Literal["match", "mismatch", "unknown"]


def inspection_unavailable() -> ProblemError:
    return ProblemError(
        503,
        "inspection_unavailable",
        "The file could not be checked. Say what it is, or try again.",
        headers={"Retry-After": str(SELL_RETRY_AFTER_SECONDS)},
    )


def plate_match(seen: str | None, draft_plate: str) -> PlateMatch:
    if seen is None:
        return "unknown"
    return "match" if seen == draft_plate else "mismatch"


@router.post(
    "/sell/drafts/{draft_id}/inspect-file",
    response_model=FileInspectionOut,
    responses=errors(
        (401, "not_authenticated"),
        NOT_FOUND,
        CONVERTED,
        DISABLED,
        (413, "file_too_large"),
        (415, "unsupported_file_type"),
        (422, "too_many_pages"),
        (422, "unreadable_image"),
        (422, "validation_error"),
        (429, "rate_limited"),
        (503, "inspection_unavailable"),
    ),
)
def inspect_draft_file(
    draft_id: uuid.UUID,
    file: Annotated[
        UploadFile, File(description="PDF (at most 20 pages), JPG or PNG, at most 10 MB")
    ],
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> FileInspectionOut:
    """065C: the file's kind, the odometer's km and whether its plate is the draft's car."""
    started = time.monotonic()
    require_draft_writes(request)
    draft = owned_draft(db, draft_id, user)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    upload, _page_count = read_document_file(file)
    if upload.file_type is PDF:
        return FileInspectionOut(
            kind="document", mileage_km=None, plate_match="unknown", reason=None
        )

    settings = request.app.state.settings
    count_request(db, user, SellRequestKind.photo, clock(), settings.sell_rate_limit_per_hour)
    agent: AgentClient = request.app.state.agent_client
    try:
        result = agent.inspect_file(upload.data, upload.file_type.content_type)
    except UnreadableImage as exc:
        raise ProblemError(422, "unreadable_image", "The image cannot be read.") from exc
    except AgentUnavailable as exc:
        raise inspection_unavailable() from exc
    answer = FileInspectionOut(
        kind=result.kind,
        mileage_km=result.mileage_km,
        plate_match=plate_match(result.plate, draft.plate),
        reason=result.reason,
    )
    log.info(
        "draft file inspected",
        extra={
            "duration_ms": elapsed_ms(started),
            "kind": answer.kind,
            "mileage_read": answer.mileage_km is not None,
            "plate_match": answer.plate_match,
        },
    )
    return answer
