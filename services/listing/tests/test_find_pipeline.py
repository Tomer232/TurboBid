"""050.1–2, 048 S1–S7, Q-11/Q-12/Q-14, I-11. Both HTTP routes and real SQL.

The 115 scripted model replies include the context of each follow-up. This exercises
the service boundary and bilingual parity, not model accuracy or web state handling.
The independent search oracle and signed probes live in eval/search.
"""

import json
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any
from unittest.mock import Mock
from uuid import UUID

import httpx
import pytest
from agent.bedrock import ModelReply
from agent.find_filters import router
from agent.query_cache import ExpiringCache
from fastapi import FastAPI
from fastapi.testclient import TestClient
from find_testkit import FIND_FILTERS_PATH, inventory
from listing.agent_client import AgentClient
from listing.models import Listing
from listing_testkit import FakeClock
from sqlalchemy import Engine, update
from sqlalchemy.orm import Session

__all__ = ["inventory"]


@pytest.fixture
def model(app: FastAPI) -> Iterator[Mock]:
    agent = FastAPI()
    agent.include_router(router, prefix="/internal/v1")
    agent.state.bedrock = Mock()
    agent.state.find_model_id = "offline"
    agent.state.find_filters_cache = ExpiringCache()
    with TestClient(agent) as internal:

        def forward(request: httpx.Request) -> httpx.Response:
            assert request.url.path == FIND_FILTERS_PATH
            response = internal.post(request.url.path, json=json.loads(request.content))
            assert response.json()["dropped"] == []
            return httpx.Response(response.status_code, content=response.content)

        bridge = AgentClient("http://agent.test", 5, transport=httpx.MockTransport(forward))
        original, settings = app.state.agent_client, app.state.settings
        app.state.agent_client = bridge
        app.state.settings = replace(settings, find_rate_limit_per_hour=230)
        try:
            yield agent.state.bedrock.ask_json
        finally:
            app.state.agent_client, app.state.settings = original, settings
            bridge.close()


def search_pair(client: TestClient, model: Mock, turn: Any, fields: dict[str, Any]) -> list[str]:
    responses = []
    for language in ("en", "he"):
        reply = {
            "conditions": json.dumps(fields),
            "language": language,
            "intent": "find",
            "query": "",
        }
        model.return_value = ModelReply(reply, "end_turn", 0, 0)
        response = client.post("/api/v1/listings/find", json={"text": getattr(turn, language)})
        assert response.status_code == 200, (turn.key, response.text)
        body = response.json()
        assert body["language"] == language and body["intent"] == "find", turn.key
        ids = [item["listing"]["id"] for item in body["results"]]
        assert len(ids) == len(set(ids)) <= 5, turn.key
        # Opening price, styling and mixed OR branches remain gaps in 048 acceptance.
        # Check that we ask instead of silently widening these searches.
        unsupported = turn.id in {"B010", "B037", "B043", "B049"}
        question = unsupported or turn.outcome.startswith(("explain:", "ask:"))
        assert bool(body.get("clarification")) == question, turn.key
        if question or turn.outcome == "zero":
            assert not ids, turn.key
        keys = [item["key"] for item in body.get("criteria", [])]
        responses.append((ids, body["filters"], keys))
    assert responses[0] == responses[1], (turn.key, responses)
    return responses[0][0]


def test_bilingual_pipeline(
    client: TestClient,
    model: Mock,
    inventory: dict[str, str],
    engine: Engine,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[3] / "eval"))
    from search.cases import cases

    replies = json.loads(Path(__file__).with_name("find_replies.json").read_bytes())
    for turns in cases().values():
        for turn in turns:
            # B099 and B100 repeat identical words against a changed snapshot.
            if turn.key == "B099.2":
                with engine.begin() as db:
                    db.execute(
                        update(Listing)
                        .where(Listing.id == UUID(inventory["niro_ev"]))
                        .values(current_price=72_001)
                    )
            if turn.key == "B100.2":
                with engine.begin() as db:
                    db.execute(
                        update(Listing)
                        .where(Listing.id == UUID(inventory["mazda3"]))
                        .values(ends_at=clock())
                    )
            before = model.call_count
            ids = search_pair(client, model, turn, replies.pop(turn.key))
            if turn.id in {"B099", "B100"}:
                name = "niro_ev" if turn.id == "B099" else "mazda3"
                assert (inventory[name] in ids) == (turn.number == 1), turn.key
                assert model.call_count - before == (2 if turn.number == 1 else 0)
            if turn.id == "B021":
                assert ids == [inventory["yaris"]]
            if turn.id == "B031":
                assert model.call_count == before
                assert set(ids) == {inventory[name] for name in ("mx5", "i20n", "polo_gti")}
            if turn.id == "B032":
                assert model.call_count == before
                assert set(ids) == {inventory["i20n"], inventory["polo_gti"]}
            if turn.id == "B098":
                assert len(ids) == 5
    assert not replies


@pytest.mark.parametrize(
    "language,sports,budget,red,german,japanese",
    [
        ("en", "sports car", "under 80k", "red color", "German", "Japanese"),
        ("he", "רכב ספורט", "עד 80 אלף", "צבע אדום", "גרמני", "יפני"),
    ],
)
def test_registry_refinements(
    client: TestClient,
    model: Mock,
    inventory: dict[str, str],
    engine: Engine,
    language: str,
    sports: str,
    budget: str,
    red: str,
    german: str,
    japanese: str,
) -> None:
    """053, FB-3/6, Q-11/12. Only the budget needs the model, even on later refinements."""
    names = ("polo_gti", "mx5", "i20n")
    with Session(engine) as db:
        for name in names:
            car = db.get_one(Listing, UUID(inventory[name]))
            car.current_price = 75_000
            car.car = {**car.car, "colour_he": None if name == "i20n" else "לבן"}
        db.commit()

    def search(text: str, expected: tuple[str, ...]) -> dict[str, Any]:
        response = client.post("/api/v1/listings/find", json={"text": text})
        assert response.status_code == 200, response.text
        body = response.json()
        assert not body.get("clarification")
        assert body["language"] == language
        assert {r["listing"]["id"] for r in body["results"]} == {inventory[n] for n in expected}
        return body

    search(sports, names)
    search(f"{german} {sports}", ("polo_gti",))
    assert not model.called
    model.return_value = ModelReply(
        {
            "conditions": json.dumps(
                {"bounds": [{"field": "price", "op": "le", "unit": "nis", "value": 80000}]}
            ),
            "language": language,
            "intent": "find",
            "query": "",
        },
        "end_turn",
        0,
        0,
    )
    base = f"{sports}\n{budget}"
    assert search(base, names)["filters"]["max_price"] == 80000
    none = search(f"{base}\n{red}", ())
    assert "exterior_color" in {item["key"] for item in none["criteria"]}
    polo = search(f"{base}\n{german}", ("polo_gti",))
    assert "Volkswagen" in polo["results"][0]["why"]
    assert polo["filters"]["max_price"] == 80000
    search(f"{base}\n{german}\n{japanese}", ("mx5",))
    assert model.call_count == 1

    with Session(engine) as db:
        car = db.get_one(Listing, UUID(inventory["mx5"]))
        car.car = {**car.car, "colour_he": "אדום מטאלי"}
        db.commit()
    matched = search(f"{base}\n{red}", ("mx5",))
    assert ("אדום" if language == "he" else "red") in matched["results"][0]["why"]
    search(f"{sports}\n{'בלי' if language == 'he' else 'not'} {red}", ("polo_gti",))
