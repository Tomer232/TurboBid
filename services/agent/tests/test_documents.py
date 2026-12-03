"""Document chunks: R-2 (AC-2 to AC-6)."""

from __future__ import annotations

import uuid

import pytest
from agent.chunking import DOCUMENT_TYPE_NAMES, TOKEN_LIMIT, count_tokens, split_page
from agent.models import Chunk, ChunkKind
from agent.schemas import DocumentType
from agent_testkit import WITHOUT_WORKING_LANGFUSE, document_body, put_card, put_document
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

SHORT_PAGE = "Brakes and tyres checked. No leaks found under the engine."


def long_hebrew_page(paragraphs: int = 7) -> str:
    """About three times the token limit, in paragraphs of a few lines each."""
    return "\n\n".join(
        "\n".join(
            f"סעיף {p}.{line}: הרכב נבדק במכון הרישוי והבלמים נמצאו תקינים בבדיקה מספר {p}{line}."
            for line in range(1, 4)
        )
        for p in range(1, paragraphs + 1)
    )


def chunks_of(engine: Engine, document_id: uuid.UUID) -> list[Chunk]:
    with Session(engine) as s:
        return list(
            s.scalars(
                select(Chunk).where(Chunk.document_id == document_id).order_by(Chunk.position)
            )
        )


def assert_pieces_rebuild_page(pieces: list[str], page: str) -> None:
    """Each piece is a stretch of the page, in order, and only whitespace lies between."""
    cursor = 0
    for piece in pieces:
        found = page.find(piece, cursor)
        assert found >= 0, piece
        assert page[cursor:found].strip() == "", page[cursor:found]
        cursor = found + len(piece)
    assert page[cursor:].strip() == ""


def test_ac2_pages_cut_within_limit_in_order_never_mixed(client, engine):
    """AC-2 / R-2.a: a short page and one about three times over the limit."""
    long_page = long_hebrew_page()
    assert 2.5 * TOKEN_LIMIT < count_tokens(long_page) < 3.5 * TOKEN_LIMIT
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    result = put_document(client, document_id, document_body(listing_id, [SHORT_PAGE, long_page]))

    chunks = chunks_of(engine, document_id)
    assert result == {"chunks": len(chunks), "embedded": len(chunks)}
    assert [c.position for c in chunks] == list(range(len(chunks)))
    assert [c.page for c in chunks] == sorted(c.page for c in chunks)
    assert all(count_tokens(c.text) <= TOKEN_LIMIT for c in chunks)
    first, rest = chunks[0], chunks[1:]
    assert (first.page, first.text) == (1, SHORT_PAGE)
    assert len(rest) >= 3 and all(c.page == 2 for c in rest)
    assert all(c.listing_id == listing_id and c.kind == ChunkKind.document for c in chunks)
    assert_pieces_rebuild_page([c.text for c in rest], long_page)


@pytest.mark.nodb
def test_ac2_split_falls_back_to_words_then_characters():
    """R-2.a: a page with no line breaks is cut between words; a word longer than the limit
    is cut by characters. Every piece stays within the limit."""
    one_line = " ".join(f"word{i}" for i in range(600))
    pieces = split_page(one_line)
    assert len(pieces) > 1 and all(count_tokens(p) <= TOKEN_LIMIT for p in pieces)
    assert_pieces_rebuild_page(pieces, one_line)
    huge_word = "א" * 1000
    pieces = split_page(f"start {huge_word} end")
    assert all(count_tokens(p) <= TOKEN_LIMIT for p in pieces)
    assert "".join(pieces).replace(" ", "") == f"start{huge_word}end"


@pytest.mark.nodb
def test_ac2_short_page_is_one_piece_and_blank_page_none():
    assert split_page(f"  {SHORT_PAGE}\n") == [SHORT_PAGE]
    assert split_page(" \n\t\n ") == []


def test_ac3_prefix_carries_type_date_and_issuer(client, engine):
    """AC-3 / R-2.b: embedded_text = prefix line + piece; text = the piece alone."""
    document_id = uuid.uuid4()
    put_document(client, document_id, document_body(uuid.uuid4(), [SHORT_PAGE]))
    (chunk,) = chunks_of(engine, document_id)
    prefix, piece = chunk.embedded_text.split("\n", 1)
    assert prefix == (
        f"{DOCUMENT_TYPE_NAMES[DocumentType.inspection_report]} | 2026-03-01 | Test Garage Ltd"
    )
    assert piece == chunk.text == SHORT_PAGE


