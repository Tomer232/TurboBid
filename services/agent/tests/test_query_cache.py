"""Repeat find searches (spec 015 FA-1, FA-4, FB-4; Q-11, Q-12; NF-13): the same words
again within ten minutes make no second filter call and no second card-query embedding,
while candidates and rankings stay fresh and the listing assistant is never served from
memory.

Bedrock and Langfuse are fakes (NF-34).
"""

from __future__ import annotations

import json
import threading
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from agent.query_cache import MAX_ENTRIES, TIME_TO_LIVE_SECONDS, ExpiringCache, query_key
from agent.tracing import Tracer
from agent_testkit import (
    NOT_JSON,
    QUERY_VECTOR,
    FakeLangfuse,
    put_card,
    search,
    search_cards,
    seed_document_chunks,
    throttling_error,
    vector_with_similarity,
)

FIND_URL = "/internal/v1/find/filters"
CARDS_URL = "/internal/v1/retrieval/listing-cards"


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock(app) -> Iterator[FakeClock]:
    """The app's find caches on a clock the test moves. Set by hand: pytest's monkeypatch
    deletes a Starlette `State` attribute on undo instead of restoring it."""
    fake_clock = FakeClock()
    saved = app.state.find_filters_cache, app.state.card_query_vectors
    app.state.find_filters_cache = ExpiringCache(clock=fake_clock)
    app.state.card_query_vectors = ExpiringCache(clock=fake_clock)
    yield fake_clock
    app.state.find_filters_cache, app.state.card_query_vectors = saved


def model_reply(query: str = "", intent: str = "find", **filters: Any) -> dict[str, Any]:
    return {"conditions": json.dumps(filters), "query": query, "language": "en", "intent": intent}


def find(client, text: str) -> dict[str, Any]:
    resp = client.post(FIND_URL, json={"text": text})
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------- the cache itself ----------


@pytest.mark.nodb
def test_a_stored_value_is_returned_until_it_expires():
    clock = FakeClock()
    cache: ExpiringCache[str] = ExpiringCache(clock=clock)

    assert cache.get("family car") is None
    cache.put("family car", "parse")
    clock.now += TIME_TO_LIVE_SECONDS - 1
    assert cache.get("family car") == "parse"
    clock.now += 1
    assert cache.get("family car") is None
    assert len(cache) == 0


@pytest.mark.nodb
def test_the_least_recently_used_value_goes_first_when_full():
    cache: ExpiringCache[int] = ExpiringCache(max_entries=2)
    cache.put("a", 1)
    cache.put("b", 2)
    cache.get("a")

    cache.put("c", 3)

    assert (cache.get("a"), cache.get("b"), cache.get("c")) == (1, None, 3)


