"""Spec 043: the transcription job (TX-1) and the close step's text removal (RT-2).

listing-service and agent-service are CheckServices fakes; nothing reaches AWS.
"""

from __future__ import annotations

import json
import logging
from dataclasses import replace

import pytest
from checks_testkit import BUCKET, PLATE, VIN, CheckServices
from worker.agent_client import AgentClient, AiUnavailable
from worker.handlers import HANDLERS, Deps
from worker.listing_client import ListingClient
from worker.messages import Message
from worker.service_client import ServiceClient
from worker_testkit import LISTING_ID, problem

DOC_A = "aaaaaaaa-0000-4000-8000-00000000000a"
DOC_B = "bbbbbbbb-0000-4000-8000-00000000000b"
EVENT = "document.transcription_requested"


@pytest.fixture
def services() -> CheckServices:
    return CheckServices(status="live", documents={DOC_A: "read", DOC_B: "unreadable"})


@pytest.fixture
def transcript_deps(deps: Deps, services: CheckServices) -> Deps:
    def client(base_url: str) -> ServiceClient:
        return ServiceClient(base_url, transport=services.client_transport(), sleep=lambda _s: None)

    return replace(
        deps,
        listing=ListingClient(client("http://listing.test")),
        agent=AgentClient(client("http://agent.test")),
    )


def run(deps: Deps, document_id: str, extensions: list[int] | None = None) -> None:
    message = Message(
        event_type=EVENT,
        payload={"listing_id": LISTING_ID, "document_id": document_id, "request_id": "req-tx"},
        request_id="req-tx",
        message_id="m-tx",
        receive_count=1,
        _extend=(extensions if extensions is not None else []).append,
    )
    HANDLERS[EVENT](message, deps)


def test_ac1_a_read_document_is_transcribed_with_what_listing_service_knows(
    transcript_deps, services, caplog
):
    """AC-1 / TX-1: one transcription call, carrying the file's place, the document's type,
    date and issuer, the plate and the VIN. The log holds counts, never text."""
    with caplog.at_level(logging.INFO):
        run(transcript_deps, DOC_A)

    (request,) = [r for r in services.requests if r.url.path.endswith("/transcribe")]
    assert json.loads(request.content) == {
        "document_id": DOC_A,
        "listing_id": LISTING_ID,
        "s3_bucket": BUCKET,
        "s3_key": f"listings/{LISTING_ID}/documents/{DOC_A}.pdf",
        "content_type": "application/pdf",
        "document_type": "insurance_policy",
        "issue_date": "2026-08-01",
        "issuer": "Harel Insurance",
        "plate": PLATE,
        "vin": VIN,
    }
    (logged,) = [r for r in caplog.records if r.getMessage() == "document transcribed"]
    assert (logged.pages, logged.chunks, logged.input_tokens) == (2, 3, 14000)


def test_tx1_a_document_that_is_not_read_is_not_transcribed(transcript_deps, services):
    """AC-1 / TX-1: an unreadable document; a removed one."""
    run(transcript_deps, DOC_B)
    run(transcript_deps, "cccccccc-0000-4000-8000-00000000000c")
    assert services.calls_to("transcribe_document") == []


def test_rt2_a_closed_listing_is_not_transcribed(transcript_deps, services):
    services.status = "closed"
    run(transcript_deps, DOC_A)
    assert services.calls_to("transcribe_document") == []


def test_tx1_bedrock_down_redelivers_the_job_and_changes_nothing(transcript_deps, services):
    """TX-1: a failed transcription raises for redelivery; no reading, status or badge is
    written."""
    services.overrides["transcribe_document"] = lambda _request: problem(503, "ai_unavailable")
    with pytest.raises(AiUnavailable):
        run(transcript_deps, DOC_A)
    assert set(services.writes()) == {f"transcribe_document {DOC_A}"}


def test_rt2_the_close_step_deletes_the_listings_text(deps, fake_agent):
    """AC-17 / RT-2: after the close, agent-service deletes the listing's text."""
    message = Message(
        event_type="auction.close",
        payload={"listing_id": LISTING_ID, "request_id": "req-close"},
        request_id="req-close",
        message_id="m-close",
        receive_count=1,
        _extend=[].append,
    )
    HANDLERS["auction.close"](message, deps)
    (request,) = [r for r in fake_agent.requests if r.method == "DELETE"]
    assert request.url.path == f"/internal/v1/listings/{LISTING_ID}/document-text"
