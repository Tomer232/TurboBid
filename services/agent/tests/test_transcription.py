"""Full document text (spec 043 TX-1 to TX-6, TC-1 to TC-4, GD-6, TR-1, RT-1, RT-2).

Bedrock, S3 and Langfuse are fakes. Every name, number, plate and VIN is made up.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import re
import time
import uuid
from collections.abc import Callable
from itertools import pairwise
from typing import Any

import pytest
from agent.models import Chunk, ChunkKind, DocumentText
from agent.tracing import Tracer
from agent.transcript_chunks import MAX_CHUNK_CHARACTERS, page_chunks
from agent_testkit import (
    BUCKET,
    JPEG_BYTES,
    FakeBedrockRuntime,
    FakeLangfuse,
    extracted,
    field,
    put_card,
    search,
    seed_document_chunks,
    text_pdf,
)
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.orm import Session

PLATE = "1234567"
VIN = "WAUZZZF30N1234567"
PAGE_MARK = re.compile(r"Page (\d+) of the policy")
TRANSCRIBE_PATH = "/internal/v1/documents/transcribe"
PageEdit = Callable[[int, str], str | None]


def page_text(number: int, body: str = "") -> str:
    return (
        f"Page {number} of the policy\n"
        "Comprehensive cover for private vehicles issued by Harel Insurance\n"
        f"{body}"
    )


class PageEcho(FakeBedrockRuntime):
    """Answers each transcription call from the text layer of the batch it was sent, so
    batches running at once get the right reply whatever their order. `edit` changes what
    is returned for a page (None leaves the page out); `terms` are the private terms."""

    def __init__(self, edit: PageEdit | None = None, terms: list[str] | None = None) -> None:
        super().__init__()
        self.edit = edit or (lambda _page, text: text)
        self.terms = terms or []

    def _answer_message(self, model_id: str, request: dict[str, Any]) -> dict[str, Any]:
        if self.replies:  # a scripted reply, such as the reader's
            return super()._answer_message(model_id, request)
        self.message_calls.append({**request, "modelId": model_id})
        pdf = base64.b64decode(request["messages"][0]["content"][0]["source"]["data"])
        pages = []
        for index, page in enumerate(PdfReader(io.BytesIO(pdf)).pages, start=1):
            text = page.extract_text()
            absolute = int(PAGE_MARK.search(text).group(1))
            edited = self.edit(absolute, text)
            if edited is not None:
                pages.append({"page": index, "text": edited})
        reply = {"pages": pages, "private_terms": self.terms}
        return {
            "content": [{"type": "text", "text": json.dumps(reply)}],
            "stop_reason": "end_turn",
            "usage": {"input_tokens": 7000, "output_tokens": 1500},
        }


@pytest.fixture
def echo(install_bedrock) -> Callable[..., PageEcho]:
    def _install(edit: PageEdit | None = None, terms: list[str] | None = None, tracer=None):
        runtime = PageEcho(edit, terms)
        install_bedrock(runtime, tracer)
        return runtime

    return _install


def put_pdf(s3, pages: list[str]) -> str:
    key = f"listings/{uuid.uuid4()}/documents/{uuid.uuid4()}"
    s3.put_object(Bucket=BUCKET, Key=key, Body=text_pdf(pages), ContentType="application/pdf")
    return key


def transcribe(
    client,
    key: str,
    document_id: uuid.UUID,
    listing_id: uuid.UUID,
    *,
    content_type: str = "application/pdf",
    document_type: str = "insurance_policy",
    vin: str | None = None,
) -> dict[str, Any]:
    resp = client.post(
        TRANSCRIBE_PATH,
        json={
            "document_id": str(document_id),
            "listing_id": str(listing_id),
            "s3_bucket": BUCKET,
            "s3_key": key,
            "content_type": content_type,
            "document_type": document_type,
            "issue_date": "2026-08-01",
            "issuer": "Harel Insurance",
            "plate": PLATE,
            "vin": vin,
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def stored_text(engine, document_id: uuid.UUID) -> DocumentText | None:
    with Session(engine) as db:
        return db.get(DocumentText, document_id)


def transcript_chunks(engine, document_id: uuid.UUID) -> list[Chunk]:
    with Session(engine) as db:
        return list(
            db.scalars(
                select(Chunk)
                .where(Chunk.document_id == document_id, Chunk.kind == ChunkKind.transcript)
                .order_by(Chunk.position)
            )
        )


def batch_page_counts(runtime: FakeBedrockRuntime) -> list[int]:
    counts = []
    for call in runtime.message_calls:
        pdf = base64.b64decode(call["messages"][0]["content"][0]["source"]["data"])
        counts.append(len(PdfReader(io.BytesIO(pdf)).pages))
    return sorted(counts, reverse=True)


# ---------- transcription ----------


def test_ac1_six_pages_go_in_two_batches_of_their_own_pages_only(client, s3, engine, echo):
    """AC-1 / TX-2: pages 1-4 and 5-6, each a PDF of only its pages, with no extracted
    text beside the file."""
    runtime = echo()
    pages = [page_text(n, f"Clause {n}: towing is included") for n in range(1, 7)]
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()

    result = transcribe(client, put_pdf(s3, pages), document_id, listing_id)

    assert batch_page_counts(runtime) == [4, 2]
    for call in runtime.message_calls:
        task = call["messages"][0]["content"][1]["text"]
        assert "towing" not in task and "Clause" not in task
        assert call["output_config"]["format"]["schema"]["required"] == ["pages", "private_terms"]
    assert result["pages"] == 6 and result["missing_pages"] == []
    assert [page["page"] for page in stored_text(engine, document_id).pages] == [1, 2, 3, 4, 5, 6]


@pytest.mark.parametrize("document_type", ["vehicle_licence", "odometer_photo"])
def test_ac1_licence_and_odometer_photo_are_transcribed(client, s3, engine, echo, document_type):
    """AC-1 / TX-1: every read document type, the licence and the odometer photo included."""
    echo()
    document_id = uuid.uuid4()
    transcribe(
        client,
        put_pdf(s3, [page_text(1, "Odometer 10043 km")]),
        document_id,
        uuid.uuid4(),
        document_type=document_type,
    )
    (chunk,) = transcript_chunks(engine, document_id)
    assert "Odometer 10043 km" in chunk.text
    assert chunk.embedded_text.startswith(("Vehicle licence", "Odometer photo"))


def test_tx2_an_image_is_one_page(client, s3, engine, install_bedrock):
    runtime = FakeBedrockRuntime()
    install_bedrock(runtime)
    runtime.replies = [{"pages": [{"page": 1, "text": "Odometer 10043 km"}], "private_terms": []}]
    key = f"listings/{uuid.uuid4()}/documents/{uuid.uuid4()}"
    s3.put_object(Bucket=BUCKET, Key=key, Body=JPEG_BYTES, ContentType="image/jpeg")
    document_id = uuid.uuid4()

    result = transcribe(
        client,
        key,
        document_id,
        uuid.uuid4(),
        content_type="image/jpeg",
        document_type="odometer_photo",
    )

    assert result["pages"] == 1
    assert runtime.message_calls[0]["messages"][0]["content"][0]["type"] == "image"


def test_ac2_missing_page_is_retried_once_then_listed(client, s3, engine, echo):
    """AC-2 / TX-3: page 3 never comes back."""
    runtime = echo(edit=lambda page, text: None if page == 3 else text)
    document_id = uuid.uuid4()

    result = transcribe(
        client, put_pdf(s3, [page_text(n) for n in range(1, 5)]), document_id, uuid.uuid4()
    )

    assert len(runtime.message_calls) == 2
    assert result["missing_pages"] == [3]
    assert [page["page"] for page in stored_text(engine, document_id).pages] == [1, 2, 4]


def test_ac2_short_page_is_retried_once_and_flagged_incomplete(client, s3, engine, echo):
    """AC-2 / TX-3: a transcript with 30% of the text layer's characters."""
    body = "Insured drivers: any driver aged 24 or over with two years of licence\n" * 5

    def short_page_two(page: int, text: str) -> str:
        return text[: int(len(text) * 0.3)] if page == 2 else text

    runtime = echo(edit=short_page_two)
    document_id = uuid.uuid4()

    result = transcribe(
        client, put_pdf(s3, [page_text(1, body), page_text(2, body)]), document_id, uuid.uuid4()
    )

    assert len(runtime.message_calls) == 2
    assert result["incomplete_pages"] == [2]
    pages = {page["page"]: page for page in stored_text(engine, document_id).pages}
    assert pages[2]["flags"] == ["incomplete"] and pages[1]["flags"] == []


