"""Document checks (spec 006c): `listing.created`, `document.added`, `document.removed` and
`badges.reevaluate`. AC-1 to AC-17, O-9, NF-12, NF-30. Spec 019 ME-8: AC-11, AC-22.
Spec 022: AC-10, MU-11.

listing-service and agent-service are CheckServices (checks_testkit); SQS is moto.
"""

from __future__ import annotations

import contextlib
import json
import logging
import threading
import time
from dataclasses import replace
from pathlib import Path

import httpx
import pytest
from checks_testkit import (
    FILE_NAME,
    MILEAGE_BLOCK,
    OTHER_VIN,
    PLATE,
    QUOTE,
    VIN,
    CheckServices,
    blocked_on_mileage,
    blocked_on_vin,
    reading,
    unverified_mileage,
)
from tb_common.logs import JsonFormatter
from worker.agent_client import AgentClient, AiUnavailable
from worker.checks import ReevaluateFailed
from worker.handlers import HANDLERS, Deps
from worker.listing_client import ListingClient
from worker.messages import InvalidPayload, Message
from worker.service_client import ServiceClient, ServiceUnavailable
from worker.visibility import EXTEND_TO_SECONDS
from worker_testkit import LISTING_ID, MODEL_KEY, OTHER_ID, event, poll_and_wait, problem

DOC_A = "a1a1a1a1-0000-4000-8000-000000000001"
DOC_B = "b2b2b2b2-0000-4000-8000-000000000002"
DOC_C = "c3c3c3c3-0000-4000-8000-000000000003"
THIRD_ID = "9e8d7c6b-5a49-4382-a716-151413121110"
REVISION = "3d3d362e-54cd-4bc5-9df8-a40bb692bf45"


@pytest.fixture
def services() -> CheckServices:
    return CheckServices(documents={DOC_A: "uploaded", DOC_B: "uploaded"})


@pytest.fixture
def check_deps(deps: Deps, services: CheckServices) -> Deps:
    def client(base_url: str) -> ServiceClient:
        return ServiceClient(base_url, transport=services.client_transport(), sleep=lambda _s: None)

    return replace(
        deps,
        listing=ListingClient(client("http://listing.test")),
        agent=AgentClient(client("http://agent.test")),
    )


def run(event_type: str, deps: Deps, extensions: list[int] | None = None, **payload) -> None:
    """Call the registered handler the way the consumer does, without the queue."""
    message = Message(
        event_type=event_type,
        payload={"request_id": "req-checks", **payload},
        request_id="req-checks",
        message_id="m-1",
        receive_count=1,
        _extend=(extensions if extensions is not None else []).append,
    )
    HANDLERS[event_type](message, deps)


def created(deps: Deps) -> None:
    run("listing.created", deps, listing_id=LISTING_ID)


def ai_unavailable_for(document_id: str):
    def respond(request: httpx.Request) -> httpx.Response:
        if document_id in request.content.decode():
            return problem(503, "ai_unavailable")
        return httpx.Response(200, json=reading(DOC_B))

    return respond


# ---------- listing.created ----------


def test_ac1_happy_path_reads_stores_evaluates_card_then_live_in_order(services, check_deps):
    """AC-1 / O-2, O-5, O-6: two reads, two stored readings, one evaluate after both, one card,
    then one transition to live, in that order."""
    created(check_deps)

    reads = services.calls_to("read_document")
    stores = services.calls_to("store_reading")
    assert sorted(reads) == [f"read_document {DOC_A}", f"read_document {DOC_B}"]
    assert sorted(stores) == [f"store_reading {DOC_A}", f"store_reading {DOC_B}"]
    for document_id in (DOC_A, DOC_B):
        assert services.index(f"read_document {document_id}") < services.index(
            f"store_reading {document_id}"
        )
    assert services.calls_to("evaluate") == [f"evaluate {LISTING_ID}"]
    assert services.calls_to("store_card") == [f"store_card {LISTING_ID}"]
    assert services.calls_to("transition") == [f"transition {LISTING_ID}"]
    evaluate_at = services.index(f"evaluate {LISTING_ID}")
    assert all(services.index(s) < evaluate_at for s in stores)
    assert evaluate_at < services.index(f"store_card {LISTING_ID}")
    assert services.calls[-1] == f"transition {LISTING_ID}"
    assert services.transitions == [
        {"to": "live", "reason": {"code": "checks_passed", "message": "", "details": {}}}
    ]
    assert services.cards == {LISTING_ID: f"card of {LISTING_ID}"}


def test_ac1_read_request_carries_the_listing_plate_and_file_location(services, check_deps):
    """O-2 / 006b RD-1: the read body is the document id, listing id, plate, S3 location and
    content type; the stored reading is the reading agent-service returned."""
    services.documents = {DOC_A: "uploaded"}
    created(check_deps)

    (read,) = [r for r in services.requests if r.url.path == "/internal/v1/documents/read"]
    assert json.loads(read.content) == {
        "document_id": DOC_A,
        "listing_id": LISTING_ID,
        "plate": PLATE,
        "s3_bucket": "turbobid-files",
        "s3_key": f"listings/{LISTING_ID}/documents/{DOC_A}.pdf",
        "content_type": "application/pdf",
    }
    assert services.stored_readings[DOC_A] == reading(DOC_A)


def test_ac1_from_the_queue_message_deleted_and_request_id_passed_on(
    queues, services, check_deps, make_consumer
):
    """AC-1 through the consumer: the message is deleted after the listing goes live, and every
    call, including the reads run in their own threads, carries the payload's request id."""
    queues.send(event("listing.created", listing_id=LISTING_ID, request_id="req-queue-1"))
    poll_and_wait(make_consumer(deps=check_deps))

    assert services.went_live()
    assert queues.count() == 0
    assert {r.headers["X-Request-Id"] for r in services.requests} == {"req-queue-1"}


def test_ac2_listing_already_live_loads_it_and_stops(services, check_deps):
    """AC-2 / O-1: a redelivered listing.created for a live listing makes no other call."""
    services.status = "live"
    created(check_deps)
    assert services.calls == [f"get_listing {LISTING_ID}"]


def test_o1_unknown_listing_stops_after_loading(services, check_deps):
    """O-1: listing-service does not know the listing: nothing to check, nothing raised."""
    services.overrides["get_listing"] = lambda _r: problem(404, "listing_not_found")
    created(check_deps)
    assert services.calls == [f"get_listing {LISTING_ID}"]


