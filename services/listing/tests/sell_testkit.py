"""Helpers for the sell chat tests (spec 024b). Made-up cars only.

`FakeSellAgent` stands in for agent-service's two sell calls at the HTTP boundary (NF-34).
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import httpx

SELL_FIELDS_PATH = "/internal/v1/sell/fields"
SELL_PLATE_PHOTO_PATH = "/internal/v1/sell/plate-photo"


class FakeSellAgent:
    """agent-service's sell fields and plate photo routes: records each request and answers
    with the chosen status and body. `fields` may be a function of the request body."""

    def __init__(self) -> None:
        self.field_requests: list[dict[str, Any]] = []
        self.photo_requests: list[tuple[str, bytes]] = []
        self.fields_status = 200
        self.fields: dict[str, Any] | Callable[[dict[str, Any]], dict[str, Any]] = {}
        self.photo_status = 200
        self.photo: dict[str, Any] = {"plate": None, "seen": "neither"}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == SELL_FIELDS_PATH:
            body = json.loads(request.content)
            self.field_requests.append(body)
            fields = self.fields(body) if callable(self.fields) else self.fields
            return httpx.Response(self.fields_status, json={**fields, "dropped": []})
        assert request.url.path == SELL_PLATE_PHOTO_PATH
        self.photo_requests.append((request.headers["content-type"], request.content))
        return httpx.Response(self.photo_status, json=self.photo)


def ref_of(my_cars: list[dict[str, Any]], title: str) -> str:
    """The ref listing-service gave the own listing with this Hebrew title."""
    [ref] = [car["ref"] for car in my_cars if car["title"] == title]
    return ref