def test_tx3_reply_off_the_schema_is_retried_and_its_pages_missing(
    client, s3, engine, install_bedrock
):
    runtime = FakeBedrockRuntime()
    install_bedrock(runtime)
    runtime.replies = [{"pages": "none"}, {"pages": [{"page": 1}], "private_terms": []}]

    result = transcribe(client, put_pdf(s3, [page_text(1)]), uuid.uuid4(), uuid.uuid4())

    assert len(runtime.message_calls) == 2
    assert result["missing_pages"] == [1] and result["chunks"] == 0


def test_ac3_long_page_is_cut_at_a_line_break_and_flagged(client, s3, engine, echo):
    """AC-3 / TX-4: a 16,000-character page."""
    line = "Excess for windscreen damage applies to every insured driver listed"
    long_text = "\n".join([line] * 240)

    echo(edit=lambda page, text: f"{text}\n{long_text}")
    document_id = uuid.uuid4()

    result = transcribe(client, put_pdf(s3, [page_text(1)]), document_id, uuid.uuid4())

    (page,) = stored_text(engine, document_id).pages
    assert result["truncated_pages"] == [1] and page["flags"] == ["truncated"]
    assert len(page["text"]) <= 15_000 and page["text"].endswith(line)


def test_ac3_pages_after_the_twentieth_are_not_sent(client, s3, engine, echo):
    """AC-3 / TX-4, D-1: a 21-page PDF."""
    runtime = echo()
    document_id = uuid.uuid4()

    result = transcribe(
        client, put_pdf(s3, [page_text(n) for n in range(1, 22)]), document_id, uuid.uuid4()
    )

    assert sum(batch_page_counts(runtime)) == 20 and len(runtime.message_calls) == 5
    assert result["pages"] == 20


