"""065C: `POST /internal/v1/sell/inspect-file`, what one image a seller sends is.

One vision call to the document model (Claude Sonnet, NF-19) says whether the image is a
gallery photo of the car, the vehicle licence, an odometer or another document, and reads
the odometer's total in km and any plate. Code checks every value (DJ-3): a mixed, unclear
or malformed answer is never a gallery photo, and kilometres are kept only when the model
read a total in km with every digit certain, never a trip meter, miles or a past test.

Nothing is stored. The trace and the logs carry the image's type and size and which values
were read, never the image, the plate, the reading or any text from the image.
"""

from __future__ import annotations

import logging
import time
from typing import Any

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import StrictInt, TypeAdapter, ValidationError
from starlette.datastructures import State
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from agent.bedrock import BedrockClient, ModelCall
from agent.document_model import load_prompt
from agent.document_source import file_block
from agent.image_scaling import ImageCannotBeOpened, fit_image
from agent.schemas import FileInspectionOut, FileKind, InspectionReason
from agent.sell import IMAGE_BINARY, IMAGE_TYPES, MAX_OUTPUT_TOKENS, ask_model, plate_digits

log = logging.getLogger("agent.file_inspection")

router = APIRouter(tags=["sell"])

INSPECTION_PROMPT = load_prompt("sell_inspect_file.md")
# listing-service gives up after 12 s (065C C2), so the one model call must end before that.
MODEL_DEADLINE_SECONDS = 10
# The schema allows any integer; the draft keeps a mileage of at most 999,999 km.
MILEAGE_KM = TypeAdapter(StrictInt)
MAX_MILEAGE_KM = 999_999

METER_UNITS = ["km", "miles", "unknown"]
METER_DISPLAYS = ["total", "trip", "unknown"]
# What the model may give as the reason for `uncertain`; the other reasons are code's own.
MODEL_REASONS = [InspectionReason.unclear_image.value, InspectionReason.mixed_content.value]

INSPECTION_REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "kind": {"type": "string", "enum": [kind.value for kind in FileKind]},
        "mixed": {"type": "boolean"},
        "meter_reading": {"type": "integer"},
        "meter_unit": {"type": "string", "enum": METER_UNITS},
        "meter_display": {"type": "string", "enum": METER_DISPLAYS},
        "digits_certain": {"type": "boolean"},
        "plate": {"type": "string"},
        "reason": {"type": "string", "enum": MODEL_REASONS},
    },
    "required": ["kind", "mixed"],
    "additionalProperties": False,
}


@router.post(
    "/sell/inspect-file",
    response_model=FileInspectionOut,
    responses=errors(
        (413, "payload_too_large"),
        (415, "unsupported_image"),
        (422, "validation_error"),
        (422, "unreadable_image"),
        (503, "sell_unavailable"),
    ),
    # The body is the image itself, so it is described here rather than by a parameter.
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {media_type: IMAGE_BINARY for media_type in sorted(IMAGE_TYPES)},
        }
    },
)
async def inspect_file(request: Request) -> FileInspectionOut:
    """What one JPEG or PNG image is, with one vision call and no retry (065C)."""
    media_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if media_type not in IMAGE_TYPES:
        raise ProblemError(415, "unsupported_image", "Send the file as a JPEG or PNG image.")
    image = await request.body()
    # Scaling and the model call block, so they run off the event loop.
    return await run_in_threadpool(inspect_image, image, media_type, request.app.state)


