"""Retrieval: R-4, Q-7 (AC-8 to AC-12, AC-19)."""

from __future__ import annotations

import uuid

import pytest
from agent.models import Chunk, ChunkKind
from agent_testkit import (
    MODEL_ID,
    QUERY_VECTOR,
    STATS_REVISION,
    WITHOUT_WORKING_LANGFUSE,
    put_card,
    search,
    search_cards,
    seed_document_chunks,
    stats_row,
    vector_with_similarity,
)
from sqlalchemy import select
from sqlalchemy.orm import Session

MODEL = {"make_code": "413", "model_code": "1092", "year": 2019}
OTHER_MODEL = {"make_code": "413", "model_code": "1093", "year": 2019}
MODES = ["fused", "vector", "fulltext"]


def chunk_ids(engine, **filters) -> set[uuid.UUID]:
    with Session(engine) as s:
        return set(s.scalars(select(Chunk.id).filter_by(**filters)))


def put_model_stats(client, listing_service, key: dict) -> None:
    listing_service.add(stats_row(**key))
    resp = client.put("/internal/v1/chunks/model-stats", json=key)
    assert resp.status_code == 200 and resp.json()["stored"], resp.text


@WITHOUT_WORKING_LANGFUSE
def test_ac8_listing_search_returns_own_documents_and_model_stats_only(
    client, engine, bedrock, listing_service
):
    """AC-8 / Q-7.a: the listing's document chunks, plus its model's statistics chunk when a
    model key is given; never a listing card, never another model's statistics.
    AC-17: also with Langfuse unconfigured and with Langfuse raising."""
    listing_a, listing_b = uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_a, ["Brakes replaced.", "Oil."])
    seed_document_chunks(client, uuid.uuid4(), listing_b, ["Brakes worn out."])
    put_card(client, listing_a, "Toyota Corolla 2019 brakes replaced")
    put_model_stats(client, listing_service, MODEL)
    put_model_stats(client, listing_service, OTHER_MODEL)
    own_documents = chunk_ids(engine, listing_id=listing_a, kind=ChunkKind.document)
    (own_stats,) = chunk_ids(engine, kind=ChunkKind.model_stats, model_code="1092")

    for mode in MODES:
        without_model = search(
            client, query="brakes model statistics", listing_id=listing_a, top_k=20, mode=mode
        )
        with_model = search(
            client,
            query="brakes model statistics",
            listing_id=listing_a,
            model=MODEL,
            model_stats_revision=STATS_REVISION,
            top_k=20,
            mode=mode,
        )
        assert {uuid.UUID(r["chunk_id"]) for r in without_model} <= own_documents
        assert {r["kind"] for r in without_model} <= {"document"}
        assert {uuid.UUID(r["chunk_id"]) for r in with_model} <= own_documents | {own_stats}
        if mode != "fulltext":  # every candidate is in the vector ranking
            assert {uuid.UUID(r["chunk_id"]) for r in with_model} == own_documents | {own_stats}
    stats_hit = next(r for r in with_model if r["kind"] == "model_stats")
    assert (stats_hit["document_id"], stats_hit["page"]) == (None, None)


@pytest.mark.parametrize(
    "model_stats_revision",
    [None, "7e57a000-0000-4000-8000-000000000002"],
    ids=["no fresh comparison", "another publication"],
)
def test_060_model_stats_used_only_for_the_publication_listing_service_serves(
    client, listing_service, model_stats_revision
):
    """Spec 060 RI-5: the statistics chunk is a candidate only when the question carries the
    publication revision listing-service serves and the chunk was rendered from it: none
    (withheld, expired or legacy) or a chunk not yet refreshed to a newer publication, even
    one of the same day, leaves it out."""
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Brakes replaced."])
    put_model_stats(client, listing_service, MODEL)

    body = {"query": "model statistics", "listing_id": listing_id, "model": MODEL, "top_k": 20}
    if model_stats_revision is not None:
        body["model_stats_revision"] = model_stats_revision
    assert {r["kind"] for r in search(client, **body)} == {"document"}
    assert "model_stats" in {
        r["kind"] for r in search(client, **body | {"model_stats_revision": STATS_REVISION})
    }


