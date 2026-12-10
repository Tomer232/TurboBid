"""Smoke test on real Bedrock (spec 006b): `python -m agent.read_folder <folder> [--plate N]`.

Reads every PDF, JPG and PNG in the folder with the configured DOCUMENT_MODEL_ID and prints
each reading and how long it took (NF-12). It costs model calls: run it by hand only, with
Tomer's yes, never from tests or CI. Nothing is stored. The folder holds real documents and
is never committed.
"""

from __future__ import annotations

import argparse
import sys
import time
import uuid
from collections.abc import Callable
from pathlib import Path

from agent.bedrock import BedrockClient, EmbeddingModel, bedrock_runtime_client
from agent.document_model import DocumentModel
from agent.document_reading import read_file, reading_trace_output, today_utc
from agent.schemas import ContentType, DocumentReading
from agent.settings import Settings, required
from agent.tracing import tracer_from_settings

CONTENT_TYPES = {
    ".pdf": ContentType.pdf,
    ".jpg": ContentType.jpeg,
    ".jpeg": ContentType.jpeg,
    ".png": ContentType.png,
}

ReadOne = Callable[[bytes, ContentType], tuple[DocumentReading, int, int]]


def document_files(folder: Path) -> list[tuple[Path, ContentType]]:
    """The folder's documents in name order; other files are skipped."""
    return [
        (path, CONTENT_TYPES[path.suffix.lower()])
        for path in sorted(folder.iterdir())
        if path.is_file() and path.suffix.lower() in CONTENT_TYPES
    ]


def read_folder(
    folder: Path, read_one: ReadOne, clock: Callable[[], float] = time.perf_counter
) -> list[str]:
    """One report line per document: the file, the seconds it took and the reading."""
    lines = []
    for path, content_type in document_files(folder):
        started = clock()
        reading, input_tokens, output_tokens = read_one(path.read_bytes(), content_type)
        seconds = clock() - started
        lines.append(
            f"{path.name}\t{seconds:.1f}s\tinput_tokens={input_tokens}\t"
            f"output_tokens={output_tokens}\t{reading.model_dump_json()}"
        )
    return lines


def bedrock_reader(bedrock: BedrockClient, settings: Settings, plate: str | None) -> ReadOne:
    model_id = required(settings.document_model_id, "DOCUMENT_MODEL_ID")

    def read_one(data: bytes, content_type: ContentType) -> tuple[DocumentReading, int, int]:
        document_id = uuid.uuid4()
        trace = bedrock.tracer.start_trace(
            "document_read_smoke", metadata={"document_id": str(document_id)}
        )
        model = DocumentModel(
            bedrock,
            model_id,
            settings.document_max_output_tokens,
            settings.document_effort,
            trace,
            document_id,
        )
        try:
            reading, personal_details = read_file(
                data, content_type, document_id, plate, model, today_utc()
            )
        except Exception as exc:
            bedrock.tracer.end(trace, error=type(exc).__name__)
            raise
        bedrock.tracer.end(trace, output=reading_trace_output(reading, personal_details, plate))
        return reading, model.input_tokens, model.output_tokens

    return read_one


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m agent.read_folder")
    parser.add_argument("folder", type=Path)
    parser.add_argument("--plate", help="the listing's plate, digits only, for VA-3")
    args = parser.parse_args(argv)
    settings = Settings.from_env()
    bedrock = BedrockClient(
        bedrock_runtime_client(required(settings.aws_region, "AWS_REGION")),
        tracer_from_settings(settings),
        EmbeddingModel(settings.embedding_model_id, settings.embedding_dimension),
    )
    for line in read_folder(args.folder, bedrock_reader(bedrock, settings, args.plate)):
        print(line)
    bedrock.tracer.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