def test_ac3_no_documents_evaluates_and_goes_live(services, check_deps):
    """AC-3 / O-2: no read, then evaluate, card, live."""
    services.documents = {}
    created(check_deps)
    assert services.calls == [
        f"get_listing {LISTING_ID}",
        f"list_documents {LISTING_ID}",
        f"evaluate {LISTING_ID}",
        f"store_card {LISTING_ID}",
        f"transition {LISTING_ID}",
    ]
    assert services.went_live()


def test_ac4_only_uploaded_documents_are_read(services, check_deps):
    """AC-4 / O-2: a document already `read` is not read again."""
    services.documents = {DOC_A: "read", DOC_B: "uploaded"}
    created(check_deps)
    assert services.calls_to("read_document") == [f"read_document {DOC_B}"]
    assert services.calls_to("store_reading") == [f"store_reading {DOC_B}"]
    assert services.went_live()


def test_ac5_reads_of_three_documents_overlap(services, check_deps):
    """AC-5 / NF-12: each read waits until all three have started; run one after the other,
    the barrier would break and the check would fail."""
    services.documents = {DOC_A: "uploaded", DOC_B: "uploaded", DOC_C: "uploaded"}
    all_started = threading.Barrier(3, timeout=5)

    def read_when_all_started(request: httpx.Request) -> httpx.Response:
        all_started.wait()
        return services.read_document(request, "")

    services.overrides["read_document"] = read_when_all_started
    created(check_deps)

    assert not all_started.broken
    assert len(services.calls_to("store_reading")) == 3
    assert services.went_live()


def test_nf12_at_most_five_reads_at_once(services, check_deps):
    """NF-12: seven documents are read with at most five in flight."""
    services.documents = {f"d0000000-0000-4000-8000-00000000000{i}": "uploaded" for i in range(7)}
    lock = threading.Lock()
    first_batch = threading.Barrier(5, timeout=10)
    started = in_flight = peak = 0

    def slow_read(request: httpx.Request) -> httpx.Response:
        nonlocal started, in_flight, peak
        with lock:
            started += 1
            in_flight += 1
            peak = max(peak, in_flight)
            wait_for_peers = started <= 5
        # Wait for all five readers even on a loaded runner. The final pair must not wait.
        if wait_for_peers:
            first_batch.wait()
        with lock:
            in_flight -= 1
        return services.read_document(request, "")

    services.overrides["read_document"] = slow_read
    created(check_deps)

    assert peak == 5
    assert len(services.calls_to("store_reading")) == 7


def test_ac6_unreadable_reading_is_stored_and_listing_goes_live(services, check_deps):
    """AC-6 / O-3: `unreadable` is a normal result."""

    def one_unreadable(request: httpx.Request) -> httpx.Response:
        if DOC_A in request.content.decode():
            return httpx.Response(200, json=reading(DOC_A, outcome="unreadable"))
        return httpx.Response(200, json=reading(DOC_B))

    services.overrides["read_document"] = one_unreadable
    created(check_deps)

    assert services.stored_readings[DOC_A]["outcome"] == "unreadable"
    assert services.stored_readings[DOC_B]["outcome"] == "read"
    assert services.went_live()


def test_ac7_ai_unavailable_fails_the_check_and_keeps_the_other_reading(services, check_deps):
    """AC-7 / O-4: one transition to check_failed with ai_unavailable; the other document's
    reading is stored; no evaluate, no live."""
    services.overrides["read_document"] = ai_unavailable_for(DOC_A)
    created(check_deps)

    assert services.transitions == [
        {"to": "check_failed", "reason": {"code": "ai_unavailable", "message": "", "details": {}}}
    ]
    assert services.calls_to("store_reading") == [f"store_reading {DOC_B}"]
    assert services.calls_to("evaluate") == []
    assert not services.went_live()
    # The service client's own retries ran first (W-6).
    assert services.calls_to("read_document").count(f"read_document {DOC_A}") == 3


def test_o4_retry_after_ai_unavailable_reads_only_what_is_left(services, check_deps):
    """O-4: after the seller retries, the reading stored the first time is not read again."""
    services.overrides["read_document"] = ai_unavailable_for(DOC_A)
    created(check_deps)
    services.overrides.clear()
    services.status = "checking"  # the seller submitted again
    services.calls.clear()

    created(check_deps)

    assert services.calls_to("read_document") == [f"read_document {DOC_A}"]
    assert services.went_live()


def test_ac9_blocked_licence_fails_with_both_values_and_stores_no_card(services, check_deps):
    """AC-9 / O-5, C-2: check_failed with licence_mismatch and the VIN pair in details.
    Spec 019 AC-11 / ME-8: the block has no `code`, as from a listing-service before 019."""
    services.overrides["evaluate"] = lambda _r: blocked_on_vin()
    created(check_deps)

    assert services.transitions == [
        {
            "to": "check_failed",
            "reason": {
                "code": "licence_mismatch",
                "message": "",
                "details": {"fields": [{"name": "vin", "registry": VIN, "licence": OTHER_VIN}]},
            },
        }
    ]
    assert services.calls_to("store_card") == []


def test_041_wc1_ac1_unconfirmed_licence_fails_the_submission(services, check_deps) -> None:
    services.overrides["evaluate"] = lambda _r: httpx.Response(
        200, json={"blocked": {"code": "licence_unconfirmed", "fields": []}}
    )
    created(check_deps)

    assert services.transitions == [
        {
            "to": "check_failed",
            "reason": {"code": "licence_unconfirmed", "message": "", "details": {"fields": []}},
        }
    ]
    assert services.calls_to("store_card") == []


def test_ac10_rejected_reading_fails_with_internal_error_and_logs_the_listing(
    services, check_deps, caplog
):
    """AC-10 / O-7: a 422 on store-reading is our bug: check_failed with internal_error and an
    error log carrying the listing id, the route and the response code."""
    services.overrides["store_reading"] = lambda _r: problem(422, "validation_error")
    created(check_deps)

    assert [t["reason"]["code"] for t in services.transitions] == ["internal_error"]
    assert services.transitions[0]["to"] == "check_failed"
    errors = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert any(
        r.listing_id == LISTING_ID
        and r.route == "PUT /internal/v1/documents/{document_id}/reading"
        and r.status_code == 422
        for r in errors
    )


def test_o7_rejected_card_fails_with_internal_error(services, check_deps):
    """O-7: a card agent-service refuses (here 409 embedding_model_mismatch) is our bug too."""
    services.overrides["store_card"] = lambda _r: problem(409, "embedding_model_mismatch")
    created(check_deps)
    assert [t["reason"]["code"] for t in services.transitions] == ["internal_error"]