def test_060_legacy_chunk_without_a_revision_is_never_used(client, engine, listing_service):
    """Spec 060 RI-4: a statistics chunk stored before publications existed has no revision, so
    no question matches it."""
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Brakes replaced."])
    put_model_stats(client, listing_service, MODEL)
    with Session(engine) as s, s.begin():
        s.query(Chunk).filter_by(kind=ChunkKind.model_stats).update({"stats_revision": None})

    results = search(
        client,
        query="model statistics",
        listing_id=listing_id,
        model=MODEL,
        model_stats_revision=STATS_REVISION,
        top_k=20,
    )
    assert {r["kind"] for r in results} == {"document"}


def test_ac8_result_fields(client, engine):
    """R-4.d: chunk id, kind, document id and page, the piece, the embedded text, the score
    and both ranks."""
    listing_id, document_id = uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, document_id, listing_id, ["Timing belt replaced."])
    (hit,) = search(client, query="timing belt", listing_id=listing_id)
    (chunk_id,) = chunk_ids(engine, document_id=document_id)
    assert hit["chunk_id"] == str(chunk_id)
    assert (hit["kind"], hit["document_id"], hit["page"]) == ("document", str(document_id), 1)
    assert hit["text"] == "Timing belt replaced."
    assert hit["embedded_text"].endswith("\nTiming belt replaced.")
    assert (hit["vector_rank"], hit["text_rank"]) == (1, 1)
    assert hit["score"] == pytest.approx(2 / 61)


@pytest.mark.parametrize("mode", MODES)
def test_ac9_another_listings_text_as_query_never_returns_it(client, engine, bedrock, mode):
    """AC-9 / Q-7: listings A and B hold documents of the same model. Searching A with B's
    chunk text word for word returns no chunk of B, although the fake embedder gives B's
    chunk the query's own vector and B's words match the query exactly."""
    listing_a, listing_b = uuid.uuid4(), uuid.uuid4()
    b_text = "Accident repair: front bumper and left headlight replaced on this Corolla."
    bedrock.pin(b_text, QUERY_VECTOR)
    document_b = uuid.uuid4()
    seed_document_chunks(client, document_b, listing_b, [b_text])
    seed_document_chunks(
        client,
        uuid.uuid4(),
        listing_a,
        ["Corolla annual test passed.", "Front tyres replaced."],
    )
    b_chunks = chunk_ids(engine, document_id=document_b)

    results = search(client, query=b_text, listing_id=listing_a, model=MODEL, top_k=20, mode=mode)

    assert results, "A's own chunks are still found"
    assert not {uuid.UUID(r["chunk_id"]) for r in results} & b_chunks
    assert all(b_text not in r["text"] for r in results)
    # Without the listing filter, B's chunk would be first:
    (first,) = search(client, query=b_text, listing_id=listing_b, top_k=1, mode=mode)
    assert uuid.UUID(first["chunk_id"]) in b_chunks


def test_ac10_fusion_ranks_the_chunk_good_in_both_above_either_winner(client, bedrock):
    """AC-10 / R-4.c: X is first by vector only, Y first by full-text only, Z second in both:
    fused puts Z above X and Y and returns all three."""
    listing_id = uuid.uuid4()
    pages = {
        "X": "[X] Engine mount bolts tightened.",
        "Z": "[Z] Timing marks checked during service.",
        "F1": "[F1] Air filter changed.",
        "F2": "[F2] Wiper blades changed.",
        "Y": "[Y] Timing belt and timing belt tensioner replaced, belt kit original.",
    }
    for axis, (name, similarity) in enumerate(
        [("X", 0.9), ("Z", 0.8), ("F1", 0.7), ("F2", 0.6), ("Y", 0.1)], start=2
    ):
        bedrock.pin(f"[{name}]", vector_with_similarity(similarity, axis))
    bedrock.pin("timing belt", QUERY_VECTOR)
    seed_document_chunks(client, uuid.uuid4(), listing_id, list(pages.values()))

    def ranked(mode: str) -> list[tuple[str, int | None, int | None]]:
        hits = search(client, query="timing belt", listing_id=listing_id, mode=mode)
        return [
            (r["text"][1 : r["text"].index("]")], r["vector_rank"], r["text_rank"]) for r in hits
        ]

    fused = ranked("fused")
    names = [name for name, _, _ in fused]
    assert {"X", "Y", "Z"} <= set(names)
    assert names.index("Z") < names.index("X") and names.index("Z") < names.index("Y")
    assert dict((n, (v, t)) for n, v, t in fused)["Z"] == (2, 2)
    assert dict((n, (v, t)) for n, v, t in fused)["X"] == (1, None)
    assert dict((n, (v, t)) for n, v, t in fused)["Y"] == (5, 1)

    assert ranked("vector") == [
        ("X", 1, None),
        ("Z", 2, None),
        ("F1", 3, None),
        ("F2", 4, None),
        ("Y", 5, None),
    ]
    assert ranked("fulltext") == [("Y", None, 1), ("Z", None, 2)]


