"""Helpers shared by agent-service tests: the fake Bedrock runtime, fake Langfuse, fake
listing-service, and the test database. Made-up rows only."""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import random
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import pytest
from agent.chunking import DocumentPiece
from agent.documents import DocumentRevision, store_document
from agent.models import VECTOR_DIMENSION
from agent.settings import DEFAULT_EMBEDDING_MODEL_ID, DEFAULT_QUERY_TRANSLATION_MODEL_ID
from alembic.config import Config
from botocore.exceptions import ClientError
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

SERVICE_DIR = Path(__file__).resolve().parents[1]
# 127.0.0.1, not localhost: on Windows localhost tries IPv6 ::1 first, which hangs for
# up to 130 s per connection when Postgres runs in WSL (only IPv4 is forwarded).
DEFAULT_URL = "postgresql+psycopg://turbobid:turbobid@127.0.0.1:5432/turbobid_test"
AWS_REGION = "us-east-1"
MODEL_ID = DEFAULT_EMBEDDING_MODEL_ID
DOCUMENT_MODEL_ID = "test.document-model"
QUERY_TRANSLATION_MODEL_ID = DEFAULT_QUERY_TRANSLATION_MODEL_ID
LISTING_SERVICE_URL = "http://listing.test"
BUCKET = "turbobid-test-files"


# ---------- database ----------


def agent_database_url() -> str:
    """The database next to the one in TEST_DATABASE_URL, with `_agent` added to its name.

    listing-service tests drop and recreate their database; this one is only created when
    missing, so the `vector` extension a superuser created in it once stays (NF-41)."""
    url = make_url(os.environ.get("TEST_DATABASE_URL", DEFAULT_URL))
    return url.set(database=f"{url.database}_agent").render_as_string(hide_password=False)


