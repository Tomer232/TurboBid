"""056 J2 in the worker: a settled gallery revision is reviewed once, and a listing check
goes live only with an accepted gallery of its current evidence (J2.2, J2.4).

listing-service and agent-service are CheckServices (checks_testkit); time is a fake.
"""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import timedelta

import httpx
import pytest
from checks_testkit import CheckServices
from test_checks import created, run
from worker.agent_client import AgentClient
from worker.handlers import Deps
from worker.listing_client import ListingClient
from worker.messages import InvalidPayload
from worker.service_client import ServiceClient
from worker_testkit import LISTING_ID, NOW, problem

REVISION = "0f" * 16
GALLERY_PATH = f"/internal/v1/listings/{LISTING_ID}/gallery-review"


class GalleryServices(CheckServices):
    """CheckServices plus the J2 gallery review route, answering from `gallery_answers`."""

    def __init__(self, answers: list[httpx.Response], **kwargs) -> None:
        super().__init__(**kwargs)
        self.gallery_answers = answers
        self.gallery_requests: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        if request.method == "POST" and request.url.path == GALLERY_PATH:
            self.calls.append(f"gallery_review {LISTING_ID}")
            self.gallery_requests.append(request)
            return self.gallery_answers.pop(0)
        return super().handle(request)


def gate(ready: bool, code: str | None = None, photo_ids: list[str] | None = None):
    return httpx.Response(
        200,
        json={"revision": REVISION, "ready": ready, "code": code, "photo_ids": photo_ids or []},
    )


def deps_for(deps: Deps, services: CheckServices, slept: list[float]) -> Deps:
    def client(base_url: str) -> ServiceClient:
        return ServiceClient(base_url, transport=services.client_transport(), sleep=lambda _s: None)

    return replace(
        deps,
        listing=ListingClient(client("http://listing.test")),
        agent=AgentClient(client("http://agent.test")),
        sleep=slept.append,
    )


@pytest.mark.parametrize(
    ("not_before", "expected_sleep"),
    [(NOW + timedelta(milliseconds=1500), 1.5), (NOW + timedelta(minutes=5), 2.0), (NOW, None)],
)
def test_j24_review_starts_after_the_batch_settles_and_within_2_s(deps, not_before, expected_sleep):
    services = GalleryServices([gate(True)])
    slept: list[float] = []
    run(
        "listing.gallery_review_requested",
        deps_for(deps, services, slept),
        listing_id=LISTING_ID,
        revision=REVISION,
        not_before=not_before.isoformat(),
    )
    assert slept == ([] if expected_sleep is None else [expected_sleep])
    assert services.calls == [f"gallery_review {LISTING_ID}"]
    assert json.loads(services.gallery_requests[0].content) == {"revision": REVISION}


@pytest.mark.parametrize(
    "answer",
    [
        problem(409, "gallery_changed"),
        problem(409, "listing_not_editable"),
        problem(404, "not_found"),
    ],
)
def test_j22_superseded_closed_or_older_service_is_dropped_without_retry(deps, answer):
    services = GalleryServices([answer])
    run(
        "listing.gallery_review_requested",
        deps_for(deps, services, []),
        listing_id=LISTING_ID,
        revision=REVISION,
    )
    assert services.calls == [f"gallery_review {LISTING_ID}"]


def test_j22_a_request_without_a_revision_is_invalid(deps):
    with pytest.raises(InvalidPayload):
        run(
            "listing.gallery_review_requested",
            deps_for(deps, GalleryServices([]), []),
            listing_id=LISTING_ID,
        )


def test_j21_check_fails_with_the_gallery_code_before_any_evaluation(deps):
    photo = "5a5a5a5a-0000-4000-8000-000000000001"
    services = GalleryServices(
        [gate(False, "photo_replacement_required", [photo])], check_attempt=3
    )
    created(deps_for(deps, services, []))
    assert services.calls_to("evaluate") == []
    assert services.transitions == [
        {
            "to": "check_failed",
            "reason": {
                "code": "photo_replacement_required",
                "message": "",
                "details": {"photo_ids": [photo]},
            },
        }
    ]
    assert services.gallery_requests[0].url.params["check_attempt"] == "3"
    assert json.loads(services.gallery_requests[0].content) == {"revision": None}


def test_j24_outage_fails_the_check_as_recoverable(deps):
    services = GalleryServices([gate(False, "photo_review_unavailable", [])])
    created(deps_for(deps, services, []))
    assert services.transitions[0]["reason"]["code"] == "photo_review_unavailable"
    assert not services.went_live()


def test_j21_accepted_gallery_is_checked_after_documents_and_before_evaluation(deps):
    services = GalleryServices(
        [gate(True)], documents={"d0d0d0d0-0000-4000-8000-0000000000aa": "uploaded"}
    )
    created(deps_for(deps, services, []))
    order = [call.split(" ")[0] for call in services.calls]
    assert order.index("store_reading") < order.index("gallery_review") < order.index("evaluate")
    assert services.went_live()


def test_j22_older_listing_service_without_the_route_goes_live_as_before(deps):
    services = CheckServices()
    created(deps_for(deps, services, []))
    assert services.went_live()
