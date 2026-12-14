"""056 J2: a scripted J1 v2 reviewer and helpers for the gallery gate tests.

`FakeReviewer` stands in for agent-service. A test says, per photo ID, which decision the
J1 review returns; every other photo gets an accepted, self-standing reference. The fake
records every request so tests can count model calls and read what listing-service sent.
"""

from __future__ import annotations

import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from typing import Any

from fastapi.testclient import TestClient
from listing.agent_client import AgentUnavailable
from listing.gallery_review_contract import GalleryReviewIn, GalleryReviewOut
from listing_testkit import png_bytes, upload

UNUSABLE_PAINT = {
    "outcome": "uncertain",
    "paint": None,
    "photo_indices": [],
    "pairs": {
        "photos_licence": "uncertain",
        "photos_registry": "uncertain",
        "licence_registry": "uncertain",
    },
}


def accepted_reference(**overrides: Any) -> dict[str, Any]:
    return {"decision": "accepted", "role": "reference", "shot_type": "exterior", **overrides}


def accepted_detail(*supported_by: str, **overrides: Any) -> dict[str, Any]:
    return {
        "decision": "accepted",
        "role": "detail",
        "shot_type": "interior",
        "supported_by": list(supported_by),
        **overrides,
    }


def refused(decision: str, reason: str, action: str, **overrides: Any) -> dict[str, Any]:
    return {
        "decision": decision,
        "role": "none",
        "shot_type": "unclear",
        "reasons": [reason],
        "action": action,
        **overrides,
    }


def _photo_record(photo_id: str, spec: dict[str, Any]) -> dict[str, Any]:
    decision = spec.get("decision", "accepted")
    return {
        "photo_id": photo_id,
        "decision": decision,
        "role": spec.get("role", "reference"),
        "shot_type": spec.get("shot_type", "exterior"),
        "main_vehicle_count": spec.get("main_vehicle_count", 1),
        "observed": spec.get("observed", {"make": None, "model_family": None, "paint": None}),
        "fields": spec.get("fields", {"make": "match", "model": "match", "paint": "match"}),
        "plate": spec.get("plate", {"visibility": "not_visible", "digits": None}),
        "plate_required": spec.get("plate_required", False),
        "supported_by": spec.get("supported_by", []),
        "reasons": spec.get("reasons", []),
        "action": spec.get("action", "none"),
    }


@dataclass
class FakeReviewer:
    """Answers `review_gallery` from `decisions`; `fail` simulates a provider outage."""

    decisions: dict[str, dict[str, Any]] = field(default_factory=dict)
    paint: dict[str, Any] | None = None
    # The photos `paint` was seen in, by ID. The reply cites them by their position in the
    # request, as the model does, whatever order the request sent them in.
    paint_photos: list[str] | None = None
    fail: bool = False
    calls: list[GalleryReviewIn] = field(default_factory=list)
    # Runs inside the call, after it is recorded and before the reply: lets a test change
    # the gallery while a review is in flight.
    during: Callable[[GalleryReviewIn], None] | None = None
    edit: Callable[[dict[str, Any]], None] | None = None
    lock: threading.Lock = field(default_factory=threading.Lock)

    def __call__(self, body: GalleryReviewIn) -> GalleryReviewOut:
        with self.lock:
            self.calls.append(body)
        if self.during is not None:
            self.during(body)
        if self.fail:
            raise AgentUnavailable("test outage")
        ids = [str(photo.photo_id) for photo in body.photos]
        records = [_photo_record(pid, self.decisions.get(pid, {})) for pid in ids]
        reply = {
            "version": 2,
            "review_revision": body.review_revision,
            "reference_ids": [
                r["photo_id"]
                for r in records
                if r["decision"] == "accepted" and r["role"] == "reference"
            ],
            "photos": records,
            "limitations": [],
            "paint_evidence": self._paint_evidence(ids),
        }
        if self.edit is not None:
            self.edit(reply)
        return GalleryReviewOut.model_validate(reply)

    def _paint_evidence(self, sent: list[str]) -> dict[str, Any]:
        if self.paint is None:
            return UNUSABLE_PAINT
        if self.paint_photos is None:
            return self.paint
        indices = [sent.index(photo_id) + 1 for photo_id in self.paint_photos]
        return {**self.paint, "photo_indices": indices}


def enable_gallery_review(app, **overrides: Any):
    original = app.state.settings
    app.state.settings = replace(original, gallery_review_enabled=True, **overrides)
    return original


def gallery(client: TestClient, listing_id: str) -> dict[str, Any]:
    response = client.get(f"/api/v1/listings/{listing_id}")
    assert response.status_code == 200, response.text
    return response.json()["gallery_review"]


def statuses(review: dict[str, Any]) -> dict[str, str]:
    return {item["id"]: item["status"] for item in review["items"]}


def upload_photo(client: TestClient, listing_id: str, seed: int) -> dict[str, Any]:
    response = upload(client, listing_id, "photos", png_bytes(seed), "car.png", "image/png")
    assert response.status_code == 201, response.text
    return response.json()


def run_review(client: TestClient, listing_id: str, revision: str | None = None) -> Any:
    """What the worker does for one `listing.gallery_review_requested` delivery."""
    return client.post(
        f"/internal/v1/listings/{listing_id}/gallery-review", json={"revision": revision}
    )


def reorder(client: TestClient, listing_id: str, review: dict[str, Any], ids: list[str]) -> Any:
    return client.put(
        f"/api/v1/listings/{listing_id}/photos/order",
        json={
            "revision": review["revision"],
            "order_revision": review["order_revision"],
            "photo_ids": ids,
        },
    )


def retry(client: TestClient, listing_id: str, revision: str) -> Any:
    return client.post(
        f"/api/v1/listings/{listing_id}/photos/review-retry", json={"revision": revision}
    )


def new_id() -> str:
    return str(uuid.uuid4())
