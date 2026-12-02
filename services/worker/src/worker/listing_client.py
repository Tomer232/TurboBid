"""listing-service's internal routes the worker calls (spec 002 interface).

- `POST /internal/v1/listings/{id}/close`: `200` listing with `outcome`; `404 listing_not_found`,
  `409 not_due` (body carries `ends_at`), `409 invalid_transition`.
- `GET /internal/v1/listings/due`: `200` `{"listing_ids": [...]}`, the `live` listings whose
  `ends_at` has passed (empty list when none are due).
"""

from __future__ import annotations

import enum
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from worker.service_client import ServiceClient
from worker.timeutil import parse_utc

CLOSE_PATH = "/internal/v1/listings/{listing_id}/close"
DUE_PATH = "/internal/v1/listings/due"


class CloseOutcome(enum.StrEnum):
    CLOSED = "closed"
    NOT_DUE = "not_due"
    NOT_FOUND = "listing_not_found"
    INVALID_TRANSITION = "invalid_transition"


@dataclass(frozen=True)
class CloseResult:
    outcome: CloseOutcome
    ends_at: datetime | None = None  # set for NOT_DUE


class UnexpectedResponse(RuntimeError):
    """listing-service answered something the interface does not list. Raised so the
    message is redelivered and, if it keeps happening, ends in the dead-letter queue."""


def _json(response) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


class ListingClient:
    def __init__(self, client: ServiceClient) -> None:
        self._client = client

    def close_listing(self, listing_id: str) -> CloseResult:
        response = self._client.request("POST", CLOSE_PATH.format(listing_id=listing_id))
        body = _json(response)
        code = body.get("code")
        if response.status_code == 200:
            return CloseResult(CloseOutcome.CLOSED)
        # A 404 with any other code (e.g. `not_found`, unknown route) means the route is
        # missing, not the listing: that is raised below rather than treated as done.
        if response.status_code == 404 and code == "listing_not_found":
            return CloseResult(CloseOutcome.NOT_FOUND)
        if response.status_code == 409 and code == "not_due":
            raw = body.get("ends_at")
            if not isinstance(raw, str):
                raise UnexpectedResponse("409 not_due without ends_at")
            return CloseResult(CloseOutcome.NOT_DUE, ends_at=parse_utc(raw))
        if response.status_code == 409 and code == "invalid_transition":
            return CloseResult(CloseOutcome.INVALID_TRANSITION)
        raise UnexpectedResponse(f"close returned {response.status_code} {code}")

    def due_listing_ids(self) -> list[str]:
        response = self._client.request("GET", DUE_PATH)
        if response.status_code != 200:
            raise UnexpectedResponse(f"due returned {response.status_code}")
        return _ids(response.json())


def _ids(data: Any) -> list[str]:
    """Spec 002: `{"listing_ids": ["<uuid>", ...]}`, empty when none are due. Anything
    else raises UnexpectedResponse."""
    ids = data.get("listing_ids") if isinstance(data, dict) else None
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
        raise UnexpectedResponse('due response is not {"listing_ids": [string, ...]}')
    return ids
