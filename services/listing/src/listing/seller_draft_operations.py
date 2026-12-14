"""Answering a retried seller draft request once (059F, ADR 015).

Each mutation carries a client operation ID. The first time it succeeds, the ID is stored
with a digest of the request. A retry inside 24 hours is recognised before the revision is
checked, so a lost response can be replayed; the same ID with a different request is a
conflict. From 24 hours on the record is unusable, the expired row cleaner deletes it, and
the revision check and the one-open-draft index still keep a late duplicate from changing
anything twice.

Callers hold the seller lock (`seller_rules.lock_seller`), so one owner's operations never
race each other here.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, delete, insert
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from listing.models import SellerDraftOperation

REPLAY_WINDOW = timedelta(hours=24)


def expired(now: datetime) -> ColumnElement[bool]:
    """A record past the replay window, which `earlier_operation` no longer honours."""
    return SellerDraftOperation.created_at <= now - REPLAY_WINDOW


def request_digest(action: str, draft_id: uuid.UUID | None, request: dict[str, Any]) -> str:
    canonical = json.dumps(
        {"action": action, "draft_id": str(draft_id), "request": request},
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def earlier_operation(
    db: Session, owner_id: uuid.UUID, operation_id: uuid.UUID, digest: str, now: datetime
) -> SellerDraftOperation | None:
    """The same request already accepted inside the replay window, if any."""
    row = db.get(SellerDraftOperation, (owner_id, operation_id), populate_existing=True)
    if row is None or now - row.created_at >= REPLAY_WINDOW:
        return None
    if row.request_digest != digest:
        raise operation_conflict()
    return row


def operation_conflict() -> ProblemError:
    return ProblemError(
        409, "operation_conflict", "This operation ID was already used for another request."
    )


def record_operation(
    db: Session,
    owner_id: uuid.UUID,
    operation_id: uuid.UUID,
    draft_id: uuid.UUID,
    digest: str,
    status_code: int,
    now: datetime,
    file_id: uuid.UUID | None = None,
) -> None:
    """Store the accepted operation. An expired record of the same ID that the cleaner has
    not reached yet makes way for it; other expired records are the cleaner's job."""
    db.execute(
        delete(SellerDraftOperation).where(
            SellerDraftOperation.owner_id == owner_id,
            SellerDraftOperation.operation_id == operation_id,
            expired(now),
        )
    )
    db.execute(
        insert(SellerDraftOperation).values(
            owner_id=owner_id,
            operation_id=operation_id,
            draft_id=draft_id,
            request_digest=digest,
            status_code=status_code,
            created_at=now,
            file_id=file_id,
        )
    )