def test_nf_size_twenty_pages_stay_within_the_chunk_limit(client, s3, engine, echo):
    """NFR size: a 20-page reply of long pages gives at most 250 chunks of at most 1,200
    characters, and the document at most 200,000 characters."""
    filler = "\n".join(f"Row {n} | windscreen | covered | no excess" for n in range(400))
    echo(edit=lambda page, text: f"{text}\n{filler}")
    document_id = uuid.uuid4()

    result = transcribe(
        client, put_pdf(s3, [page_text(n) for n in range(1, 21)]), document_id, uuid.uuid4()
    )

    chunks = transcript_chunks(engine, document_id)
    assert result["chunks"] == len(chunks) <= 250
    assert all(len(chunk.text) <= MAX_CHUNK_CHARACTERS for chunk in chunks)
    assert sum(len(page["text"]) for page in stored_text(engine, document_id).pages) <= 200_000


def test_tc1_chunks_repeat_the_last_line_of_the_one_before():
    lines = [f"line {n:04d} " + "x" * 90 for n in range(30)]
    chunks = page_chunks("\n".join(lines))
    assert len(chunks) > 1
    for before, after in pairwise(chunks):
        assert after.split("\n")[0] == before.split("\n")[-1]
    assert page_chunks("y" * 2500) == ["y" * 1200, "y" * 1200, "y" * 100]


# ---------- storage, the guard on chunks, retrieval ----------


def read_with_terms(client, s3, document_id, listing_id, terms: list[str]) -> None:
    """The reader stores its personal details for the document (TX-5)."""
    key = put_pdf(s3, [page_text(1, "Plate 1234567\nPrinted by the issuing office records")])
    client.app.state.bedrock._runtime.replies = [
        extracted(
            "insurance_policy",
            [field("plate", PLATE, "Plate 1234567")],
            personal_details=terms,
        )
    ]
    resp = client.post(
        "/internal/v1/documents/read",
        json={
            "document_id": str(document_id),
            "listing_id": str(listing_id),
            "plate": PLATE,
            "s3_bucket": BUCKET,
            "s3_key": key,
            "content_type": "application/pdf",
        },
    )
    assert resp.status_code == 200, resp.text


def test_ac4_terms_are_the_union_and_transcribing_again_replaces_both(client, s3, engine, echo):
    """AC-4 / TX-5."""
    runtime = echo(terms=["Avi Cohen"])
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    read_with_terms(client, s3, document_id, listing_id, ["Dana Levi"])
    key = put_pdf(s3, [page_text(1, "First version of the schedule")])

    transcribe(client, key, document_id, listing_id)
    first = stored_text(engine, document_id)
    first_chunks = {chunk.id for chunk in transcript_chunks(engine, document_id)}
    assert first.private_terms == ["Avi Cohen", "Dana Levi"]
    assert "First version" in first.pages[0]["text"]

    runtime.terms = ["Ruth Mizrahi"]
    transcribe(
        client,
        put_pdf(s3, [page_text(1, "Second version of the schedule")]),
        document_id,
        listing_id,
    )

    second = stored_text(engine, document_id)
    assert second.private_terms == ["Dana Levi", "Ruth Mizrahi"]
    assert "Second version" in second.pages[0]["text"]
    second_chunks = transcript_chunks(engine, document_id)
    assert first_chunks.isdisjoint({chunk.id for chunk in second_chunks})
    assert all("First version" not in chunk.text for chunk in second_chunks)


