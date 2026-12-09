"""One structured whole-file reading, with one shared retry for malformed replies (037a)."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr, ValidationError

from agent.bedrock import BedrockClient, ModelCall
from agent.document_fields import exceeds_catalogue_limit, field_kind
from agent.document_source import DocumentSource
from agent.field_validation import ExtractedField
from agent.schemas import DocumentType, ReadMethod

PROMPTS_DIR = Path(__file__).resolve().parent / "prompts"


def load_prompt(relative_path: str) -> str:
    return (PROMPTS_DIR / relative_path).read_text(encoding="utf-8")


EXTRACT_PROMPT = load_prompt("extract.md")
TRANSCRIPT_REQUEST = (
    "Also return the page-by-page transcript, copying every page's text exactly as written "
    "in its original language. Copy each field's quote from its page in the transcript."
)


class ExtractionInvalid(Exception):
    """The document has no schema-valid reading within its retry budget."""


class Reply(BaseModel):
    model_config = ConfigDict(extra="forbid")


PageNumber = Annotated[StrictInt, Field(ge=1)]


class FieldReply(Reply):
    name: StrictStr
    value: StrictStr | StrictInt | StrictBool
    quote: StrictStr
    page: PageNumber


class PageTranscript(Reply):
    page: PageNumber
    text: StrictStr


class Extraction(Reply):
    document_type: DocumentType
    blank: StrictBool
    issue_date: StrictStr | None
    issuer: Annotated[StrictStr, Field(max_length=200)] | None
    fields: list[FieldReply]
    personal_details: list[StrictStr]
    transcript: list[PageTranscript] | None = None

    def extracted_fields(self) -> list[ExtractedField]:
        return [ExtractedField(f.name, f.value, f.quote, f.page) for f in self.fields]

    def transcript_pages(self) -> dict[int, str]:
        return {page.page: page.text for page in self.transcript or []}


def object_schema(properties: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def extraction_schema(read_method: ReadMethod) -> dict[str, Any]:
    # Numeric and length checks belong in code. Structured outputs do not accept them.
    properties: dict[str, Any] = {
        "document_type": {"type": "string", "enum": [kind.value for kind in DocumentType]},
        "blank": {"type": "boolean"},
        "issue_date": {"type": ["string", "null"], "description": "YYYY-MM-DD, or null"},
        "issuer": {"type": ["string", "null"]},
        "personal_details": {"type": "array", "items": {"type": "string"}},
        "fields": {
            "type": "array",
            "items": object_schema(
                {
                    "name": {"type": "string", "description": "Exact catalogue field name"},
                    "value": {"type": ["string", "integer", "boolean"]},
                    "quote": {"type": "string"},
                    "page": {"type": "integer", "description": "From 1"},
                }
            ),
        },
    }
    if read_method == ReadMethod.image:
        properties["transcript"] = {
            "type": "array",
            "items": object_schema({"page": {"type": "integer"}, "text": {"type": "string"}}),
        }
    return object_schema(properties)


def parse_extraction(
    output: dict[str, Any] | None, source: DocumentSource, read_method: ReadMethod
) -> Extraction | None:
    try:
        extraction = Extraction.model_validate(output)
    except ValidationError:
        return None

    if read_method == ReadMethod.image:
        pages = [page.page for page in extraction.transcript or []]
        if sorted(pages) != list(range(1, source.page_count + 1)):
            return None
    elif "transcript" in extraction.model_fields_set:
        return None

    names = [field.name for field in extraction.fields if field_kind(field.name) is not None]
    if len(names) != len(set(names)) or any(exceeds_catalogue_limit(name) for name in names):
        return None
    return extraction


class DocumentModel:
    def __init__(
        self,
        bedrock: BedrockClient,
        model_id: str,
        max_tokens: int,
        effort: str,
        trace: Any | None,
        document_id: uuid.UUID,
    ) -> None:
        self._bedrock = bedrock
        self._model_id = model_id
        self._max_tokens = max_tokens
        self._effort = effort
        self._trace = trace
        self._document_id = document_id
        self._retry_left = True
        self.input_tokens = 0
        self.output_tokens = 0

    def extract(self, source: DocumentSource, read_method: ReadMethod) -> Extraction:
        task = "Read the attached document."
        if read_method == ReadMethod.image:
            task += "\n" + TRANSCRIPT_REQUEST
        call = ModelCall(
            self._model_id,
            EXTRACT_PROMPT,
            [source.file_block, {"type": "text", "text": task}],
            extraction_schema(read_method),
            self._max_tokens,
            self._effort,
            trace_content=False,
            trace_input={
                "system": EXTRACT_PROMPT,
                "task": task,
                "document_id": str(self._document_id),
                "content_type": source.file_block["source"]["media_type"],
                "page_count": source.page_count,
            },
        )
        reply = parse_extraction(self._ask(call, "extract"), source, read_method)
        if reply is None and self._retry_left:
            self._retry_left = False
            reply = parse_extraction(self._ask(call, "extract (retry)"), source, read_method)
        if reply is None:
            raise ExtractionInvalid
        return reply

    def _ask(self, call: ModelCall, name: str) -> dict[str, Any] | None:
        reply = self._bedrock.ask_json(call, self._trace, name)
        self.input_tokens += reply.input_tokens
        self.output_tokens += reply.output_tokens
        return reply.output