def test_ac11_evaluate_500_after_retries_raises_and_makes_no_transition(services, check_deps):
    """AC-11 / O-8: a 5xx that outlives the retries raises, so the message is redelivered."""
    services.overrides["evaluate"] = lambda _r: problem(500, "internal_error")
    with pytest.raises(ServiceUnavailable):
        created(check_deps)
    assert len(services.calls_to("evaluate")) == 3
    assert services.calls_to("transition") == []


def read_timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("slow", request=request)


def test_o8_read_timeout_after_retries_raises(services, check_deps):
    """O-8: a read that keeps timing out raises; nothing moves the listing."""
    services.overrides["read_document"] = read_timeout
    with pytest.raises(ServiceUnavailable):
        created(check_deps)
    assert services.calls_to("transition") == []


def test_o8_failed_message_stays_on_the_queue(queues, services, check_deps, make_consumer):
    """O-8 / NF-7: the raised failure leaves the message queued for redelivery."""
    services.overrides["evaluate"] = lambda _r: problem(503, "unhealthy")
    queues.send(event("listing.created", listing_id=LISTING_ID))
    poll_and_wait(make_consumer(deps=check_deps))
    assert queues.count() == 1


FAILING_SCENARIOS = {
    "ai_unavailable": ("read_document", lambda _r: problem(503, "ai_unavailable")),
    "read_timeout": ("read_document", read_timeout),
    "read_rejected": ("read_document", lambda _r: problem(404, "object_not_found")),
    "reading_rejected": ("store_reading", lambda _r: problem(422, "validation_error")),
    "reading_500": ("store_reading", lambda _r: problem(500, "internal_error")),
    "blocked": ("evaluate", lambda _r: blocked_on_vin()),
    "evaluate_500": ("evaluate", lambda _r: problem(500, "internal_error")),
    "evaluate_409": ("evaluate", lambda _r: problem(409, "listing_not_evaluable")),
    "card_rejected": ("store_card", lambda _r: problem(409, "embedding_model_mismatch")),
    "read_embedding_unavailable": (
        "read_document",
        lambda _r: problem(503, "embedding_unavailable"),
    ),
    "read_storage_unavailable": ("read_document", lambda _r: problem(503, "storage_unavailable")),
    "card_embedding_unavailable": ("store_card", lambda _r: problem(503, "embedding_unavailable")),
    "card_500": ("store_card", lambda _r: problem(500, "internal_error")),
}


@pytest.mark.parametrize("scenario", list(FAILING_SCENARIOS))
def test_ac8_no_failing_scenario_reaches_live(services, check_deps, scenario):
    """AC-8: in every failing scenario the live transition is never called."""
    route, responder = FAILING_SCENARIOS[scenario]
    services.overrides[route] = responder
    # O-8 and live-listing scenarios raise; the point here is what was called.
    with contextlib.suppress(ServiceUnavailable, AiUnavailable):
        created(check_deps)
    assert not any(
        json.loads(r.content)["to"] == "live"
        for r in services.requests
        if r.url.path.endswith("/transitions")
    )


def test_ac18_read_embedding_unavailable_fails_with_ai_unavailable(services, check_deps):
    """AC-18 / O-4: a read whose last answer is 503 embedding_unavailable ends in one
    check_failed with ai_unavailable; the other reading stays stored; never live."""

    def embedding_down_for_a(request: httpx.Request) -> httpx.Response:
        if DOC_A in request.content.decode():
            return problem(503, "embedding_unavailable")
        return services.read_document(request)

    services.overrides["read_document"] = embedding_down_for_a
    created(check_deps)

    assert [(t["to"], t["reason"]["code"]) for t in services.transitions] == [
        ("check_failed", "ai_unavailable")
    ]
    assert services.calls_to("store_reading") == [f"store_reading {DOC_B}"]
    assert not services.went_live()


def test_ac18_card_embedding_unavailable_fails_with_ai_unavailable(services, check_deps):
    """AC-18 / O-4: the card store answering 503 embedding_unavailable after the retries ends
    in one check_failed with ai_unavailable and no live."""
    services.overrides["store_card"] = lambda _r: problem(503, "embedding_unavailable")
    created(check_deps)

    assert len(services.calls_to("store_card")) == 3
    assert [(t["to"], t["reason"]["code"]) for t in services.transitions] == [
        ("check_failed", "ai_unavailable")
    ]


@pytest.mark.parametrize("route", ["read_document", "store_card"])
def test_ac18_embedding_unavailable_on_a_live_listing_raises_without_transition(
    services, check_deps, route
):
    """AC-18 / O-13: on a live listing the same answers raise and change no status."""
    services.status = "live"
    services.documents = {DOC_A: "uploaded"}
    services.overrides[route] = lambda _r: problem(503, "embedding_unavailable")
    with pytest.raises(AiUnavailable):
        run("document.added", check_deps, listing_id=LISTING_ID, document_id=DOC_A)
    assert services.calls_to("transition") == []
    assert services.status == "live"


def test_o4_storage_unavailable_keeps_raising(services, check_deps):
    """O-8: 503 storage_unavailable is not Bedrock being down: it raises, no transition."""
    services.overrides["read_document"] = lambda _r: problem(503, "storage_unavailable")
    with pytest.raises(ServiceUnavailable):
        created(check_deps)
    assert services.calls_to("transition") == []


# ---------- document.added and document.removed ----------


def test_ac12_document_added_to_live_listing(services, check_deps):
    """AC-12 / O-11, O-12: one read, one stored reading, one evaluate, one card; the listing's
    status is never touched. 016 CP-2: the added document shows `reading`, then `done`."""
    services.status = "live"
    services.documents = {DOC_A: "read", DOC_B: "uploaded"}
    run("document.added", check_deps, listing_id=LISTING_ID, document_id=DOC_B)

    assert services.writes() == [
        f"check_status {DOC_B} reading",
        f"read_document {DOC_B}",
        f"store_reading {DOC_B}",
        f"check_status {DOC_B} done",
        f"evaluate {LISTING_ID}",
        f"store_card {LISTING_ID}",
    ]
    assert services.calls_to("transition") == []


def test_o16_document_added_twice_reads_once(services, check_deps):
    """O-16: the second delivery finds the document no longer `uploaded`; it only refreshes
    the badges again."""
    services.status = "live"
    services.documents = {DOC_B: "uploaded"}
    for _ in range(2):
        run("document.added", check_deps, listing_id=LISTING_ID, document_id=DOC_B)
    assert services.calls_to("read_document") == [f"read_document {DOC_B}"]
    assert len(services.calls_to("store_card")) == 2


