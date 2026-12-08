"""Spec 029 C-20, NF-17 and NF-29: bounded vision output and private tracing."""

from __future__ import annotations

import json
from typing import Any

import pytest
from agent.tracing import Tracer
from agent_testkit import BUCKET, JPEG_BYTES, FakeLangfuse, throttling_error

ROUTE = "/internal/v1/photos/review"
PHOTO_KEY = "test-photo.jpg"
PAIRS = dict(photos_licence="uncertain", photos_registry="compatible", licence_registry="uncertain")


def _body(photos: int = 1) -> dict[str, Any]:
    return {
        "bucket": BUCKET,
        "registry": "לבן",
        "licence": None,
        "photos": [{"key": PHOTO_KEY, "content_type": "image/jpeg"} for _ in range(photos)],
    }


def _reply(**changes: Any) -> dict[str, Any]:
    return dict(outcome="usable", paint="ivory white", photo_indices=[1], pairs=PAIRS) | changes


def test_c20_multiple_angles_are_reviewed_once_and_confidential_content_is_not_traced(
    client, bedrock, install_bedrock, s3
) -> None:
    trace = FakeLangfuse()
    install_bedrock(bedrock, Tracer(trace))
    s3.put_object(Bucket=BUCKET, Key=PHOTO_KEY, Body=JPEG_BYTES)
    bedrock.replies = [_reply(photo_indices=[1, 2])]
    response = client.post(ROUTE, json=_body(2))
    assert response.status_code == 200, response.text
    assert response.json() == _reply(photo_indices=[1, 2])
    (call,) = bedrock.message_calls
    blocks = call["messages"][0]["content"]
    assert json.loads(blocks[0]["text"]) == {"licence": None, "registry": "לבן"}
    assert [block["type"] for block in blocks].count("image") == 2
    assert call["max_tokens"] == 1000
    assert "ONE source" in call["system"]
    (parent,) = trace.observations
    (generation,) = parent.children
    trace_data = repr((parent.started, parent.updates, generation.started, generation.updates))
    assert all(value not in trace_data for value in (PHOTO_KEY, "לבן", "ivory white", "base64"))


@pytest.mark.parametrize(
    "changes",
    [
        {"photo_indices": [2]},
        {"photo_indices": [True]},
        {"photo_indices": [1, 1]},
        {"paint": "unbounded output"},
        {"outcome": "insufficient_light"},
        {"pairs": {}},
    ],
)
def test_c20_invalid_output_cannot_become_evidence(client, bedrock, s3, changes: dict) -> None:
    s3.put_object(Bucket=BUCKET, Key=PHOTO_KEY, Body=JPEG_BYTES)
    bedrock.replies = [_reply(**changes)]
    assert client.post(ROUTE, json=_body()).json()["code"] == "photo_review_invalid"


def test_c20_missing_badly_lit_and_unavailable_photos(client, bedrock, s3) -> None:
    assert client.post(ROUTE, json=_body()).json()["outcome"] == "unreadable"
    assert bedrock.message_calls == []
    s3.put_object(Bucket=BUCKET, Key=PHOTO_KEY, Body=JPEG_BYTES)
    bedrock.replies = [_reply(outcome="insufficient_light", paint=None, photo_indices=[])]
    response = client.post(ROUTE, json=_body())
    assert response.status_code == 200
    assert response.json()["outcome"] == "insufficient_light"
    bedrock.replies = [throttling_error() for _ in range(10)]
    response = client.post(ROUTE, json=_body())
    assert response.status_code == 503
    assert response.json()["code"] == "photo_review_unavailable"


def test_c20_rejects_a_ninth_photo(client, bedrock) -> None:
    assert client.post(ROUTE, json=_body(9)).status_code == 422
    assert bedrock.message_calls == []
