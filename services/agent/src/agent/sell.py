"""Sell in chat (spec 024a): the two model calls of the seller's chat.

- `POST /internal/v1/sell/fields`: the draft values a seller's message states (SA-2 to SA-4).
- `POST /internal/v1/sell/plate-photo`: the plate in a photo of a car or a licence (SA-5).

Each is one call to the find model with structured output. The model only ever returns
typed values, each checked here before it is returned (NF-25). Nothing is stored, and no
plate or image byte is written to the logs.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import ValidationError
from starlette.datastructures import State
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from agent.bedrock import BedrockClient, ModelCall, ModelReply, ModelUnavailable
from agent.document_model import load_prompt
from agent.document_source import file_block
from agent.image_scaling import ImageCannotBeOpened, fit_image
from agent.problems import RETRY_AFTER_SECONDS
from agent.schemas import (
    AuctionDuration,
    DroppedFilter,
    PlatePhotoOut,
    PlateSeen,
    SellFields,
    SellFieldsIn,
    SellFieldsOut,
)

log = logging.getLogger("agent.sell")

router = APIRouter(tags=["sell"])

FIELDS_PROMPT = load_prompt("sell_fields.md")
PLATE_PHOTO_PROMPT = load_prompt("sell_plate_photo.md")
# Spec 024 cost line: capped at 1000 tokens as 015, thinking included.
MAX_OUTPUT_TOKENS = 1000
EFFORT = "low"
IMAGE_TYPES = {"image/jpeg", "image/png"}
# L-2: a plate is 7 or 8 digits once dashes and spaces are dropped.
PLATE_SEPARATORS = re.compile(r"[\s-]")
PLATE_DIGITS = re.compile(r"[0-9]{7,8}")

# SA-2: every field is optional. Structured outputs take no numeric bounds, so `SellFields`
# checks them.
FIELDS_REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "plate": {"type": "string"},
        "mileage": {"type": "integer"},
        "starting_price": {"type": "integer"},
        "reserve_price": {"type": "integer"},
        "duration": {"type": "string", "enum": [d.value for d in AuctionDuration]},
        "unsupported_duration": {"type": "boolean"},
        "my_car": {"type": "string"},
    },
    "additionalProperties": False,
}

# SA-5: `plate` is left out when no plate can be read in full.
PLATE_PHOTO_REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "plate": {"type": "string"},
        "seen": {"type": "string", "enum": [s.value for s in PlateSeen]},
    },
    "required": ["seen"],
    "additionalProperties": False,
}

IMAGE_BINARY = {"schema": {"type": "string", "format": "binary"}}


@router.post(
    "/sell/fields",
    response_model=SellFieldsOut,
    response_model_exclude_unset=True,
    responses=errors(
        (422, "validation_error"), (502, "sell_model_invalid"), (503, "sell_unavailable")
    ),
)
def read_sell_fields(body: SellFieldsIn, request: Request) -> SellFieldsOut:
    """The draft values the seller's message states, with one model call (SA-2 to SA-4)."""
    state = request.app.state
    bedrock: BedrockClient = state.bedrock
    # SA-6: one trace per request; no user id reaches Langfuse.
    trace = bedrock.tracer.start_trace(
        "sell_fields", input_data=body.model_dump(mode="json", exclude_unset=True)
    )
    call = ModelCall(
        model_id=state.find_model_id,
        system=FIELDS_PROMPT,
        content=[{"type": "text", "text": fields_prompt_input(body)}],
        reply_schema=FIELDS_REPLY_SCHEMA,
        max_tokens=MAX_OUTPUT_TOKENS,
        effort=EFFORT,
    )
    reply = _ask_model(bedrock, call, trace, "read sell fields")

    result = sell_fields_of_reply(reply.output, {car.ref for car in body.my_cars})
    if result is None:
        bedrock.tracer.end(trace, output=reply.output, error="sell_model_invalid")
        raise ProblemError(502, "sell_model_invalid", "The model's reply was not a JSON object.")
    bedrock.tracer.end(trace, output=result.model_dump(mode="json", exclude_unset=True))
    return result