def test_027_live_check_redelivery_finishes_index_cleanup_without_reading_again(
    services: CheckServices,
    check_deps: Deps,
) -> None:
    services.status = "live"
    services.document_attempts[DOC_A] = 2
    completed = False

    def start(_request: httpx.Request) -> httpx.Response:
        result = {"status": "done", "revision": REVISION} if completed else {"status": "reading"}
        return httpx.Response(200, json=result)

    def read(request: httpx.Request) -> httpx.Response:
        assert json.loads(request.content)["document_check_attempt"] == 2
        return httpx.Response(200, json={**reading(DOC_A), "revision": REVISION})

    def complete(request: httpx.Request) -> httpx.Response:
        nonlocal completed
        body = json.loads(request.content)
        assert body["reading"] == reading(DOC_A)
        assert body["revision"] == REVISION
        completed = True
        return start(request)

    services.overrides.update(
        start_document_check=start,
        read_document=read,
        complete_document_check=complete,
        delete_chunks=lambda _request: problem(503, "unavailable"),
    )
    payload = {"listing_id": LISTING_ID, "document_id": DOC_A, "document_check_attempt": 2}
    with pytest.raises(ServiceUnavailable):
        run("document.recheck", check_deps, **payload)
    del services.overrides["delete_chunks"]
    run("document.recheck", check_deps, **payload)
    assert services.calls_to("read_document") == [f"read_document {DOC_A}"]
    assert services.calls_to("complete_document_check") == [f"complete_document_check {DOC_A}"]
    assert services.cards
    [last_cleanup] = [request for request in services.requests if request.method == "DELETE"][-1:]
    assert dict(last_cleanup.url.params) == {"document_check_attempt": "2", "revision": REVISION}


