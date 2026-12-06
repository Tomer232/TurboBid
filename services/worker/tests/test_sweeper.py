"""Sweeper: C-5, NF-10 (spec 005 AC-14); NF-8, spec 016 SK-2 and AC-7 (worker side)."""

from __future__ import annotations

import json
import threading

import httpx
import pytest
from worker.listing_client import UnexpectedResponse, _ids
from worker.sweeper import Sweeper
from worker_testkit import LISTING_ID, OTHER_ID, ok_closed, problem

NO_STUCK = {"stuck": 0, "timed_out": 0, "timeout_failed": 0}


def test_ac14_two_due_listings_both_closed_first_failure_does_not_stop_second(
    fake_listing, listing_client
):
    """AC-14 / C-5: close is called for both; a failure on the first does not stop the second."""
    fake_listing.due = [httpx.Response(200, json={"listing_ids": [LISTING_ID, OTHER_ID]})]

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
    assert counts == {"due": 2, "closed": 1, "failed": 1, **NO_STUCK}


def test_ac14_sweeper_survives_due_route_failure(fake_listing, listing_client):
    """C-5: if listing the due ids fails, the sweep logs and tries again next time."""
    fake_listing.due = [problem(503, "unhealthy")]
    assert Sweeper(listing_client).sweep_once() == {"due": 0, "closed": 0, "failed": 0, **NO_STUCK}
    assert fake_listing.calls("/close") == []


def test_c5_sweeper_runs_every_interval_until_stopped(fake_listing, listing_client):
    """C-5: the loop sweeps at once, then on each interval, and stops on request."""
    fake_listing.due = [httpx.Response(200, json={"listing_ids": [LISTING_ID]})]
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
    fake_listing.due = [httpx.Response(200, json={"listing_ids": [LISTING_ID]})]
    Sweeper(listing_client).sweep_once()
    ids = {r.headers["X-Request-Id"] for r in fake_listing.requests}
    assert len(ids) == 1


def test_c5_due_response_is_an_object_with_listing_ids():
    """C-5 / spec 002: `GET /listings/due` returns `{"listing_ids": [...]}`, empty when none."""
    assert _ids({"listing_ids": [LISTING_ID, OTHER_ID]}) == [LISTING_ID, OTHER_ID]
    assert _ids({"listing_ids": []}) == []


@pytest.mark.parametrize(
    "body",
    [
        [LISTING_ID],
        {"ids": [LISTING_ID]},
        {"listing_ids": [{"id": LISTING_ID}]},
        {"listing_ids": LISTING_ID},
        {"listing_ids": None},
    ],
    ids=["bare_list", "other_key", "objects", "not_a_list", "null"],
)
def test_c5_any_other_due_shape_raises(body):
    """C-5 / spec 002: any other shape raises UnexpectedResponse."""
    with pytest.raises(UnexpectedResponse):
        _ids(body)


def test_c5_unexpected_due_shape_stops_the_sweep_without_closing(fake_listing, listing_client):
    """C-5: a wrong shape is logged and nothing is closed; the next sweep tries again."""
    fake_listing.due = [httpx.Response(200, json=[LISTING_ID])]
    assert Sweeper(listing_client).sweep_once() == {"due": 0, "closed": 0, "failed": 0, **NO_STUCK}
    assert fake_listing.calls("/close") == []


# ---------- spec 016: stuck checks (NF-8) ----------


def _stuck(*listing_ids: str) -> list[httpx.Response]:
    return [httpx.Response(200, json={"listing_ids": list(listing_ids)})]


def _transitioned(fake_listing) -> dict[str, dict]:
    return {
        r.url.path.split("/")[-2]: json.loads(r.content) for r in fake_listing.calls("/transitions")
    }


def test_016_ac7_stuck_listing_fails_with_check_timeout_in_one_sweep(fake_listing, listing_client):
    """016 AC-7 / SK-2: listing-service lists the listing checking for 11 minutes, not the one
    at 9 minutes (SK-1); one sweep moves it to check_failed with check_timeout and a message
    telling the seller to submit again."""
    fake_listing.stuck = _stuck(LISTING_ID)

    counts = Sweeper(listing_client).sweep_once()

    assert _transitioned(fake_listing) == {
        LISTING_ID: {
            "to": "check_failed",
            "reason": {
                "code": "check_timeout",
                "message": "The check took too long. Submit the listing again to retry.",
                "details": {},
            },
        }
    }
    assert counts == {
        "due": 0,
        "closed": 0,
        "failed": 0,
        "stuck": 1,
        "timed_out": 1,
        "timeout_failed": 0,
    }


def test_016_sk2_a_failing_stuck_listing_does_not_stop_the_next(fake_listing, listing_client):
    """SK-2: a 5xx on the first stuck listing is logged; the second is still timed out."""
    fake_listing.stuck = _stuck(LISTING_ID, OTHER_ID)

    def transition(request: httpx.Request) -> httpx.Response:
        if LISTING_ID in request.url.path:
            return problem(503, "unhealthy")
        return httpx.Response(200, json={"id": OTHER_ID})

    fake_listing.transition = transition

    counts = Sweeper(listing_client).sweep_once()

    assert (counts["stuck"], counts["timed_out"], counts["timeout_failed"]) == (2, 1, 1)
    assert fake_listing.calls(f"{OTHER_ID}/transitions")


def test_016_sk2_check_that_finished_meanwhile_is_left_alone(fake_listing, listing_client):
    """SK-2: a listing that went live between the list and the transition answers
    409 invalid_transition; that is neither a timeout nor a failure, and is not retried."""
    fake_listing.stuck = _stuck(LISTING_ID)
    fake_listing.transition = [problem(409, "invalid_transition")]

    counts = Sweeper(listing_client).sweep_once()

    assert (counts["stuck"], counts["timed_out"], counts["timeout_failed"]) == (1, 0, 0)
    assert len(fake_listing.calls("/transitions")) == 1


def test_016_sk2_stuck_route_failing_does_not_stop_closing_due_listings(
    fake_listing, listing_client
):
    """SK-2 / C-5: each half of the sweep survives the other half failing."""
    fake_listing.due = [httpx.Response(200, json={"listing_ids": [LISTING_ID]})]
    fake_listing.stuck = [problem(503, "unhealthy")]

    counts = Sweeper(listing_client).sweep_once()

    assert counts == {"due": 1, "closed": 1, "failed": 0, **NO_STUCK}


def test_016_sk2_due_route_failing_does_not_stop_timing_out(fake_listing, listing_client):
    """SK-2 / C-5: the other way round."""
    fake_listing.due = [problem(503, "unhealthy")]
    fake_listing.stuck = _stuck(LISTING_ID)

    counts = Sweeper(listing_client).sweep_once()

    assert (counts["due"], counts["timed_out"]) == (0, 1)
