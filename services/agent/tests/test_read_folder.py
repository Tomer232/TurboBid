"""The smoke script's file walking (spec 006b, section 4). Bedrock is a fake: this test never
runs the script against real Bedrock."""

from __future__ import annotations

import json
import uuid
from itertools import count

import pytest
from agent.bedrock import BedrockClient, EmbeddingModel
from agent.read_folder import bedrock_reader, document_files, read_folder
from agent.schemas import ContentType, DocumentReading
from agent.settings import Settings
from agent.tracing import Tracer
from agent_testkit import (
    AWS_REGION,
    DOCUMENT_MODEL_ID,
    JPEG_BYTES,
    FakeBedrockRuntime,
    extracted,
)

pytestmark = pytest.mark.nodb


def make_folder(tmp_path):
    (tmp_path / "b-invoice.PDF").write_bytes(b"%PDF-1.4 invoice")
    (tmp_path / "a-odometer.jpg").write_bytes(JPEG_BYTES)
    (tmp_path / "c-licence.png").write_bytes(b"\x89PNG licence")
    (tmp_path / "notes.txt").write_text("not a document")
    (tmp_path / "scans.pdf").mkdir()
    return tmp_path


def test_smoke_script_reads_only_documents_in_name_order(tmp_path):
    """The folder's PDF, JPG and PNG files are read in name order; anything else is skipped."""
    files = document_files(make_folder(tmp_path))
    assert [(p.name, t) for p, t in files] == [
        ("a-odometer.jpg", ContentType.jpeg),
        ("b-invoice.PDF", ContentType.pdf),
        ("c-licence.png", ContentType.png),
    ]


def test_smoke_script_prints_each_reading_with_its_timing(tmp_path):
    """NF-12: one line per document with the seconds its reading took."""
    seen: list[tuple[bytes, ContentType]] = []

    def fake_read(data: bytes, content_type: ContentType) -> tuple[DocumentReading, int, int]:
        seen.append((data, content_type))
        reading = DocumentReading(
            document_id=uuid.UUID(int=len(seen)),
            outcome="read",
            document_type="other",
            read_method="image",
        )
        return reading, 1200, 300

    ticks = count(step=1.5)
    lines = read_folder(make_folder(tmp_path), fake_read, clock=lambda: next(ticks))

    assert [line.split("\t")[:2] for line in lines] == [
        ["a-odometer.jpg", "1.5s"],
        ["b-invoice.PDF", "1.5s"],
        ["c-licence.png", "1.5s"],
    ]
    assert lines[0].split("\t")[2:4] == ["input_tokens=1200", "output_tokens=300"]
    assert json.loads(lines[0].split("\t")[4])["outcome"] == "read"
    assert seen[0] == (JPEG_BYTES, ContentType.jpeg)


def test_smoke_script_reader_uses_the_document_model(tmp_path):
    """The script's reader runs the same reading as the route, on the configured model."""
    runtime = FakeBedrockRuntime()
    runtime.replies = [extracted("other", transcript=["x"])]
    bedrock = BedrockClient(runtime, Tracer(None), EmbeddingModel("embed", 1024))
    settings = Settings(
        database_url="unused", aws_region=AWS_REGION, document_model_id=DOCUMENT_MODEL_ID
    )

    reading, input_tokens, output_tokens = bedrock_reader(bedrock, settings, None)(
        JPEG_BYTES, ContentType.jpeg
    )

    assert (reading.outcome, reading.summary) == ("read", None)
    assert (input_tokens, output_tokens) == (1200, 300)
    assert [c["modelId"] for c in runtime.message_calls] == [DOCUMENT_MODEL_ID]