@pytest.mark.parametrize(
    ("status", "code", "failure"),
    [(503, "ai_unavailable", "service_failure"), (404, "object_not_found", "file_missing")],
)
def test_027_live_check_reports_worker_failure(
    services: CheckServices,
    check_deps: Deps,
    status: int,
    code: str,
    failure: str,
) -> None:
    services.status = "live"
    services.document_attempts[DOC_A] = 1

    def complete(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["failure"] == failure
        assert body["reading"] is None
        return httpx.Response(200, json={"status": "failed"})

    services.overrides.update(
        start_document_check=lambda _request: httpx.Response(200, json={"status": "reading"}),
        read_document=lambda _request: problem(status, code),
        complete_document_check=complete,
    )
    run(
        "document.added",
        check_deps,
        listing_id=LISTING_ID,
        document_id=DOC_A,
        document_check_attempt=1,
    )
    assert services.calls_to("complete_document_check") == [f"complete_document_check {DOC_A}"]
    assert not services.calls_to("evaluate")
    assert not services.calls_to("delete_chunks")


def test_ac13_document_removed_drops_chunks_then_evaluates(services, check_deps):
    """AC-13 / O-11, D-15: chunks deleted, then evaluate and card; no read, no transition."""
    services.status = "live"
    services.documents = {DOC_B: "read"}
    run("document.removed", check_deps, listing_id=LISTING_ID, document_id=DOC_A)

    assert services.writes() == [
        f"delete_chunks {DOC_A}",
        f"evaluate {LISTING_ID}",
        f"store_card {LISTING_ID}",
    ]


def test_ac14_document_added_for_a_closed_listing_only_loads_it(services, check_deps) -> None:
    """AC-14 / O-10: a closed listing does not start a document reading."""
    services.status = "closed"
    run("document.added", check_deps, listing_id=LISTING_ID, document_id=DOC_A)
    assert services.calls == [f"get_listing {LISTING_ID}"]


def test_027_removal_still_drops_chunks_if_listing_closed_after_removal(
    services: CheckServices, check_deps: Deps
) -> None:
    services.status = "closed"
    run("document.removed", check_deps, listing_id=LISTING_ID, document_id=DOC_A)
    assert services.calls == [f"get_listing {LISTING_ID}", f"delete_chunks {DOC_A}"]


@pytest.mark.parametrize("status", ["check_failed", "checking"])
def test_050_removal_off_live_drops_chunks_without_evaluating(
    services: CheckServices, check_deps: Deps, status: str
) -> None:
    """043 RT-1: a document deleted after a failed check loses its chunks and text; a listing
    that is not live has no badges to refresh, even if it was resubmitted meanwhile."""
    services.status = status
    run("document.removed", check_deps, listing_id=LISTING_ID, document_id=DOC_A)
    assert services.calls == [f"get_listing {LISTING_ID}", f"delete_chunks {DOC_A}"]


def test_o13_failure_on_a_live_listing_raises_and_keeps_it_live(services, check_deps):
    """O-12, O-13: a rejected reading on a live listing is logged and raised; no transition."""
    services.status = "live"
    services.overrides["store_reading"] = lambda _r: problem(422, "validation_error")
    with pytest.raises(Exception, match="422"):
        run("document.added", check_deps, listing_id=LISTING_ID, document_id=DOC_A)
    assert services.calls_to("transition") == []
    assert services.status == "live"


def test_o12_blocked_on_a_live_listing_is_raised_without_transition(services, check_deps):
    """O-12: `blocked` cannot occur for a live listing; if it does, no card, no transition."""
    services.status = "live"
    services.overrides["evaluate"] = lambda _r: blocked_on_vin()
    with pytest.raises(Exception, match="blocked"):
        run("document.removed", check_deps, listing_id=LISTING_ID, document_id=DOC_A)
    assert services.calls_to("store_card") == []
    assert services.calls_to("transition") == []


# ---------- listing.badge_actions_changed (spec 051c) ----------


def test_051c_a_seller_answer_re_evaluates_a_live_listing_once(services, check_deps):
    """A live listing still at the event's revision is evaluated and its card stored."""
    services.status, services.evaluation_revision = "live", 7
    run("listing.badge_actions_changed", check_deps, listing_id=LISTING_ID, evaluation_revision=7)
    assert services.writes() == [f"evaluate {LISTING_ID}", f"store_card {LISTING_ID}"]


@pytest.mark.parametrize(("status", "revision"), [("live", 8), ("checking", 7), ("closed", 7)])
def test_051c_a_later_revision_or_a_listing_not_live_is_skipped(
    services, check_deps, status, revision
):
    """A replay finds a later revision; a check or a close needs no answer refresh."""
    services.status, services.evaluation_revision = status, revision
    run("listing.badge_actions_changed", check_deps, listing_id=LISTING_ID, evaluation_revision=7)
    assert services.writes() == []


def test_051c_an_event_without_a_revision_is_invalid(services, check_deps):
    with pytest.raises(InvalidPayload):
        run("listing.badge_actions_changed", check_deps, listing_id=LISTING_ID)


@pytest.mark.parametrize("status", ["live", "closed"])
def test_051b_b3_refresh_without_model_calls(
    services: CheckServices, check_deps: Deps, status: str
) -> None:
    services.status = status
    run("listing.history_changed", check_deps, listing_id=LISTING_ID, history_revision=2)
    expected = [f"get_listing {LISTING_ID}"]
    if status == "live":
        expected.append(f"evaluate {LISTING_ID}")
    assert services.calls == expected


# ---------- badges.reevaluate ----------


def test_ac15_reevaluate_continues_past_a_failing_listing_then_raises(services, check_deps, caplog):
    """AC-15 / O-14: the second listing fails on evaluate; the first and third are evaluated
    and their cards stored, and the handler raises."""
    services.live_ids = [LISTING_ID, OTHER_ID, THIRD_ID]

    def second_fails(request: httpx.Request) -> httpx.Response:
        if OTHER_ID in request.url.path:
            return problem(500, "internal_error")
        return services.evaluate(request, request.url.path.split("/")[-2])

    services.overrides["evaluate"] = second_fails
    with pytest.raises(ReevaluateFailed):
        run("badges.reevaluate", check_deps)

    assert set(services.cards) == {LISTING_ID, THIRD_ID}
    assert f"evaluate {THIRD_ID}" in services.calls
    failures = [
        r for r in caplog.records if r.getMessage() == "re-evaluating a live listing failed"
    ]
    assert [r.listing_id for r in failures] == [OTHER_ID]


def test_o14_reevaluate_continues_past_embedding_unavailable(services, check_deps):
    """O-14: Bedrock down on one live listing's card store is that listing's failure only."""
    services.live_ids = [LISTING_ID, OTHER_ID]

    def first_card_fails(request: httpx.Request) -> httpx.Response:
        if LISTING_ID in request.url.path:
            return problem(503, "embedding_unavailable")
        return services.store_card(request, OTHER_ID)

    services.overrides["store_card"] = first_card_fails
    with pytest.raises(ReevaluateFailed):
        run("badges.reevaluate", check_deps)
    assert services.cards == {OTHER_ID: f"card of {OTHER_ID}"}


def test_o14_reevaluate_with_every_listing_fine_returns(services, check_deps):
    """O-14: evaluate and card for each live listing, no read, no transition. 016 AC-5 / MS-3:
    then one refresh of the model statistics chunks."""
    services.live_ids = [LISTING_ID, OTHER_ID]
    run("badges.reevaluate", check_deps)
    assert services.writes() == [
        f"evaluate {LISTING_ID}",
        f"store_card {LISTING_ID}",
        f"evaluate {OTHER_ID}",
        f"store_card {OTHER_ID}",
        "refresh_model_stats",
    ]


# ---------- idempotency, visibility, logs ----------


def test_ac16_same_message_twice_second_run_makes_no_writes(services, check_deps):
    """AC-16 / O-16: the second run finds the listing live and writes nothing."""
    created(check_deps)
    writes_after_first = services.writes()
    assert services.status == "live"

    created(check_deps)

    assert services.writes() == writes_after_first
    assert services.calls[-1] == f"get_listing {LISTING_ID}"


def test_o9_visibility_is_extended_while_the_handler_works(services, check_deps):
    """O-9 / W-5: a slow check keeps its message hidden; extensions stop when it ends."""
    check_deps = replace(check_deps, visibility_every_seconds=0.02)

    def slow_read(request: httpx.Request) -> httpx.Response:
        time.sleep(0.2)
        return services.read_document(request, "")

    services.overrides["read_document"] = slow_read
    extensions: list[int] = []
    run("listing.created", check_deps, extensions, listing_id=LISTING_ID)
    count_at_end = len(extensions)
    time.sleep(0.1)

    assert count_at_end >= 2
    assert set(extensions) == {EXTEND_TO_SECONDS}
    assert len(extensions) == count_at_end


def test_ac17_no_log_line_holds_a_file_name_or_field_value(services, check_deps, caplog):
    """AC-17 / NF-30: a full run (reads, then a blocked licence) logs ids, never the file name,
    the plate, a VIN, a quote or the card text."""
    caplog.set_level(logging.DEBUG)
    created(check_deps)
    services.status = "checking"
    services.documents = {DOC_C: "uploaded"}
    services.overrides["evaluate"] = lambda _r: blocked_on_vin()
    created(check_deps)

    formatter = JsonFormatter()
    lines = [formatter.format(r) for r in caplog.records]
    assert any('"step": "read_document"' in line for line in lines)
    for secret in (FILE_NAME, PLATE, VIN, OTHER_VIN, QUOTE, f"card of {LISTING_ID}"):
        assert not [line for line in lines if secret in line], secret


def test_nf30_each_step_logs_start_and_end_with_duration_and_outcome(services, check_deps, caplog):
    """NF-30: every step has a start line and an end line with duration and outcome."""
    caplog.set_level(logging.INFO)
    created(check_deps)
    started = [r for r in caplog.records if r.getMessage() == "step started"]
    finished = [r for r in caplog.records if r.getMessage() == "step finished"]
    steps = {r.step for r in finished}
    assert steps == {
        "read_document",
        "store_reading",
        "gallery_review",
        "evaluate",
        "store_listing_card",
        "transition",
    }
    assert len(started) == len(finished)
    assert all(r.outcome == "ok" and r.duration_ms >= 0 for r in finished)
    assert all(r.listing_id == LISTING_ID for r in finished)


# ---------- spec 016: document progress (C-15) ----------


def test_016_ac2_each_document_reading_before_its_read_then_done_or_failed(services, check_deps):
    """016 AC-2 / CP-2: two documents; each is `reading` before its read and `done` or
    `failed` after its reading is stored; the one read `unreadable` ends `failed`."""

    def first_unreadable(request: httpx.Request) -> httpx.Response:
        if DOC_A in request.content.decode():
            return httpx.Response(200, json=reading(DOC_A, outcome="unreadable"))
        return httpx.Response(200, json=reading(DOC_B))

    services.overrides["read_document"] = first_unreadable
    created(check_deps)

    assert services.check_statuses(DOC_A) == ["reading", "failed"]
    assert services.check_statuses(DOC_B) == ["reading", "done"]
    for document_id, ended in ((DOC_A, "failed"), (DOC_B, "done")):
        reading_at = services.index(f"check_status {document_id} reading")
        assert reading_at < services.index(f"read_document {document_id}")
        assert services.index(f"store_reading {document_id}") < services.index(
            f"check_status {document_id} {ended}"
        )
    assert services.went_live()


def test_016_cp2_other_car_reading_ends_failed(services, check_deps):
    """CP-2: `done` means the read ended `read`; any other outcome is `failed`."""
    services.documents = {DOC_A: "uploaded"}
    services.overrides["read_document"] = lambda _r: httpx.Response(
        200, json=reading(DOC_A, outcome="other_car")
    )
    created(check_deps)
    assert services.check_statuses(DOC_A) == ["reading", "failed"]


def test_037b_sr2_uses_the_outcome_stored_by_listing_service(services, check_deps) -> None:
    """The reader cannot compare a chassis suffix with the registry."""
    services.documents = {DOC_A: "uploaded"}
    services.overrides["store_reading"] = lambda _request: httpx.Response(
        200,
        json={"status": "other_car"},
    )
    created(check_deps)
    assert services.check_statuses(DOC_A) == ["reading", "failed"]
    assert services.went_live()


def test_016_cp2_errored_read_ends_failed_and_the_check_fails_as_before(services, check_deps):
    """CP-2: a read that errored (ai_unavailable) is `failed`; the listing still fails with
    ai_unavailable (006c O-4)."""
    services.overrides["read_document"] = ai_unavailable_for(DOC_A)
    created(check_deps)

    assert services.check_statuses(DOC_A) == ["reading", "failed"]
    assert services.check_statuses(DOC_B) == ["reading", "done"]
    assert [t["reason"]["code"] for t in services.transitions] == ["ai_unavailable"]


def test_016_cp2_status_route_failing_after_an_error_keeps_the_original_failure(
    services, check_deps, caplog
):
    """CP-2: when `failed` cannot be recorded, the read's own error still decides the check,
    and the lost status is logged."""
    services.documents = {DOC_A: "uploaded"}
    services.overrides["read_document"] = ai_unavailable_for(DOC_A)

    def failed_status_down(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content)["status"] == "failed":
            return problem(503, "unhealthy")
        return httpx.Response(200, json={})

    services.overrides["check_status"] = failed_status_down
    created(check_deps)

    assert [t["reason"]["code"] for t in services.transitions] == ["ai_unavailable"]
    assert [
        r.document_id
        for r in caplog.records
        if r.getMessage() == "could not mark the document failed"
    ] == [DOC_A]


def test_016_cp2_status_rejected_fails_the_check_with_internal_error(services, check_deps):
    """CP-2 with 006c O-7: a 4xx from the status route is our bug, like any other route's."""
    services.overrides["check_status"] = lambda _r: problem(404, "document_not_found")
    created(check_deps)
    assert [t["reason"]["code"] for t in services.transitions] == ["internal_error"]
    assert services.calls_to("read_document") == []


# ---------- spec 016: model statistics (C-19) ----------


def test_016_ac5_reevaluate_refreshes_model_stats_once_after_the_listings(services, check_deps):
    """016 AC-5 / MS-3: one refresh, after every live listing was re-evaluated."""
    services.live_ids = [LISTING_ID, OTHER_ID, THIRD_ID]
    run("badges.reevaluate", check_deps)
    assert services.calls_to("refresh_model_stats") == ["refresh_model_stats"]
    assert services.calls[-1] == "refresh_model_stats"


def test_016_ac5_failing_refresh_raises_after_the_listings_and_moves_nothing(services, check_deps):
    """016 AC-5 / MS-3: the refresh failing raises (so the message is retried), after every
    listing's card was stored, and no listing changes status."""
    services.live_ids = [LISTING_ID, OTHER_ID]
    services.overrides["refresh_model_stats"] = lambda _r: problem(503, "registry_unavailable")

    with pytest.raises(ServiceUnavailable):
        run("badges.reevaluate", check_deps)

    assert set(services.cards) == {LISTING_ID, OTHER_ID}
    assert services.calls_to("transition") == []


def test_016_ac5_failing_listing_still_refreshes_then_raises(services, check_deps):
    """016 AC-5 / MS-3: a listing failing to re-evaluate does not skip the refresh."""
    services.live_ids = [LISTING_ID]
    services.overrides["evaluate"] = lambda _r: problem(500, "internal_error")

    with pytest.raises(ReevaluateFailed):
        run("badges.reevaluate", check_deps)

    assert services.calls_to("refresh_model_stats") == ["refresh_model_stats"]


def refresh_body(services) -> dict:
    (request,) = [r for r in services.requests if r.url.path.endswith("/model-stats/refresh")]
    return json.loads(request.content)


def test_060_refresh_sends_each_live_model_key_once(services, check_deps):
    """060 RI-5: the nightly refresh carries the live listings' model keys, a shared key once,
    so a model that qualifies again gets its chunk back without a new listing.live."""
    services.live_ids = [LISTING_ID, OTHER_ID, THIRD_ID]
    services.status = "live"

    run("badges.reevaluate", check_deps)

    assert refresh_body(services) == {"live_keys": [MODEL_KEY]}


def test_060_refresh_leaves_out_unreadable_and_no_longer_live_listings(services, check_deps):
    """060 RI-5: a listing that cannot be read, has ended, or has no model key adds no key;
    the stored chunks are still refreshed."""
    services.live_ids = [LISTING_ID, OTHER_ID, THIRD_ID]
    other_key = {"make_code": "0999", "model_code": "0001", "year": 2021}

    def get_listing(request: httpx.Request) -> httpx.Response:
        listing_id = request.url.path.rsplit("/", 1)[1]
        if listing_id == OTHER_ID:
            return problem(503, "service_unavailable")
        body = {"id": listing_id, "status": "live", "plate": PLATE, "model_key": other_key}
        if listing_id == THIRD_ID:
            body |= {"status": "ended", "model_key": MODEL_KEY}
        return httpx.Response(200, json=body)

    services.overrides["get_listing"] = get_listing
    with contextlib.suppress(ReevaluateFailed, ServiceUnavailable):
        run("badges.reevaluate", check_deps)

    assert refresh_body(services) == {"live_keys": [other_key]}


# ---------- spec 016: a check that finishes after it timed out (NF-8) ----------


def test_016_ac7_late_check_result_409_is_acked_and_logged(
    queues, services, check_deps, make_consumer, caplog
):
    """016 AC-7 / SK-3: the sweeper already moved the listing to check_failed, so the
    transition answers 409 invalid_transition; the message is deleted, not retried, and
    the drop is logged."""
    services.overrides["transition"] = lambda _r: problem(409, "invalid_transition")
    queues.send(event("listing.created", listing_id=LISTING_ID, request_id="req-late"))

    poll_and_wait(make_consumer(deps=check_deps))

    assert queues.count() == 0
    assert len(services.calls_to("transition")) == 1
    dropped = [
        r
        for r in caplog.records
        if r.getMessage() == "listing left checking before its check finished; result dropped"
    ]
    assert [(r.listing_id, r.to) for r in dropped] == [(LISTING_ID, "live")]


# ---------- spec 017: a check writes only to its own submission ----------


@pytest.mark.parametrize(
    ("event_type", "status", "payload", "expected"),
    [
        ("listing.created", "checking", {"listing_id": LISTING_ID}, "1"),
        ("listing.photos_changed", "live", {"listing_id": LISTING_ID}, "1"),
        ("document.added", "live", {"listing_id": LISTING_ID, "document_id": DOC_A}, "1"),
        ("document.removed", "live", {"listing_id": LISTING_ID, "document_id": DOC_A}, "1"),
        ("badges.reevaluate", "live", {}, None),
    ],
)
def test_c20_only_evidence_events_opt_into_vision(
    services, check_deps, event_type: str, status: str, payload: dict, expected: str | None
) -> None:
    services.status = status
    services.live_ids = [LISTING_ID]
    run(event_type, check_deps, **payload)
    flags = [
        request.url.params.get("review_colour")
        for name, request in zip(services.calls, services.requests, strict=True)
        if name.split(" ")[0] == "evaluate"
    ]
    assert flags == [expected]


# The listing-service routes that take the check's attempt (017 CA-3).
ATTEMPT_ROUTES = {"store_reading", "check_status", "evaluate", "transition"}
STOPPED = "check belongs to an earlier submission; stopped"


def attempts_sent(services: CheckServices) -> list[str | None]:
    """The `check_attempt` query parameter of every CA-3 call, in order."""
    return [
        request.url.params.get("check_attempt")
        for name, request in zip(services.calls, services.requests, strict=True)
        if name.split(" ")[0] in ATTEMPT_ROUTES
    ]


def stale(current_attempt: int):
    return lambda _request: problem(409, "stale_check", check_attempt=current_attempt)


def test_017_ca5_every_write_of_the_check_carries_its_attempt(services, check_deps):
    """CA-5: the message's attempt goes on every progress, reading, evaluate and transition
    call."""
    services.check_attempt = 4
    run("listing.created", check_deps, listing_id=LISTING_ID, check_attempt=4)

    assert services.went_live()
    sent = attempts_sent(services)
    assert len(sent) == 8  # per document: reading, store, done; then evaluate and transition
    assert set(sent) == {"4"}


@pytest.mark.parametrize("route", ["store_reading", "evaluate", "transition"])
def test_017_ac5_stale_check_stops_acks_and_logs(
    queues, services, check_deps, make_consumer, caplog, route
):
    """AC-5 / CA-5: `stale_check` on the first read's store, on evaluate or on the
    transition ends the flow: the message is deleted, a warning names the listing and both
    attempts, no call follows, and the listing is never moved to check_failed."""
    services.documents = {DOC_A: "uploaded"}
    services.check_attempt = 2
    services.overrides[route] = stale(2)
    queues.send(event("listing.created", listing_id=LISTING_ID, check_attempt=1))

    poll_and_wait(make_consumer(deps=check_deps))

    assert queues.count() == 0
    assert services.calls[-1].split(" ")[0] == route
    assert services.calls_to(route) == [services.calls[-1]]
    assert services.transitions == []
    stopped = [r for r in caplog.records if r.getMessage() == STOPPED]
    assert [(r.levelname, r.listing_id, r.check_attempt, r.current_attempt) for r in stopped] == [
        ("WARNING", LISTING_ID, 1, 2)
    ]


def test_017_ca5_stale_progress_update_stops_before_any_model_call(services, check_deps):
    """CA-5: a check of an earlier submission is refused at its first write, marking the
    document `reading`, so it never asks agent-service to read."""
    services.documents = {DOC_A: "uploaded"}
    services.overrides["check_status"] = stale(2)
    run("listing.created", check_deps, listing_id=LISTING_ID, check_attempt=1)

    assert services.calls == [
        f"get_listing {LISTING_ID}",
        f"list_documents {LISTING_ID}",
        f"check_status {DOC_A} reading",
    ]


def test_017_ac6_message_without_attempt_uses_the_listings_current_one(services, check_deps):
    """AC-6 / CA-6: a `listing.created` sent before spec 017 runs the check with the
    attempt listing-service reports for the listing."""
    services.check_attempt = 3
    created(check_deps)

    assert services.went_live()
    assert set(attempts_sent(services)) == {"3"}


def test_017_ca6_old_listing_service_gets_no_attempt(services, check_deps):
    """CA-6 / compatibility: against a listing-service that reports no attempt, the check
    sends none, as before spec 017."""
    created(check_deps)

    assert services.went_live()
    assert set(attempts_sent(services)) == {None}


def test_017_ca4_live_listing_flow_sends_no_attempt(services, check_deps):
    """CA-4: `document.added` on a live listing reads, stores and evaluates without one."""
    services.status = "live"
    services.check_attempt = 2
    services.documents = {DOC_A: "uploaded"}
    run("document.added", check_deps, listing_id=LISTING_ID, document_id=DOC_A)

    assert services.calls_to("evaluate") == [f"evaluate {LISTING_ID}"]
    assert set(attempts_sent(services)) == {None}


def test_017_ca5_message_with_a_non_numeric_attempt_is_invalid(services, check_deps):
    """CA-5: a malformed attempt is a bad payload, not a check without one."""
    with pytest.raises(InvalidPayload):
        run("listing.created", check_deps, listing_id=LISTING_ID, check_attempt="1")
    assert services.calls == []


# ---------- spec 019: the block's code is the check_failed reason (ME-8) ----------

LISTING_CONTRACT = Path(__file__).resolve().parents[3] / "contracts" / "openapi" / "listing.json"


def test_022_ac10_never_tested_listing_without_documents_goes_live(
    queues, services, check_deps, make_consumer, caplog
):
    """Spec 022 AC-10 / MU-9: a never-tested listing with one photo and no documents. Evaluate
    answers with a yellow History instead of a block; the listing goes live with its card,
    never through check_failed, and the message is deleted."""
    services.documents = {}
    services.overrides["evaluate"] = unverified_mileage
    queues.send(event("listing.created", listing_id=LISTING_ID))
    poll_and_wait(make_consumer(deps=check_deps))

    assert services.transitions == [
        {"to": "live", "reason": {"code": "checks_passed", "message": "", "details": {}}}
    ]
    assert services.cards == {LISTING_ID: f"card of {LISTING_ID}"}
    assert services.calls_to("read_document") == []
    assert queues.count() == 0
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]


