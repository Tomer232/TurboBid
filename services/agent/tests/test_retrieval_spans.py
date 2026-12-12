"""050.3 / R-4, R-8, Q-7. Local PostgreSQL with pinned embeddings."""

import uuid

import pytest
from agent.chunking import DocumentPiece
from agent.documents import store_document
from agent_testkit import QUERY_VECTOR, FakeBedrockRuntime, search, vector_with_similarity
from fastapi.testclient import TestClient


@pytest.mark.parametrize(
    ("query", "terms", "fact"),
    [
        ("garage service brake pads", "garage service terms", "Service: brake pads replaced"),
        ("מוסך טיפול רפידות בלמים", "תנאי טיפול מוסך", "טיפול: רפידות בלמים הוחלפו"),
    ],
)
def test_same_page_repeated_terms_do_not_bury_the_repair(
    client: TestClient, bedrock: FakeBedrockRuntime, query: str, terms: str, fact: str
) -> None:
    """R-4.c: page recall alone passes even when all five hits are terms and conditions."""
    listing, document = uuid.uuid4(), uuid.uuid4()
    pieces = []
    for index in range(7):
        marker = f"[{index}]"
        text = fact if index == 6 else " ".join([terms] * (16 - index))
        bedrock.pin(marker, vector_with_similarity(0.9 - index / 10, index + 1))
        pieces.append(DocumentPiece(1, index, text, f"Invoice / חשבונית {marker}\n{text}"))
    state = client.app.state
    with state.sessionmaker() as db:
        store_document(db, state.bedrock, document, listing, pieces)
    bedrock.pin(query, QUERY_VECTOR)
    before = len(bedrock.calls)
    ranks = {}
    for mode in ("vector", "fulltext", "fused"):
        hits = search(client, listing_id=listing, query=query, top_k=5, mode=mode)
        assert len(hits) == 5
        assert all(hit["document_id"] == str(document) and hit["page"] == 1 for hit in hits)
        ranks[mode] = next((i for i, hit in enumerate(hits, 1) if hit["text"] == fact), None)
    assert bedrock.calls[before:] == [query, query]
    assert ranks == {"vector": None, "fulltext": 1, "fused": 4}


def test_page_winners_in_different_chunks_can_both_drop_out_of_fusion(
    client: TestClient,
    bedrock: FakeBedrockRuntime,
) -> None:
    """050.3 / R-4.c: a page's vector #1 and text #2 need not share a chunk id."""
    listing, document = uuid.uuid4(), uuid.uuid4()
    query = "clutch repair"
    texts = ["Transmission work", "Clutch repair repair", "Clutch repair"]
    texts.extend(["Clutch"] * 4 + ["Oil"] * 24)
    pieces = []
    for index, text in enumerate(texts):
        # Two pieces on the target page each earn only one reciprocal rank. The
        # second falls just outside the vector depth of 30.
        page = 1 if index in (0, 2) else 2
        marker = f"[{index}]"
        similarity = -0.5 if index == 2 else 0.99 - index / 40
        bedrock.pin(marker, vector_with_similarity(similarity, index + 1))
        pieces.append(DocumentPiece(page, index, text, f"Invoice {marker}\n{text}"))
    state = client.app.state
    with state.sessionmaker() as db:
        store_document(db, state.bedrock, document, listing, pieces)
    bedrock.pin(query, QUERY_VECTOR)
    results = {
        mode: search(client, listing_id=listing, query=query, top_k=5, mode=mode)
        for mode in ("vector", "fulltext", "fused")
    }
    vector, text = results["vector"][0], results["fulltext"][1]
    assert vector["page"] == text["page"] == 1
    assert vector["chunk_id"] != text["chunk_id"]
    for hit in results["fused"]:
        assert hit["page"] == 2
        assert hit["score"] == pytest.approx(
            1 / (60 + hit["vector_rank"]) + 1 / (60 + hit["text_rank"])
        )
