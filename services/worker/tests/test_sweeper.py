"""Sweeper: C-5, NF-10. AC-14."""

from __future__ import annotations

import threading

import httpx
import pytest
from worker.listing_client import UnexpectedResponse, _ids
from worker.sweeper import Sweeper
from worker_testkit import LISTING_ID, OTHER_ID, ok_closed, problem


def test_ac14_two_due_listings_both_closed_first_failure_does_not_stop_second(
    fake_listing, listing_client
):
    """AC-14 / C-5: close is called for both; a failure on the first does not stop the second."""
    fake_listing.due = [httpx.Response(200, json=[LISTING_ID, OTHER_ID])]

    def close(request: httpx.Request) -> httpx.Response:
        if LISTING_ID in request.url.path:
            return problem(503, "unhealthy")
        return ok_closed()

    fake_listing.close = close

    counts = Sweeper(listing_client).sweep_once()

    paths = [r.url.path for r in fake_listing.calls("/close")]
    assert paths.count(f"/internal/v1/listings/{LISTING_ID}/close") == 3  # 1 + 2 retries
    assert paths.count(f"/internal/v1/listings/{OTHER_ID}/close") == 1
    assert paths[-1].endswith(f"{OTHER_ID}/close")
    assert counts == {"due": 2, "closed": 1, "failed": 1}


def test_ac14_sweeper_survives_due_route_failure(fake_listing, listing_client):
    """C-5: if listing the due ids fails, the sweep logs and tries again next time."""
    fake_listing.due = [problem(503, "unhealthy")]
    assert Sweeper(listing_client).sweep_once() == {"due": 0, "closed": 0, "failed": 0}
    assert fake_listing.calls("/close") == []


def test_c5_sweeper_runs_every_interval_until_stopped(fake_listing, listing_client):
    """C-5: the loop sweeps at once, then on each interval, and stops on request."""
    fake_listing.due = [httpx.Response(200, json=[LISTING_ID])]
    sweeper = Sweeper(listing_client, interval_seconds=0.01)
    thread = threading.Thread(target=sweeper.run)
    thread.start()
    try:
        for _ in range(500):
            if len(fake_listing.calls("/due")) >= 3:
                break
            threading.Event().wait(0.01)
    finally:
        sweeper.stop()
        thread.join(5)
    assert not thread.is_alive()
    assert len(fake_listing.calls("/due")) >= 3


def test_c5_due_requests_carry_a_request_id(fake_listing, listing_client):
    """W-6 / NF-30: the sweep's calls carry one request id."""
    fake_listing.due = [httpx.Response(200, json=[LISTING_ID])]
    Sweeper(listing_client).sweep_once()
    ids = {r.headers["X-Request-Id"] for r in fake_listing.requests}
    assert len(ids) == 1


@pytest.mark.parametrize(
    "body",
    [
        [LISTING_ID],
        {"listing_ids": [LISTING_ID]},
        {"ids": [LISTING_ID]},
        {"items": [{"id": LISTING_ID}]},
        {"listings": [{"listing_id": LISTING_ID}]},
    ],
)
def test_due_response_shapes(body):
    """Spec 002 does not fix the JSON shape of the due list; the usual shapes are accepted."""
    assert _ids(body) == [LISTING_ID]


def test_due_response_unknown_shape_raises():
    with pytest.raises(UnexpectedResponse):
        _ids({"something": 1})