def test_019_me8_licence_block_with_a_code_is_failed_as_before(services, check_deps):
    """ME-8: the new listing-service names the licence block; the outcome is unchanged."""
    fields = [{"name": "vin", "registry": VIN, "licence": OTHER_VIN}]
    body = {"blocked": {"code": "licence_mismatch", "fields": fields}}
    services.overrides["evaluate"] = lambda _r: httpx.Response(200, json=body)
    created(check_deps)

    [failed] = services.transitions
    assert failed["reason"]["code"] == "licence_mismatch"
    assert failed["reason"]["details"] == {"fields": fields}


@pytest.mark.parametrize(
    "blocked", [{"code": "mileage_evidence_missing"}, {"code": 7, "fields": []}, ["vin"]]
)
def test_019_me8_malformed_block_is_unexpected(services, check_deps, blocked):
    """ME-8.a: every block carries a `fields` list and a string code, if any; anything else
    is an answer the interface does not list, retried like O-8, never a transition."""
    services.overrides["evaluate"] = lambda _r: httpx.Response(200, json={"blocked": blocked})
    with pytest.raises(Exception, match="block"):
        created(check_deps)
    assert services.transitions == []


def test_019_me8_stored_mileage_block_fails_the_check_with_its_code(services, check_deps):
    """ME-8 stands (spec 022 MU-9): a block with any code ends in check_failed with that code,
    as it did for the listings blocked before spec 022."""
    services.overrides["evaluate"] = lambda _r: blocked_on_mileage()
    created(check_deps)

    [failed] = services.transitions
    assert failed["to"] == "check_failed"
    assert failed["reason"]["code"] == "mileage_evidence_missing"
    assert services.calls_to("store_card") == []