def ensure_database(url: str) -> None:
    target = make_url(url)
    admin = create_engine(target.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        exists = conn.execute(
            text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": target.database}
        ).scalar()
        if not exists:
            conn.execute(text(f'CREATE DATABASE "{target.database}"'))
    admin.dispose()


def drop_agent_schema(url: str) -> None:
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA IF EXISTS agent CASCADE"))
    engine.dispose()


def alembic_config(url: str) -> Config:
    cfg = Config(str(SERVICE_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(SERVICE_DIR / "migrations"))
    cfg.attributes["database_url"] = url
    return cfg


# ---------- vectors ----------


def normalised(values: list[float]) -> list[float]:
    length = math.sqrt(sum(v * v for v in values))
    return [v / length for v in values]


def vector_with_similarity(similarity: float, axis: int) -> list[float]:
    """A unit vector whose cosine similarity to QUERY_VECTOR is `similarity`. Vectors made
    with different axes (1 and up) are otherwise unrelated."""
    vector = [0.0] * VECTOR_DIMENSION
    vector[0] = similarity
    vector[axis] = math.sqrt(1 - similarity * similarity)
    return vector


QUERY_VECTOR = vector_with_similarity(1.0, 1)


def text_vector(text_value: str, model_id: str) -> list[float]:
    """Deterministic, different for every text and model, and far from QUERY_VECTOR."""
    seed = hashlib.sha256(f"{model_id}\n{text_value}".encode()).digest()
    rng = random.Random(seed)
    values = [rng.gauss(0, 1) for _ in range(VECTOR_DIMENSION)]
    values[0] = 0.0
    return normalised(values)


# ---------- Bedrock ----------


def throttling_error() -> ClientError:
    return ClientError(
        {
            "Error": {"Code": "ThrottlingException", "Message": "Too many requests"},
            "ResponseMetadata": {"HTTPStatusCode": 429},
        },
        "InvokeModel",
    )


@dataclass(frozen=True)
class FakeMessage:
    """A whole scripted Messages reply, for replies a plain JSON object cannot express."""

    content: list[dict[str, Any]]
    stop_reason: str = "end_turn"


# A reply whose text is not JSON at all.
NOT_JSON = FakeMessage([{"type": "text", "text": "I cannot help with that."}])
REFUSAL = FakeMessage([{"type": "text", "text": "I can't help with that."}], "refusal")


def thinking_first(output: dict[str, Any]) -> FakeMessage:
    """The JSON reply after an (empty) adaptive-thinking block, as Sonnet 5.5 may send it."""
    return FakeMessage(
        [
            {"type": "thinking", "thinking": "", "signature": "sig"},
            {"type": "text", "text": json.dumps(output)},
        ]
    )


class FakeBedrockRuntime:
    """Stands in for the boto3 `bedrock-runtime` client (NF-34).

    Every text gets a deterministic vector unless a test pins one: a text containing a
    pinned marker gets that marker's vector. `failures` are raised, in order, by the next
    embedding calls; `fail_always` makes every embedding call raise. It has no `converse`:
    the service must not use the Converse API (AC-16).
    """

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.models: list[str] = []
        self.pinned: dict[str, list[float]] = {}
        self.failures: list[Exception] = []
        self.fail_always: Exception | None = None

        # Messages calls (the document model): each takes the next scripted reply, the JSON
        # object the model answers (dict), a FakeMessage or an exception to raise.
        self.message_calls: list[dict[str, Any]] = []
        self.replies: list[Any] = []
        self.messages_fail_always: Exception | None = None

        # Calls to the query translation model (spec 008 QB-3a) never take a scripted reply:
        # `translator` gets the query text and returns the translation, or raises. By default
        # it returns the query unchanged, so the second search finds what the first found.
        self.translation_calls: list[dict[str, Any]] = []
        self.translator: Callable[[str], str] = lambda query: query

    def pin(self, marker: str, vector: list[float]) -> None:
        self.pinned[marker] = vector

    def invoke_model(self, *, modelId: str, body: str, contentType: str, accept: str) -> Any:
        request = json.loads(body)
        if modelId == QUERY_TRANSLATION_MODEL_ID:
            payload = self._translate_query(request)
        elif "anthropic_version" in request:
            payload = self._answer_message(modelId, request)
        else:
            payload = self._embed(modelId, request)
        return {"body": io.BytesIO(json.dumps(payload).encode())}

    def reply_schemas(self) -> list[dict[str, Any]]:
        """The reply schema sent with each Messages call, in call order."""
        return [call["output_config"]["format"]["schema"] for call in self.message_calls]

    def _answer_message(self, model_id: str, request: dict[str, Any]) -> dict[str, Any]:
        self.message_calls.append({**request, "modelId": model_id})
        if self.messages_fail_always is not None:
            raise self.messages_fail_always
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        if not isinstance(reply, FakeMessage):
            reply = FakeMessage([{"type": "text", "text": json.dumps(reply)}])
        return {
            "type": "message",
            "role": "assistant",
            "content": reply.content,
            "stop_reason": reply.stop_reason,
            "usage": {"input_tokens": 1200, "output_tokens": 300},
        }

    def _translate_query(self, request: dict[str, Any]) -> dict[str, Any]:
        self.translation_calls.append(request)
        (message,) = request["messages"]
        (block,) = message["content"]
        translation = self.translator(block["text"])
        return {
            "type": "message",
            "role": "assistant",
            "content": [{"type": "text", "text": json.dumps({"text": translation})}],
            "stop_reason": "end_turn",
            "usage": {"input_tokens": 60, "output_tokens": 20},
        }

    def _embed(self, model_id: str, request: dict[str, Any]) -> dict[str, Any]:
        assert request["dimensions"] == VECTOR_DIMENSION and request["normalize"] is True
        input_text = request["inputText"]
        self.calls.append(input_text)
        self.models.append(model_id)
        if self.fail_always is not None:
            raise self.fail_always
        if self.failures:
            raise self.failures.pop(0)
        vector = next(
            (v for marker, v in self.pinned.items() if marker in input_text),
            text_vector(input_text, model_id),
        )
        return {"embedding": vector, "inputTextTokenCount": len(input_text.split())}


# ---------- Langfuse ----------


class FakeObservation:
    def __init__(self, **kwargs: Any) -> None:
        self.started = kwargs
        self.updates: list[dict[str, Any]] = []
        self.ended = False
        self.children: list[FakeObservation] = []

    def start_observation(self, **kwargs: Any) -> FakeObservation:
        child = FakeObservation(**kwargs)
        self.children.append(child)
        return child

    def update(self, **kwargs: Any) -> FakeObservation:
        self.updates.append(kwargs)
        return self

    def end(self) -> FakeObservation:
        self.ended = True
        return self


class FakeLangfuse:
    def __init__(self) -> None:
        self.observations: list[FakeObservation] = []

    def start_observation(self, **kwargs: Any) -> FakeObservation:
        observation = FakeObservation(**kwargs)
        self.observations.append(observation)
        return observation

    def flush(self) -> None:
        pass


class BrokenLangfuse:
    """Raises on every call, like a Langfuse that is down or misconfigured."""

    def start_observation(self, **kwargs: Any) -> Any:
        raise RuntimeError("langfuse is down")

    def flush(self) -> None:
        raise RuntimeError("langfuse is down")


# AC-17: run a test with Langfuse unconfigured, then with a Langfuse that raises on every call.
WITHOUT_WORKING_LANGFUSE = pytest.mark.parametrize(
    "bedrock", [None, BrokenLangfuse()], indirect=True, ids=["unconfigured", "raising"]
)


# ---------- listing-service ----------


STATS_DATE = "2026-12-12"
# The load run that published STATS_DATE's comparison (spec 060).
STATS_REVISION = "7e57a000-0000-4000-8000-000000000001"


def stats_row(make_code: str = "413", model_code: str = "1092", year: int = 2019, **overrides):
    """listing-service's published comparison for one model key (spec 060)."""
    row = {
        "make_code": make_code,
        "model_code": model_code,
        "year": year,
        "commercial_name": "COROLLA",
        "model_type": "P",
        "car_count": 4821,
        "variant_car_count": 3100,
        "data_date": STATS_DATE,
        "revision": STATS_REVISION,
        "built_at": "2026-12-12T03:00:00Z",
        "fresh_until": "2026-12-15",
        "previous_data_date": "2026-12-11",
        "car_count_change": -3,
        "km_reading_count": 4100,
        "no_test_count": 12,
        "km_unavailable_count": 709,
        "mileage_withheld_reason": None,
        "median_last_test_km": 87250,
        "median_test_age_months": 61.5,
        "timeline_count": 4700,
        "median_owner_count": 2.5,
        "mileage_row_count": 4600,
        "leasing_or_rental_count": 1702,
        "leasing_or_rental_share": 0.37,
        "open_recall_vehicles": 812,
        "recall_campaigns": 3,
        "colour_code": "white",
        "colour_count": 2300,
        "colour_recognized": 4790,
    }
    row.update(overrides)
    return row


class FakeListingService:
    """`GET /internal/v1/registry/model-stats` as listing-service answers it (G-13)."""

    def __init__(self) -> None:
        self.rows: dict[tuple[str, str, int], dict[str, Any]] = {}
        self.down = False
        self.requests: list[httpx.Request] = []

    def add(self, row: dict[str, Any]) -> None:
        self.rows[(row["make_code"], row["model_code"], row["year"])] = row

    def remove(self, make_code: str, model_code: str, year: int) -> None:
        del self.rows[(make_code, model_code, year)]

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.down:
            raise httpx.ConnectError("listing-service is down", request=request)
        assert request.url.path == "/internal/v1/registry/model-stats"
        params = request.url.params
        key = (params["make_code"], params["model_code"], int(params["year"]))
        if key not in self.rows:
            return httpx.Response(404, json={"code": "no_stats", "status": 404})
        return httpx.Response(200, json=self.rows[key])


# ---------- files ----------


def text_pdf(pages: list[str]) -> bytes:
    """A PDF whose pages carry a text layer, one line of the PDF per line of text."""
    writer = PdfWriter()
    font = writer._add_object(
        DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
    )
    for page_text in pages:
        page = writer.add_blank_page(612, 792)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
        )
        lines = " ".join(f"({_pdf_escape(line)}) Tj T*" for line in page_text.split("\n"))
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 10 Tf 72 720 Td 12 TL {lines} ET".encode("latin-1"))
        page[NameObject("/Contents")] = writer._add_object(stream)
    return _pdf_bytes(writer)


def scanned_pdf(page_count: int) -> bytes:
    """A PDF whose pages have no text layer, like a scan."""
    writer = PdfWriter()
    for _ in range(page_count):
        writer.add_blank_page(612, 792)
    return _pdf_bytes(writer)


def _pdf_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _pdf_bytes(writer: PdfWriter) -> bytes:
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def jpeg(width: int, height: int, *, noise: bool = False, quality: int = 85) -> bytes:
    """A JPEG of this size: plain grey, or random noise, which compresses badly and so
    stands in for a large phone photo."""
    if noise:
        image = Image.frombytes("RGB", (width, height), random.randbytes(width * height * 3))
    else:
        image = Image.new("RGB", (width, height), (200, 200, 200))
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=quality)
    return buffer.getvalue()