@pytest.mark.nodb
def test_the_cache_never_holds_more_than_256_entries_across_threads():
    cache: ExpiringCache[int] = ExpiringCache()

    def fill(start: int) -> None:
        for n in range(start, start + 200):
            cache.put(n, n)

    threads = [threading.Thread(target=fill, args=(n * 200,)) for n in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert MAX_ENTRIES == 256
    assert len(cache) == MAX_ENTRIES


@pytest.mark.nodb
def test_query_key_collapses_whitespace_only():
    assert query_key("  family\tcar \n up to 80k ") == "family car up to 80k"
    assert query_key("Family car") != query_key("family car")


# ---------- the filter parse (FA-1, FA-4) ----------


def test_fa1_the_same_words_again_make_no_second_model_call(client, bedrock):
    bedrock.replies = [model_reply("quiet", max_price=80000)]

    first = find(client, "quiet car up to 80 thousand")
    again = find(client, "  quiet car   up to 80 thousand ")

    assert again == first
    assert len(bedrock.message_calls) == 1


def test_fa1_other_words_call_the_model(client, bedrock):
    bedrock.replies = [model_reply(max_price=80000), model_reply(gearbox="manual")]

    assert find(client, "up to 80 thousand")["filters"] == {"max_price": 80000}
    assert find(client, "manual gearbox")["filters"] == {"gearbox": "manual"}
    assert len(bedrock.message_calls) == 2


def test_fa1_a_parse_expires_after_ten_minutes(client, bedrock, clock):
    bedrock.replies = [model_reply(max_price=80000), model_reply(max_price=90000)]

    find(client, "up to 80 thousand")
    clock.now += TIME_TO_LIVE_SECONDS

    assert find(client, "up to 80 thousand")["filters"] == {"max_price": 90000}
    assert len(bedrock.message_calls) == 2


def test_fa1_another_find_model_does_not_reuse_the_parse(app, client, bedrock):
    bedrock.replies = [model_reply(max_price=80000), model_reply(max_price=90000)]
    find(client, "up to 80 thousand")

    find_model_id = app.state.find_model_id
    app.state.find_model_id = "test.other-find-model"
    try:
        assert find(client, "up to 80 thousand")["filters"] == {"max_price": 90000}
    finally:
        app.state.find_model_id = find_model_id
    assert bedrock.message_calls[1]["modelId"] == "test.other-find-model"


def test_fa1_an_unavailable_model_is_not_remembered(client, bedrock):
    bedrock.messages_fail_always = throttling_error()
    assert client.post(FIND_URL, json={"text": "up to 80 thousand"}).status_code == 503

    bedrock.messages_fail_always = None
    bedrock.replies = [model_reply(max_price=80000)]

    assert find(client, "up to 80 thousand")["filters"] == {"max_price": 80000}


def test_fa1_an_invalid_reply_is_not_remembered(client, bedrock):
    bedrock.replies = [NOT_JSON, model_reply(max_price=80000)]
    assert client.post(FIND_URL, json={"text": "up to 80 thousand"}).status_code == 502

    assert find(client, "up to 80 thousand")["filters"] == {"max_price": 80000}
    assert len(bedrock.message_calls) == 2


def test_fa1_a_sell_request_is_not_remembered(client, bedrock):
    bedrock.replies = [model_reply(intent="sell"), model_reply(intent="sell")]

    find(client, "I want to sell my Mazda 3")
    find(client, "I want to sell my Mazda 3")

    assert len(bedrock.message_calls) == 2


def test_fa4_a_remembered_parse_is_still_one_trace_without_tokens(client, bedrock, install_bedrock):
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    bedrock.replies = [model_reply("quiet", max_price=80000)]

    find(client, "quiet, up to 80 thousand")
    find(client, "quiet, up to 80 thousand")

    first, again = langfuse.observations
    assert [t.started["name"] for t in (first, again)] == ["find_filters", "find_filters"]
    assert {"metadata": {"cache": "miss"}} in first.updates
    assert {"metadata": {"cache": "hit"}} in again.updates
    (output_update,) = [u for u in again.updates if "output" in u]
    assert output_update["output"]["filters"] == {"max_price": 80000}
    assert again.children == []
    assert not any("usage_details" in u for u in again.updates)
    assert again.ended


# ---------- the card query vector (FB-4) ----------


def test_fb4_the_same_card_query_again_is_not_embedded_again(client, bedrock):
    listing_id = uuid.uuid4()
    put_card(client, listing_id, "Mazda 3 2018 family car")
    calls = len(bedrock.calls)

    first = search_cards(client, query="family car", listing_ids=[listing_id])
    again = search_cards(client, query=" family  car ", listing_ids=[listing_id])

    assert again == first
    assert len(bedrock.calls) == calls + 1


def test_fb4_candidates_and_rankings_are_read_fresh(client, bedrock):
    a, b = uuid.uuid4(), uuid.uuid4()
    bedrock.pin("[a]", vector_with_similarity(0.3, 2))
    bedrock.pin("[b]", vector_with_similarity(0.9, 3))
    bedrock.pin("family", QUERY_VECTOR)
    put_card(client, a, "[a] Mazda 3 family hatchback")
    first = search_cards(client, query="family", listing_ids=[a, b], mode="vector")

    put_card(client, b, "[b] Kia Sportage family suv")
    calls = len(bedrock.calls)
    again = search_cards(client, query="family", listing_ids=[a, b], mode="vector")
    only_b = search_cards(client, query="family", listing_ids=[b], mode="vector")

    assert [r["listing_id"] for r in first] == [str(a)]
    assert [r["listing_id"] for r in again] == [str(b), str(a)]
    assert [r["listing_id"] for r in only_b] == [str(b)]
    assert len(bedrock.calls) == calls


def test_fb4_a_failed_embedding_is_not_remembered(client, bedrock):
    listing_id = uuid.uuid4()
    put_card(client, listing_id, "Mazda 3 2018 family car")
    bedrock.fail_always = throttling_error()

    resp = client.post(CARDS_URL, json={"query": "family", "listing_ids": [str(listing_id)]})
    assert resp.status_code == 503
    bedrock.fail_always = None
    calls = len(bedrock.calls)

    assert search_cards(client, query="family", listing_ids=[listing_id])
    assert len(bedrock.calls) == calls + 1


def test_fb4_a_card_query_vector_expires_after_ten_minutes(client, bedrock, clock):
    listing_id = uuid.uuid4()
    put_card(client, listing_id, "Mazda 3 2018 family car")
    calls = len(bedrock.calls)

    search_cards(client, query="family", listing_ids=[listing_id])
    clock.now += TIME_TO_LIVE_SECONDS
    search_cards(client, query="family", listing_ids=[listing_id])

    assert len(bedrock.calls) == calls + 2


def test_the_listing_assistants_search_is_never_served_from_memory(app, client, bedrock):
    """Q&A retrieval embeds every query: a card search for the same words does not feed it,
    and it leaves nothing behind for card search."""
    listing_id = uuid.uuid4()
    put_card(client, listing_id, "Mazda 3 2018 timing belt")
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Timing belt replaced."])
    search_cards(client, query="timing belt", listing_ids=[listing_id])
    remembered = len(app.state.card_query_vectors)
    calls = len(bedrock.calls)

    search(client, query="timing belt", listing_id=listing_id)
    search(client, query="timing belt", listing_id=listing_id)

    assert len(bedrock.calls) == calls + 2
    assert len(app.state.card_query_vectors) == remembered