def inspect_image(image: bytes, media_type: str, state: State) -> FileInspectionOut:
    """Scale the image, ask the model once and check its answer."""
    try:
        model_image = fit_image(image, media_type)
    except ImageCannotBeOpened as exc:
        raise ProblemError(
            422, "unreadable_image", "The body is not a readable JPEG or PNG image."
        ) from exc

    shared: BedrockClient = state.bedrock
    # A deadline makes the client try once: a second call would break the one-call budget
    # and the seller's 12 s wait.
    bedrock = shared.for_answer(shared.tracer, time.monotonic() + MODEL_DEADLINE_SECONDS)
    image_summary = {
        "content_type": media_type,
        "bytes": len(image),
        "sent_content_type": model_image.media_type,
        "sent_bytes": len(model_image.data),
    }
    trace = bedrock.tracer.start_trace("sell_inspect_file", input_data=image_summary)
    call = ModelCall(
        model_id=state.document_model_id,
        system=INSPECTION_PROMPT,
        content=[
            file_block("image", model_image.media_type, model_image.data),
            {"type": "text", "text": "Say what this image is."},
        ],
        reply_schema=INSPECTION_REPLY_SCHEMA,
        max_tokens=MAX_OUTPUT_TOKENS,
        effort="low",
        # The reply holds the plate and the reading, so only the image summary is traced.
        trace_content=False,
        trace_input=image_summary,
    )
    reply = ask_model(bedrock, call, trace, "inspect file")

    result = inspection_of_reply(reply.output)
    summary = traceable_result(result)
    bedrock.tracer.end(trace, output=summary)
    log.info("file inspected", extra=summary)
    return result


def inspection_of_reply(output: dict[str, Any] | None) -> FileInspectionOut:
    """The checked answer. A reply that is not a JSON object, or has an unknown kind, is
    uncertain: it can never fall back to the gallery."""
    if output is None:
        return _uncertain(InspectionReason.model_reply_invalid)
    try:
        kind = FileKind(output.get("kind"))
    except ValueError:
        return _uncertain(InspectionReason.model_reply_invalid)
    mixed = output.get("mixed")
    if not isinstance(mixed, bool):
        return _uncertain(InspectionReason.model_reply_invalid)
    plate = plate_digits(output.get("plate"))
    if mixed:
        return _uncertain(InspectionReason.mixed_content, plate)
    if kind == FileKind.uncertain:
        return _uncertain(_model_reason(output.get("reason")), plate)
    if kind == FileKind.gallery and "meter_reading" in output:
        # A photo with a meter reading on it is a meter, not a gallery photo.
        return _uncertain(InspectionReason.mixed_content, plate)
    if kind != FileKind.odometer:
        # A licence or document may show a test's km; that is history, not today's reading.
        return FileInspectionOut(kind=kind, mileage_km=None, plate=plate, reason=None)
    mileage, reason = odometer_total_km(output)
    return FileInspectionOut(kind=kind, mileage_km=mileage, plate=plate, reason=reason)


def odometer_total_km(output: dict[str, Any]) -> tuple[int | None, InspectionReason | None]:
    """DJ-3: the total in km only when every digit is certain; else null and why."""
    if output.get("meter_unit") == "miles":
        return None, InspectionReason.miles
    if output.get("meter_display") == "trip":
        return None, InspectionReason.trip_meter
    certain = (
        output.get("meter_unit") == "km"
        and output.get("meter_display") == "total"
        and output.get("digits_certain") is True
    )
    try:
        reading = MILEAGE_KM.validate_python(output.get("meter_reading"))
    except ValidationError:
        return None, InspectionReason.unclear_image
    if not certain or not 0 <= reading <= MAX_MILEAGE_KM:
        return None, InspectionReason.unclear_image
    return reading, None


def _model_reason(value: Any) -> InspectionReason:
    return InspectionReason(value) if value in MODEL_REASONS else InspectionReason.unclear_image


def _uncertain(reason: InspectionReason, plate: str | None = None) -> FileInspectionOut:
    return FileInspectionOut(kind=FileKind.uncertain, mileage_km=None, plate=plate, reason=reason)


def traceable_result(result: FileInspectionOut) -> dict[str, Any]:
    """The answer without the plate or the reading: which values were read, not what."""
    return {
        "kind": result.kind.value,
        "mileage_read": result.mileage_km is not None,
        "plate_read": result.plate is not None,
        "reason": result.reason.value if result.reason else None,
    }