def test_ac5_private_term_is_never_indexed(client, s3, engine, echo):
    """AC-5 / TC-2: chunk text, embedded text and the tsvector hold no listed name, and a
    full-text query for it ranks no chunk."""
    runtime = echo(terms=["ישראל ישראלי"])
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    # The PDF fake's font is Latin; the Hebrew page comes from the model.
    echo_page = "שם המבוטח: ישראל ישראלי\nכיסוי מקיף לרכב פרטי"
    runtime.edit = lambda page, text: f"Page {page} of the policy\n{echo_page}"

    transcribe(client, put_pdf(s3, [page_text(1)]), document_id, listing_id)

    (chunk,) = transcript_chunks(engine, document_id)
    assert "ישראלי" not in chunk.text and "ישראלי" not in chunk.embedded_text
    assert "ישראלי" not in str(chunk.search_vector)
    assert not any("ישראלי" in text for text in runtime.calls)
    assert search(client, query="ישראלי", listing_id=str(listing_id), mode="fulltext") == []


def test_ac7_transcript_chunks_only_for_accepted_documents(client, s3, engine, echo):
    """AC-7 / TC-3."""
    echo()
    listing_id, document_a, document_b = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    for document_id in (document_a, document_b):
        transcribe(client, put_pdf(s3, [page_text(1, "Towing included")]), document_id, listing_id)

    found = search(
        client, query="towing", listing_id=listing_id, document_revisions={str(document_a): None}
    )
    assert {hit["document_id"] for hit in found} == {str(document_a)}
    every = search(client, query="towing", listing_id=listing_id)
    assert {hit["document_id"] for hit in every} == {str(document_a), str(document_b)}


def test_ac19_retrieval_route_never_returns_a_raw_private_term(client, s3, engine, echo):
    """AC-19 / GD-6: a term stored after the chunks were built is masked at read time too."""
    echo()
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    transcribe(
        client,
        put_pdf(s3, [page_text(1, "Signed by Yael Bar for the insurer")]),
        document_id,
        listing_id,
    )
    with Session(engine) as db, db.begin():
        db.get(DocumentText, document_id).private_terms = ["Yael Bar"]

    found = search(client, query="signed insurer", listing_id=listing_id)

    assert found and all("Yael" not in hit["text"] + hit["embedded_text"] for hit in found)
    assert any("[removed]" in hit["text"] for hit in found)


def test_ac9_vin_is_masked_in_chunks(client, s3, engine, echo):
    """AC-9: a planted VIN, written plainly or with separators."""
    echo()
    document_id = uuid.uuid4()
    body = "VIN WAUZZZF30N1234567\nChassis WAUZZZ-F30N-1234567"
    transcribe(client, put_pdf(s3, [page_text(1, body)]), document_id, uuid.uuid4(), vin=VIN)
    (chunk,) = transcript_chunks(engine, document_id)
    assert "WAUZZZ" not in chunk.text and "F30N" not in chunk.text


def test_nf_latency_listing_search_with_300_transcript_chunks(client, engine):
    """NFR latency: listing search stays within 500 ms (p95) with 300 transcript chunks on
    one listing, the embedder mocked."""
    listing_id = uuid.uuid4()
    for start in range(0, 300, 50):
        document_id = uuid.uuid4()
        seed_document_chunks(
            client,
            document_id,
            listing_id,
            [f"Clause {n} windscreen cover" for n in range(start, start + 50)],
        )
        with Session(engine) as db, db.begin():
            for chunk in db.scalars(select(Chunk).where(Chunk.document_id == document_id)):
                chunk.kind = ChunkKind.transcript
                chunk.document_revision = None
    timings = []
    for _ in range(20):
        started = time.perf_counter()
        search(client, query="windscreen cover clause", listing_id=listing_id)
        timings.append(time.perf_counter() - started)
    assert sorted(timings)[18] < 0.5


# ---------- tracing and logs ----------