def test_ac11_hebrew_exact_word_found_by_fulltext_alone(client, bedrock):
    """AC-11 / R-4: the `simple` configuration finds a Hebrew chunk on an exact word, though
    the fake embedder gives it the worst vector rank. No stemming: a prefixed form of the
    word does not match."""
    listing_id = uuid.uuid4()
    pages = [
        "[H] הוחלף מצמד חדש במוסך מורשה",
        "[A] נבדקו הבלמים והצמיגים",
        "[B] הוחלף שמן מנוע ומסנן",
        "[C] תוקנה מערכת המיזוג",
    ]
    for axis, (marker, similarity) in enumerate(
        [("[H]", -0.9), ("[A]", 0.6), ("[B]", 0.5), ("[C]", 0.4)], start=2
    ):
        bedrock.pin(marker, vector_with_similarity(similarity, axis))
    bedrock.pin("מצמד", QUERY_VECTOR)
    seed_document_chunks(client, uuid.uuid4(), listing_id, pages)

    (only,) = search(client, query="מצמד", listing_id=listing_id, mode="fulltext")
    assert only["text"].startswith("[H]") and only["text_rank"] == 1

    fused = search(client, query="מצמד", listing_id=listing_id, mode="fused")
    hebrew_hit = next(r for r in fused if r["text"].startswith("[H]"))
    assert (hebrew_hit["vector_rank"], hebrew_hit["text_rank"]) == (4, 1)

    assert search(client, query="המצמד", listing_id=listing_id, mode="fulltext") == []


def test_ac12_card_search_only_named_listings(client, bedrock):
    """AC-12 / R-4.b: only the named listings, at most top_k, never a listing outside the
    list even when its card is the closest."""
    a, b, c, outside = (uuid.uuid4() for _ in range(4))
    cards = {
        a: ("[a] Mazda 3 2018 hatchback", 0.5),
        b: ("[b] Kia Picanto 2020 city car", 0.4),
        c: ("[c] Hyundai i30 2017 family car", 0.3),
        outside: ("[out] Family car with a big boot, family car", 0.99),
    }
    for axis, (listing_id, (card, similarity)) in enumerate(cards.items(), start=2):
        bedrock.pin(card[: card.index("]") + 1], vector_with_similarity(similarity, axis))
        put_card(client, listing_id, card)
    bedrock.pin("family car", QUERY_VECTOR)

    for mode in MODES:
        two = search_cards(client, query="family car", listing_ids=[a, b, c], top_k=2, mode=mode)
        assert len(two) <= 2
        assert {r["listing_id"] for r in two} <= {str(a), str(b), str(c)}
    everything = search_cards(client, query="family car", listing_ids=[a, b, c])
    # c matches both words, b one; by vector a is first: fused c (1/63 + 1/61), b, a.
    assert [r["listing_id"] for r in everything] == [str(c), str(b), str(a)]
    assert set(everything[0]) == {"listing_id", "score", "vector_rank", "text_rank"}


def add_closer_chunks(engine, kind: ChunkKind, count: int = 300) -> None:
    """`count` chunks on other listings, each closer to QUERY_VECTOR than any test chunk."""
    with Session(engine) as s:
        for axis in range(2, count + 2):
            s.add(
                Chunk(
                    kind=kind,
                    listing_id=uuid.uuid4(),
                    document_id=uuid.uuid4() if kind == ChunkKind.document else None,
                    page=1 if kind == ChunkKind.document else None,
                    position=0 if kind == ChunkKind.document else None,
                    text=f"other {axis}",
                    embedded_text=f"other {axis}",
                    embedding=vector_with_similarity(0.9, axis),
                    embedding_model_id=MODEL_ID,
                )
            )
        s.commit()


def test_ac19_listing_search_ranks_every_candidate_among_closer_chunks(client, engine, bedrock):
    """AC-19: 5 chunks on listing A and 300 closer chunks on other listings; a vector search
    for A at top_k 20 returns all 5 of A's chunks (the ranking is exact, not an
    approximate index scan filtered afterwards)."""
    listing_a = uuid.uuid4()
    pages = [f"[A{n}] page {n}" for n in range(5)]
    for n in range(len(pages)):
        bedrock.pin(f"[A{n}]", vector_with_similarity(0.1, 400 + n))
    bedrock.pin("query", QUERY_VECTOR)
    seed_document_chunks(client, uuid.uuid4(), listing_a, pages)
    add_closer_chunks(engine, ChunkKind.document)

    results = search(client, query="query", listing_id=listing_a, top_k=20, mode="vector")

    assert {uuid.UUID(r["chunk_id"]) for r in results} == chunk_ids(engine, listing_id=listing_a)
    assert len(results) == 5