def test_022_mu11_listing_failed_on_mileage_goes_live_when_submitted_again(services, check_deps):
    """Spec 022 MU-11: a listing failed with `mileage_evidence_missing` before spec 022 is
    submitted again with no new document and follows the new rule."""
    services.overrides["evaluate"] = lambda _r: blocked_on_mileage()
    created(check_deps)
    assert services.status == "check_failed"

    services.status = "checking"
    services.overrides["evaluate"] = unverified_mileage
    created(check_deps)

    assert services.went_live()
    assert services.cards == {LISTING_ID: f"card of {LISTING_ID}"}


def accepted_by_the_worker_before_019(body: dict) -> bool:
    """How `ListingClient.evaluate` on `main` before spec 019 told a block from a card: a
    `blocked` object with a `fields` list. Anything else was raised and retried."""
    blocked = body.get("blocked")
    return isinstance(blocked, dict) and isinstance(blocked.get("fields"), list)


def test_019_ac22_mileage_block_is_readable_by_the_previous_worker():
    """AC-22 / ME-8.a: the previous worker takes the mileage block as a licence block with no
    fields, so the listing ends check_failed instead of retrying to the dead-letter queue.
    The contract keeps `fields` required, so a later change cannot drop it unnoticed."""
    assert accepted_by_the_worker_before_019(MILEAGE_BLOCK)
    assert MILEAGE_BLOCK["blocked"]["fields"] == []
    contract = json.loads(LISTING_CONTRACT.read_text(encoding="utf-8"))
    blocked_schema = contract["components"]["schemas"]["BlockedOut"]
    assert "fields" in blocked_schema["required"]
    assert blocked_schema["properties"]["fields"]["type"] == "array"