def test_ac13_transcription_trace_holds_no_page_text(client, s3, engine, echo, caplog):
    """AC-13 / TR-1: counts and flags only."""
    langfuse = FakeLangfuse()
    echo(terms=["Dana Levi"], tracer=Tracer(langfuse))
    document_id = uuid.uuid4()

    with caplog.at_level(logging.INFO):
        transcribe(
            client,
            put_pdf(s3, [page_text(1, "Insured Dana Levi pays monthly")]),
            document_id,
            uuid.uuid4(),
        )

    (trace,) = [o for o in langfuse.observations if o.started["name"] == "document_transcribe"]
    output = next(update["output"] for update in trace.updates if "output" in update)
    assert set(output) == {"page_count", "characters", "flags", "missing_pages"}
    (generation,) = [child for child in trace.children if child.started["as_type"] == "generation"]
    assert generation.started["input"]["pages"] == [1]
    assert {"usage_details": {"input": 7000, "output": 1500}} in generation.updates
    observed = json.dumps(langfuse.observations, default=vars) + caplog.text
    for private in ("Dana Levi", "pays monthly", "base64"):
        assert private not in observed
    (logged,) = [r for r in caplog.records if r.getMessage() == "document transcribed"]
    assert (logged.input_tokens, logged.output_tokens) == (7000, 1500)


# ---------- retention ----------


def test_ac17_deleting_a_document_removes_its_text_and_chunks(client, s3, engine, echo):
    """AC-17 / RT-1."""
    echo()
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, document_id, listing_id, ["Odometer: 10043 km"])
    transcribe(client, put_pdf(s3, [page_text(1)]), document_id, listing_id)

    assert client.delete(f"/internal/v1/chunks/documents/{document_id}").status_code == 204

    assert stored_text(engine, document_id) is None
    with Session(engine) as db:
        assert not db.scalars(select(Chunk).where(Chunk.document_id == document_id)).all()


def test_ac17_a_removed_document_is_not_transcribed_afterwards(client, s3, engine, echo):
    echo()
    document_id = uuid.uuid4()
    assert client.delete(f"/internal/v1/chunks/documents/{document_id}").status_code == 204

    result = transcribe(client, put_pdf(s3, [page_text(1)]), document_id, uuid.uuid4())

    assert result["chunks"] == 0 and stored_text(engine, document_id) is None


def test_ac17_closing_a_listing_keeps_facts_and_fact_chunks(client, s3, engine, echo):
    """AC-17 / RT-2: the listing's text and transcript chunks go; fact chunks stay."""
    echo()
    listing_id, other_listing = uuid.uuid4(), uuid.uuid4()
    document_id, other_document = uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, document_id, listing_id, ["Odometer: 10043 km"])
    transcribe(client, put_pdf(s3, [page_text(1)]), document_id, listing_id)
    transcribe(client, put_pdf(s3, [page_text(1)]), other_document, other_listing)

    for _ in range(2):  # twice is harmless
        resp = client.delete(f"/internal/v1/listings/{listing_id}/document-text")
        assert resp.status_code == 204

    assert stored_text(engine, document_id) is None
    with Session(engine) as db:
        kinds = db.scalars(select(Chunk.kind).where(Chunk.document_id == document_id)).all()
    assert kinds == [ChunkKind.document]
    assert stored_text(engine, other_document) is not None
    assert transcript_chunks(engine, other_document)


def test_deleting_a_listing_removes_all_its_chunks_and_text(client, s3, engine, echo):
    """A seller deleted the listing: its document, transcript and card chunks and its text
    go; another listing's stay."""
    echo()
    listing_id, other_listing = uuid.uuid4(), uuid.uuid4()
    document_id, other_document = uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, document_id, listing_id, ["Odometer: 10043 km"])
    transcribe(client, put_pdf(s3, [page_text(1)]), document_id, listing_id)
    put_card(client, listing_id, "Toyota Corolla 2019")
    transcribe(client, put_pdf(s3, [page_text(1)]), other_document, other_listing)

    for _ in range(2):  # twice is harmless
        assert client.delete(f"/internal/v1/listings/{listing_id}").status_code == 204

    assert stored_text(engine, document_id) is None
    with Session(engine) as db:
        assert not db.scalars(select(Chunk).where(Chunk.listing_id == listing_id)).all()
    assert stored_text(engine, other_document) is not None
    assert transcript_chunks(engine, other_document)


def test_a_deleted_listings_document_is_not_transcribed_afterwards(client, s3, engine, echo):
    echo()
    listing_id, document_id = uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, document_id, listing_id, ["Odometer: 10043 km"])
    assert client.delete(f"/internal/v1/listings/{listing_id}").status_code == 204

    result = transcribe(client, put_pdf(s3, [page_text(1)]), document_id, listing_id)

    assert result["chunks"] == 0 and stored_text(engine, document_id) is None
