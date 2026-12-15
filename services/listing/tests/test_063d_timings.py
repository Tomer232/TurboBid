"""Spec 063D §2.4: local timing samples for direct Ask, mixed Ask, simple Find and compound
Find, in both languages, through both services on local Postgres with Bedrock faked.

Runs only when TB_063D_EVIDENCE names a JSON file to write; timing is no CI gate. Per path
and language: one cold sample (a fresh agent-service, an empty parse cache), then 30 warm
samples. Find is sampled twice when warm: the same words (parse cache hit, no model call)
and new words each time (cache miss, one scripted model call). Model calls are instant
fakes, so these numbers are service and database time only, never model latency.
"""

from __future__ import annotations

import json
import os
import platform
import time
import uuid
from functools import partial
from pathlib import Path
from typing import Any

import pytest
from catalog_evidence_testkit import copy_listing
from listing.models import Listing
from listing.trust_rank import rank_key
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from test_063d_vehicle_journeys import (  # noqa: F401  (fixtures)
    LANGUAGES,
    agent_database,
    buyer,
    cars,
    conversation,
    family_reading,
    labels,
    roof_group,
    stack,
    words,
)
from vehicle_journeys_testkit import (
    ReadingReplies,
    StatementLog,
    bedrock_messages,
    median,
    nearest_rank_p95,
    parse,
    quoting,
    set_trust,
    tool_call,
)

EVIDENCE = os.environ.get("TB_063D_EVIDENCE")
WARM = 30
DIRECT_QUESTION = {"en": "Does this Polo GTI have a sunroof?", "he": "יש לרכב הזה חלון בגג?"}

pytestmark = pytest.mark.skipif(not EVIDENCE, reason="set TB_063D_EVIDENCE to sample timings")


class Sampler:
    def __init__(self, listing_engine, agent_engine, bedrock) -> None:
        self.listing, self.agent, self.bedrock = StatementLog(), StatementLog(), bedrock
        self.listing.attach(listing_engine)
        self.agent.attach(agent_engine)
        self.samples: dict[str, list[dict[str, Any]]] = {}

    def run(self, path: str, send) -> dict[str, Any]:
        calls = bedrock_messages(self.bedrock)
        with self.listing.measuring(), self.agent.measuring():
            started = time.perf_counter()
            resp = send()
            total = time.perf_counter() - started
        sample = {
            "total_ms": round(total * 1000, 2),
            "listing_sql_ms": round(self.listing.seconds * 1000, 2),
            "listing_statements": self.listing.count,
            "agent_sql_ms": round(self.agent.seconds * 1000, 2),
            "agent_statements": self.agent.count,
            "model_calls": bedrock_messages(self.bedrock) - calls,
            "status": resp.status_code,
        }
        self.samples.setdefault(path, []).append(sample)
        return sample


def summary(samples: list[dict[str, Any]]) -> dict[str, Any]:
    cold, warm = samples[0], samples[1:]
    out: dict[str, Any] = {"cold": cold, "warm_n": len(warm)}
    for metric in ("total_ms", "listing_sql_ms", "agent_sql_ms"):
        values = [s[metric] for s in warm]
        out[metric] = {"median": median(values), "p95": nearest_rank_p95(values)}
    for metric in ("listing_statements", "agent_statements", "model_calls"):
        out[metric] = sorted({s[metric] for s in warm})
    out["errors"] = sum(s["status"] >= 400 for s in warm)
    return out


@pytest.mark.parametrize("language", LANGUAGES)
def test_sample_timings(app, engine, buyer, cars, stack, language):  # noqa: F811
    sampler = Sampler(engine, stack.agent_engine, stack)

    def ask(listing: str, text: str):
        return buyer.post(f"/api/v1/listings/{cars[listing]}/questions", json={"text": text})

    def search(text: str, reply: dict[str, Any] | None):
        if reply is not None:
            stack.replies.append(reply)
        return buyer.post("/api/v1/listings/find", json={"text": text})

    simple = parse(language, {"catalog": [roof_group(False)]})
    compound = parse(language, family_reading(roof="required"))
    simple_text, compound_text = words("V09", language), conversation(language, "V01", "V02")
    for index in range(WARM + 1):
        first_reply = index == 0
        simple_reply = simple if first_reply else None
        compound_reply = compound if first_reply else None
        simple_new, compound_new = f"{simple_text} ({index})", f"{compound_text} ({index})"
        sampler.run("direct_ask", lambda: ask("polo_yes", DIRECT_QUESTION[language]))
        stack.replies = ReadingReplies(
            stack,
            [tool_call("get_facts"), quoting("partly_answered", [((*labels("seats"), "7"), "")])],
        )
        sampler.run("mixed_ask", lambda: ask("suv_g", words("V14", language)))
        sampler.run("simple_find_same_words", partial(search, simple_text, simple_reply))
        sampler.run("compound_find_same_words", partial(search, compound_text, compound_reply))
        sampler.run("simple_find_new_words", partial(search, simple_new, simple))
        sampler.run("compound_find_new_words", partial(search, compound_new, compound))

    # The same compound search with 205 more live cars that outrank the matches by trust.
    with Session(engine) as db:
        card = dict(db.get(Listing, uuid.UUID(cars["sedan_f"])).car)
    for _ in range(205):
        copy = copy_listing(engine, cars["sedan_f"], card, card["year"])
        set_trust(engine, str(copy), rank_key([], None))
    # Words no earlier sample used, so the first sample is a parse cache miss.
    large_text = f"{compound_text} (217)"
    for index in range(WARM + 1):
        reply = compound if index == 0 else None
        sampler.run("compound_find_217_listings", partial(search, large_text, reply))

    # Each scripted parse was used exactly once: one model call on a miss, none on a hit.
    assert list(stack.replies) == []
    calls = {path: [s["model_calls"] for s in samples] for path, samples in sampler.samples.items()}
    for path in (
        "simple_find_same_words",
        "compound_find_same_words",
        "compound_find_217_listings",
    ):
        assert calls[path] == [1] + [0] * WARM, (path, calls[path])
    for path in ("simple_find_new_words", "compound_find_new_words"):
        assert calls[path] == [1] * (WARM + 1), (path, calls[path])

    with Session(engine) as db:
        live = db.scalar(select(func.count()).select_from(Listing))
    report = {
        "language": language,
        "environment": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "database": "local PostgreSQL 18 + pgvector 0.8.1 (WSL), 127.0.0.1",
            "listings": live,
            "model": "FakeBedrockRuntime (instant scripted replies)",
        },
        "paths": {path: summary(samples) for path, samples in sampler.samples.items()},
        "raw": sampler.samples,
    }
    target = Path(EVIDENCE)
    existing = json.loads(target.read_text(encoding="utf-8")) if target.exists() else {}
    existing[language] = report
    target.write_text(json.dumps(existing, ensure_ascii=False, indent=1), encoding="utf-8")
    assert all(s["status"] < 400 for samples in sampler.samples.values() for s in samples)