# A small photo, inside every limit, so it is sent as it is (RD-4).
JPEG_BYTES = jpeg(400, 300)


# ---------- model replies ----------


def field(name: str, value: Any, quote: str, page: int = 1) -> dict[str, Any]:
    return {"name": name, "value": value, "quote": quote, "page": page}


def extracted(
    document_type: str,
    fields: list[dict[str, Any]] | None = None,
    *,
    blank: bool = False,
    issue_date: str | None = None,
    issuer: str | None = None,
    transcript: list[str] | None = None,
    personal_details: list[str] | None = None,
) -> dict[str, Any]:
    reply: dict[str, Any] = {
        "document_type": document_type,
        "blank": blank,
        "issue_date": issue_date,
        "issuer": issuer,
        "fields": fields or [],
        "personal_details": personal_details or [],
    }
    if transcript is not None:
        reply["transcript"] = [
            {"page": number, "text": text} for number, text in enumerate(transcript, start=1)
        ]
    return reply


# ---------- requests ----------


def seed_document_chunks(
    client: TestClient,
    document_id: uuid.UUID,
    listing_id: uuid.UUID,
    snippets: list[str],
    revision: DocumentRevision | None = None,
) -> None:
    """Seed a small searchable corpus for tests that exercise retrieval or storage."""
    prefix = "Vehicle inspection report / דוח בדיקת רכב | 2026-03-01 | Test Garage Ltd"
    pieces = [
        DocumentPiece(index + 1, index, text, f"{prefix}\n{text}")
        for index, text in enumerate(snippets)
    ]
    state = client.app.state
    with state.sessionmaker() as db:
        store_document(db, state.bedrock, document_id, listing_id, pieces, revision)


def put_card(client: TestClient, listing_id: uuid.UUID, card_text: str) -> dict[str, Any]:
    resp = client.put(f"/internal/v1/chunks/listing-cards/{listing_id}", json={"text": card_text})
    assert resp.status_code == 200, resp.text
    return resp.json()


def search(client: TestClient, **body: Any) -> list[dict[str, Any]]:
    body = {k: str(v) if isinstance(v, uuid.UUID) else v for k, v in body.items()}
    resp = client.post("/internal/v1/retrieval/search", json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()["results"]


def search_cards(client: TestClient, **body: Any) -> list[dict[str, Any]]:
    body["listing_ids"] = [str(i) for i in body["listing_ids"]]
    resp = client.post("/internal/v1/retrieval/listing-cards", json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()["results"]