def test_ac19_card_search_ranks_every_candidate_among_closer_cards(client, engine, bedrock):
    """AC-19: card search over 3 ids among 300 closer cards returns all 3."""
    ids = [uuid.uuid4() for _ in range(3)]
    for n, listing_id in enumerate(ids):
        bedrock.pin(f"[C{n}]", vector_with_similarity(0.1, 400 + n))
        put_card(client, listing_id, f"[C{n}] card {n}")
    bedrock.pin("query", QUERY_VECTOR)
    add_closer_chunks(engine, ChunkKind.listing_card)

    results = search_cards(client, query="query", listing_ids=ids, top_k=20, mode="vector")

    assert sorted(r["listing_id"] for r in results) == sorted(str(i) for i in ids)


def test_ac12_no_candidates_returns_empty_without_embedding(client, bedrock):
    """AC-12 / R-4.e: no candidates is 200 with an empty list and no Bedrock call, for card
    search and for listing search."""
    put_card(client, uuid.uuid4(), "Some other listing's card")
    seed_document_chunks(client, uuid.uuid4(), uuid.uuid4(), ["Another listing's page"])
    calls = len(bedrock.calls)

    assert search_cards(client, query="card", listing_ids=[uuid.uuid4(), uuid.uuid4()]) == []
    assert search(client, query="page", listing_id=uuid.uuid4(), model=MODEL) == []
    assert len(bedrock.calls) == calls


def test_r4_fulltext_mode_makes_no_embedding_call(client, bedrock):
    """NF-17: full-text alone needs no query embedding."""
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Gearbox oil changed."])
    calls = len(bedrock.calls)
    assert search(client, query="gearbox", listing_id=listing_id, mode="fulltext")
    assert len(bedrock.calls) == calls


def test_r4_limits_are_validated(client):
    """R-4.a, R-4.b: top_k at most 20; 1 to 200 listing ids."""
    too_many = [str(uuid.uuid4()) for _ in range(201)]
    for path, body in [
        (
            "/internal/v1/retrieval/search",
            {"query": "q", "listing_id": str(uuid.uuid4()), "top_k": 21},
        ),
        ("/internal/v1/retrieval/listing-cards", {"query": "q", "listing_ids": []}),
        ("/internal/v1/retrieval/listing-cards", {"query": "q", "listing_ids": too_many}),
        (
            "/internal/v1/retrieval/search",
            {"query": "q", "listing_id": str(uuid.uuid4()), "mode": "x"},
        ),
    ]:
        resp = client.post(path, json=body)
        assert resp.status_code == 422, body
        assert resp.json()["code"] == "validation_error"


@pytest.mark.parametrize("mode", MODES)
def test_spec047_ac2_check_only_documents_are_never_searched(client, engine, mode):
    """047 AC-2 / SC-2, 043 TC-3: with only the invoice in `document_revisions`, neither the
    fact chunks nor the transcript chunks of the policy, the claims report or the `other`
    document are returned, for a query matching their text exactly."""
    listing_id = uuid.uuid4()
    documents = {name: uuid.uuid4() for name in ("invoice", "policy", "claims", "other")}
    for name, document_id in documents.items():
        seed_document_chunks(client, document_id, listing_id, [f"Windscreen cover page {name}"])
        with Session(engine) as db, db.begin():
            for chunk in db.scalars(select(Chunk).where(Chunk.document_id == document_id)):
                chunk.kind = ChunkKind.transcript
        seed_document_chunks(client, document_id, listing_id, [f"Windscreen cover fact {name}"])

    found = search(
        client,
        query="Windscreen cover",
        listing_id=listing_id,
        document_revisions={str(documents["invoice"]): None},
        mode=mode,
    )

    assert {hit["document_id"] for hit in found} == {str(documents["invoice"])}
    assert {hit["kind"] for hit in found} == {"document", "transcript"}
    every = search(client, query="Windscreen cover", listing_id=listing_id, mode=mode)
    assert {hit["document_id"] for hit in every} == {str(d) for d in documents.values()}