def test_ac3_prefix_is_type_alone_without_date_and_issuer(client, engine):
    """AC-3: with no issue date and no issuer the prefix carries the type alone."""
    document_id = uuid.uuid4()
    body = document_body(
        uuid.uuid4(), [SHORT_PAGE], document_type="garage_invoice", issue_date=None, issuer=None
    )
    put_document(client, document_id, body)
    (chunk,) = chunks_of(engine, document_id)
    assert (
        chunk.embedded_text == f"{DOCUMENT_TYPE_NAMES[DocumentType.garage_invoice]}\n{SHORT_PAGE}"
    )
    assert chunk.text == SHORT_PAGE


@WITHOUT_WORKING_LANGFUSE
def test_ac4_same_document_twice_embeds_nothing(client, engine, bedrock):
    """AC-4 / R-2.d, NF-6: the second PUT reports embedded 0 and makes no Bedrock call.
    AC-17: also with Langfuse unconfigured and with Langfuse raising."""
    document_id = uuid.uuid4()
    body = document_body(uuid.uuid4(), [SHORT_PAGE, long_hebrew_page()])
    first = put_document(client, document_id, body)
    ids_before = [c.id for c in chunks_of(engine, document_id)]
    calls_before = len(bedrock.calls)

    second = put_document(client, document_id, body)

    assert second == {"chunks": first["chunks"], "embedded": 0}
    assert len(bedrock.calls) == calls_before
    assert [c.id for c in chunks_of(engine, document_id)] == ids_before


@WITHOUT_WORKING_LANGFUSE
def test_ac4_changed_page_embeds_only_its_pieces(client, engine, bedrock):
    """AC-4 / R-2.d: only the changed page's pieces are embedded; none of the old page is
    left; the unchanged page keeps its row. AC-17: also without a working Langfuse."""
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    put_document(client, document_id, document_body(listing_id, [SHORT_PAGE, long_hebrew_page()]))
    page_one_id = chunks_of(engine, document_id)[0].id
    old_page_two = {c.text for c in chunks_of(engine, document_id) if c.page == 2}
    bedrock.calls.clear()

    new_page_two = long_hebrew_page(paragraphs=5).replace("תקינים", "שחוקים")
    result = put_document(
        client, document_id, document_body(listing_id, [SHORT_PAGE, new_page_two])
    )

    chunks = chunks_of(engine, document_id)
    new_pieces = [c for c in chunks if c.page == 2]
    assert result == {"chunks": len(chunks), "embedded": len(new_pieces)}
    assert len(bedrock.calls) == len(new_pieces)
    assert all("שחוקים" in call for call in bedrock.calls)
    assert chunks[0].id == page_one_id
    assert not old_page_two & {c.text for c in chunks}


def test_ac5_vehicle_licence_refused_and_nothing_stored(client, engine, bedrock):
    """AC-5 / R-2.c: the vehicle licence is facts, not chunks."""
    document_id = uuid.uuid4()
    resp = client.put(
        f"/internal/v1/chunks/documents/{document_id}",
        json=document_body(uuid.uuid4(), [SHORT_PAGE], document_type="vehicle_licence"),
    )
    assert resp.status_code == 422
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "document_type_not_chunked"
    assert chunks_of(engine, document_id) == []
    assert bedrock.calls == []


def test_ac5_blank_pages_store_nothing(client, engine, bedrock):
    """AC-5 / R-2.c: empty and whitespace-only pages produce no chunk; the answer is 200."""
    document_id = uuid.uuid4()
    result = put_document(client, document_id, document_body(uuid.uuid4(), ["", "  \n\t ", "\n"]))
    assert result == {"chunks": 0, "embedded": 0}
    assert chunks_of(engine, document_id) == []
    assert bedrock.calls == []


def test_ac6_delete_removes_only_that_document(client, engine):
    """AC-6 / R-2.e: DELETE removes the document's chunks and nothing else; again is 204."""
    listing_id = uuid.uuid4()
    gone, kept = uuid.uuid4(), uuid.uuid4()
    put_document(client, gone, document_body(listing_id, [SHORT_PAGE, long_hebrew_page()]))
    put_document(client, kept, document_body(listing_id, ["Invoice for new brake pads."]))
    put_card(client, listing_id, "Toyota Corolla 2019, 85,000 km")

    assert client.delete(f"/internal/v1/chunks/documents/{gone}").status_code == 204
    assert chunks_of(engine, gone) == []
    assert len(chunks_of(engine, kept)) == 1
    with Session(engine) as s:
        assert s.scalar(select(Chunk).where(Chunk.kind == ChunkKind.listing_card)) is not None
    assert client.delete(f"/internal/v1/chunks/documents/{gone}").status_code == 204


def test_r2_duplicate_page_numbers_refused(client):
    """R-2.a: pages are an ordered list of distinct page numbers."""
    body = document_body(uuid.uuid4(), [SHORT_PAGE])
    body["pages"] = [{"page": 1, "text": "a"}, {"page": 1, "text": "b"}]
    resp = client.put(f"/internal/v1/chunks/documents/{uuid.uuid4()}", json=body)
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
