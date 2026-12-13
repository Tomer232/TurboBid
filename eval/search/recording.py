"""Redacted FindOut projection and offline replay. No service configuration or credentials."""

import json
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field

from .cases import Facts, Rule, Turn, multiple, rule


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Criterion(Record):
    key: str
    label: str


class Choice(Record):
    label: str
    text: str


class Question(Record):
    question: str
    choices: list[Choice]


class Card(Record):
    id: str


class Result(Record):
    listing: Card
    why: str


class Response(Record):
    language: Literal["en", "he"]
    intent: Literal["find", "sell"]
    filters: dict[str, str | int | bool | list[str]]
    results: list[Result]
    # Spec 058: the matches after the first five; scoring reads `results` only.
    more: list[Result] = []
    ranking: Literal["blended", "trust_only"]
    criteria: list[Criterion] = []
    clarification: Question | None = None
    notices: list[str] = []
    alternatives: list[Choice] = []


class Observation(Record):
    text: str
    response: Response
    eligible_ids: list[str] | None = None
    cache: Literal["cold", "warm"] | None = None
    ms: float | None = Field(default=None, ge=0)
    factual_ids: list[str] | None = None


class Snapshot(Record):
    version: str = Field(min_length=1)
    inventory: dict[str, Facts]
    # Pairs reviewed as otherwise tied, in preferred-first order.
    ties: list[list[str]] = []


class Recording(Record):
    source: Literal["mock", "recorded"] = "mock"
    snapshots: dict[str, Snapshot] = {}
    observations: dict[str, Observation] = {}
    # Reviewed translations of otherwise opaque wire keys and natural-language strings.
    criteria: dict[str, str] = {}
    meanings: dict[str, str] = {}

    def replay(self, request: httpx.Request) -> httpx.Response:
        key = request.headers["X-Observation"]
        sample = self.observations.get(key)
        if sample is None:
            return httpx.Response(404)
        if json.loads(request.content) != {"text": sample.text}:
            raise ValueError(f"Stale request at {key}")
        return httpx.Response(200, json=sample.response.model_dump())


def observe(
    client: httpx.Client, turn: Turn, language: str, recording: Recording
) -> Observation | None:
    key = f"{turn.key}.{language}"
    reply = client.post(
        "/api/v1/listings/find",
        json={"text": getattr(turn, language)},
        headers={"X-Observation": key},
    )
    if reply.status_code == 404:
        return None
    reply.raise_for_status()
    return recording.observations[key].model_copy(
        update={"response": Response.model_validate(reply.json())}
    )


BOUNDS = {
    "max_price": "price<=",
    "min_year": "year>=",
    "min_seats": "seats>=",
    "max_owners": "owners<=",
}


def filters(response: Response) -> list[str]:
    result = []
    for key, value in response.filters.items():
        if key in BOUNDS and type(value) is int:
            result.append(f"{BOUNDS[key]}{value}")
        elif key in {"make", "gearbox"} and isinstance(value, str):
            result.append(f"{key}={value.casefold()}")
        elif key in {"body_type", "fuel", "green"} and isinstance(value, list) and value:
            if key == "green":
                result.extend(f"{badge}=green" for badge in value)
            elif key == "fuel" and set(value) == {"hybrid_petrol", "hybrid_diesel"}:
                result.append("hybrid=yes")
            else:
                name = "body" if key == "body_type" else key
                result.append(f"{name}={','.join(sorted(value))}")
        elif key == "no_red" and isinstance(value, bool):
            if value:
                result.extend(["car!=red", "seller!=red"])
        else:
            result.append(f"invalid:{key}={json.dumps(value, sort_keys=True)}")
    return result


def parse(response: Response, recording: Recording) -> tuple[Rule, frozenset[Rule]]:
    hard = rule(" ".join(filters(response)))
    preferences = set()
    for criterion in response.criteria:
        meaning = recording.criteria.get(criterion.key, criterion.key)
        if meaning.startswith("prefer:"):
            preferences.update(multiple(meaning.removeprefix("prefer:")))
        else:
            hard = frozenset(a | b for a in hard for b in rule(meaning))
    # A green badge already excludes red.
    return frozenset(
        branch - {f"{badge}!=red" for badge in ("car", "seller") if f"{badge}=green" in branch}
        for branch in hard
    ), frozenset(preferences)