@router.post(
    "/sell/plate-photo",
    response_model=PlatePhotoOut,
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
async def read_plate_photo(request: Request) -> PlatePhotoOut:
    """The plate in a photo of a car or of the vehicle licence, with one vision call (SA-5)."""
    media_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if media_type not in IMAGE_TYPES:
        raise ProblemError(415, "unsupported_image", "Send the photo as a JPEG or PNG image.")
    image = await request.body()
    # Scaling and the model call block, so they run off the event loop.
    return await run_in_threadpool(read_plate, image, media_type, request.app.state)


def read_plate(image: bytes, media_type: str, state: State) -> PlatePhotoOut:
    """Scale the photo, ask the model and check its answer."""
    try:
        # Scaled the way a document photo is (006b RD-4); the original is not kept.
        model_image = fit_image(image, media_type)
    except ImageCannotBeOpened as exc:
        raise ProblemError(
            422, "unreadable_image", "The body is not a readable JPEG or PNG image."
        ) from exc

    bedrock: BedrockClient = state.bedrock
    # SA-6: the image is traced by its type and size, never its bytes (as 006b).
    trace = bedrock.tracer.start_trace(
        "sell_plate_photo",
        input_data={
            "content_type": media_type,
            "bytes": len(image),
            "sent_content_type": model_image.media_type,
            "sent_bytes": len(model_image.data),
        },
    )
    call = ModelCall(
        model_id=state.find_model_id,
        system=PLATE_PHOTO_PROMPT,
        content=[
            file_block("image", model_image.media_type, model_image.data),
            {"type": "text", "text": "Read the licence plate in this image."},
        ],
        reply_schema=PLATE_PHOTO_REPLY_SCHEMA,
        max_tokens=MAX_OUTPUT_TOKENS,
        effort=EFFORT,
    )
    reply = _ask_model(bedrock, call, trace, "read plate photo")

    result = plate_photo_of_reply(reply.output)
    error = "sell_model_invalid" if reply.output is None else None
    bedrock.tracer.end(trace, output=result.model_dump(mode="json"), error=error)
    return result


def _ask_model(bedrock: BedrockClient, call: ModelCall, trace: Any, name: str) -> ModelReply:
    try:
        return bedrock.ask_json(call, trace, name)
    except (ModelUnavailable, ClientError, BotoCoreError) as exc:
        # SA-7: a Bedrock error that is not retried (a refused request) is unavailable too.
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise ProblemError(
            503,
            "sell_unavailable",
            "Bedrock is throttling or unavailable. Try again later.",
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        ) from exc


def fields_prompt_input(body: SellFieldsIn) -> str:
    """SA-2, SC-1: keep car details and the seller's message in separate tags."""
    cars = [car.model_dump(mode="json", exclude_none=True) for car in body.my_cars]
    lines = [
        f"<asked>{json.dumps([field.value for field in body.asked])}</asked>",
        f"<my_cars>{json.dumps(cars, ensure_ascii=False, separators=(',', ':'))}</my_cars>",
    ]
    if body.current_car is not None:
        details = body.current_car.model_dump_json(exclude_none=True)
        lines.append(f"<current_car>{details}</current_car>")
    lines.append(f"<message>{body.text}</message>")
    return "\n".join(lines)


def sell_fields_of_reply(output: dict[str, Any] | None, refs: set[str]) -> SellFieldsOut | None:
    """SA-4: the reply's values, without any that fails its check. None when the reply is
    not a JSON object."""
    if output is None:
        return None
    kept: dict[str, Any] = {}
    dropped: list[DroppedFilter] = []
    # A null value is the same as an absent one.
    for name, value in ((k, v) for k, v in output.items() if v is not None):
        checked = checked_sell_value(name, value, refs)
        if checked is None:
            # The field only: a dropped plate is still a plate, and plates are not logged.
            log.warning("sell field dropped", extra={"field": name})
            dropped.append(DroppedFilter(field=name, value=value))
        else:
            kept[name] = checked
    return SellFieldsOut(**kept, dropped=dropped)


def checked_sell_value(name: str, value: Any, refs: set[str]) -> Any | None:
    """The value as it is returned, or None when it fails SA-4. A field the reply schema
    does not have fails too: `SellFields` forbids extra fields."""
    if name == "plate":
        return plate_digits(value)
    if name == "my_car":
        return value if isinstance(value, str) and value in refs else None
    try:
        SellFields.model_validate({name: value})
    except ValidationError:
        return None
    return value


def plate_digits(value: Any) -> str | None:
    """L-2: the plate as digits only, or None when it is not 7 or 8 digits."""
    if not isinstance(value, str):
        return None
    digits = PLATE_SEPARATORS.sub("", value)
    return digits if PLATE_DIGITS.fullmatch(digits) else None


def plate_photo_of_reply(output: dict[str, Any] | None) -> PlatePhotoOut:
    """SA-5: the route has no error for a bad reply, so a reply that is not a JSON object
    reads as no plate seen, and a plate that fails L-2 as no plate."""
    if output is None:
        log.warning("plate photo reply invalid")
        return PlatePhotoOut(plate=None, seen=PlateSeen.neither)
    try:
        seen = PlateSeen(output.get("seen"))
    except ValueError:
        seen = PlateSeen.neither
    return PlatePhotoOut(plate=plate_digits(output.get("plate")), seen=seen)