@pytest.mark.parametrize(
    "event_type", ["listing.badge_actions_changed", "listing.evaluation_changed"]
)
def test_051d_versioned_card_and_stale_delivery(
    services: CheckServices, check_deps: Deps, event_type: str
) -> None:
    """R-5. A pre-cutover seller action and a publication use the same revision fence."""
    services.status, services.evaluation_revision = "live", 8
    cards = []

    def store(request: httpx.Request) -> httpx.Response:
        cards.append(json.loads(request.content))
        return httpx.Response(200, json={"embedded": True})

    services.overrides["store_card"] = store
    services.overrides["evaluate"] = lambda _: httpx.Response(
        200, json={"blocked": None, "card_text": "current card", "evaluation_revision": 8}
    )
    for revision in (7, 8):
        run(event_type, check_deps, listing_id=LISTING_ID, evaluation_revision=revision)
    assert cards == [{"text": "current card", "evaluation_revision": 8}]


@pytest.mark.parametrize(
    "event_type", ["listing.badge_actions_changed", "listing.evaluation_changed"]
)
def test_051d_dismiss_does_not_cancel_pending_public_work(
    services: CheckServices,
    check_deps: Deps,
    event_type: str,
) -> None:
    """C-13, R-5. Answer/card at 8, dismiss at 9, then delivery, duplicate and late replay."""
    services.status, services.evaluation_revision = "live", 9
    answer = event_type == "listing.badge_actions_changed"
    services.publication_revision = 7 if answer else 8
    cards = []

    def evaluate(_: httpx.Request) -> httpx.Response:
        if answer:
            services.publication_revision = services.evaluation_revision = 10
        return httpx.Response(
            200,
            json={
                "blocked": None,
                "card_text": "current",
                "evaluation_revision": services.publication_revision,
            },
        )

    def store(request: httpx.Request) -> httpx.Response:
        cards.append(json.loads(request.content)["evaluation_revision"])
        return httpx.Response(200, json={"embedded": True})

    services.overrides.update(evaluate=evaluate, store_card=store)
    for revision in (8, 8, 6, 12):
        run(event_type, check_deps, listing_id=LISTING_ID, evaluation_revision=revision)
    assert cards == ([10] if answer else [8, 8])
    services.evaluation_revision = services.publication_revision = 11
    run(event_type, check_deps, listing_id=LISTING_ID, evaluation_revision=8)
    assert cards == ([10] if answer else [8, 8])
