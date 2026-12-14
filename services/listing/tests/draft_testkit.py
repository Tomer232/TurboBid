"""Helpers for 059F private seller draft tests. Made-up plates only."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi.testclient import TestClient
from httpx import Response
from listing.listing_title import automatic_title
from listing.models import Listing, ListingStatus, SellerDraft, SellerDraftState, TitleSource
from sqlalchemy import Engine
from sqlalchemy.orm import Session

DRAFTS = "/api/v1/sell/drafts"


def start(client: TestClient, plate: str = "1234567", operation_id: str | None = None) -> Response:
    return client.post(DRAFTS, json={"plate": plate, "operation_id": operation_id or new_id()})


def started(client: TestClient, plate: str = "1234567") -> dict[str, Any]:
    resp = start(client, plate)
    assert resp.status_code == 201, resp.text
    return resp.json()


def change(
    client: TestClient,
    draft: dict[str, Any],
    operation_id: str | None = None,
    **fields: Any,
) -> Response:
    body = {"expected_revision": draft["revision"], "operation_id": operation_id or new_id()}
    return client.patch(f"{DRAFTS}/{draft['id']}", json=body | fields)


def changed(client: TestClient, draft: dict[str, Any], **fields: Any) -> dict[str, Any]:
    resp = change(client, draft, **fields)
    assert resp.status_code == 200, resp.text
    return resp.json()


def remove(
    client: TestClient, draft_id: str, revision: int, operation_id: str | None = None
) -> Response:
    params = {"expected_revision": revision, "operation_id": operation_id or new_id()}
    return client.delete(f"{DRAFTS}/{draft_id}", params=params)


def upload_file(
    client: TestClient,
    draft: dict[str, Any],
    purpose: str,
    data: bytes,
    filename: str = "file.png",
    content_type: str = "image/png",
    operation_id: str | None = None,
) -> Response:
    """059G: one multipart file for the draft at the revision the caller last saw."""
    return client.post(
        f"{DRAFTS}/{draft['id']}/files",
        files={"file": (filename, data, content_type)},
        data={
            "purpose": purpose,
            "expected_revision": str(draft["revision"]),
            "operation_id": operation_id or new_id(),
        },
    )


def uploaded(
    client: TestClient, draft: dict[str, Any], purpose: str, data: bytes, **kwargs: Any
) -> dict[str, Any]:
    """Upload and return the draft at its new revision (the caller's next base)."""
    resp = upload_file(client, draft, purpose, data, **kwargs)
    assert resp.status_code == 201, resp.text
    return reread(client, draft)


def reread(client: TestClient, draft: dict[str, Any]) -> dict[str, Any]:
    resp = client.get(f"{DRAFTS}/{draft['id']}")
    assert resp.status_code == 200, resp.text
    return resp.json()


def remove_file(
    client: TestClient, draft: dict[str, Any], file_id: str, operation_id: str | None = None
) -> Response:
    params = {"expected_revision": draft["revision"], "operation_id": operation_id or new_id()}
    return client.delete(f"{DRAFTS}/{draft['id']}/files/{file_id}", params=params)


def complete(
    client: TestClient, draft: dict[str, Any], operation_id: str | None = None
) -> Response:
    body = {"expected_revision": draft["revision"], "operation_id": operation_id or new_id()}
    return client.post(f"{DRAFTS}/{draft['id']}/complete", json=body)


def new_id() -> str:
    return str(uuid.uuid4())


def convert(engine: Engine, draft_id: str) -> None:
    """Stands in for 059G's conversion: a normal private draft listing under the draft's ID,
    and the draft marked converted, in one transaction."""
    with Session(engine) as db, db.begin():
        draft = db.get(SellerDraft, uuid.UUID(draft_id))
        now = datetime.now(UTC)
        db.add(
            Listing(
                id=draft.id,
                seller_id=draft.owner_id,
                plate=draft.plate,
                car=draft.car,
                mileage=draft.mileage,
                title_he=automatic_title(draft.car, "he"),
                title_en=automatic_title(draft.car, "en"),
                title_source_he=TitleSource.automatic.value,
                title_source_en=TitleSource.automatic.value,
                starting_price=draft.starting_price,
                reserve_price=draft.reserve_price,
                duration=draft.duration,
                status=ListingStatus.draft.value,
                created_at=now,
                updated_at=now,
            )
        )
        draft.state = SellerDraftState.converted.value
