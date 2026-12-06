"""The model calls that read one document: classify (CL-1), then extract the type's fields
(EX-1 to EX-3). The reply is held to a JSON schema with structured outputs (BR-2); a
reply that does not fit is asked for once more, then given up on (EX-5). The prompts live in
`prompts/` (EX-6)."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Any, TypeVar

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr, ValidationError

from agent.bedrock import BedrockClient, ModelCall
from agent.document_fields import CLAIM_NAME, FIELDS, field_kind
from agent.document_source import DocumentSource
from agent.field_validation import ExtractedField
from agent.schemas import DocumentType, ReadMethod

T = TypeVar("T")

PROMPTS_DIR = Path(__file__).resolve().parent / "prompts"


def load_prompt(relative_path: str) -> str:
    return (PROMPTS_DIR / relative_path).read_text(encoding="utf-8")


CLASSIFY_PROMPT = load_prompt("classify.md")
EXTRACT_PROMPT = load_prompt("extract.md")
FIELD_GUIDES = {t: load_prompt(f"fields/{t.value}.md") for t in DocumentType}

TRANSCRIPT_REQUEST = (
    "Also return `transcript`: the full text of every page, page by page, copied exactly as "
    "written, in its original language. Quotes must be copied from this text."
)


class ExtractionInvalid(Exception):
    """The model's reply did not fit the schema twice (EX-5)."""


# ---------- replies as the model must send them ----------


class Reply(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Classification(Reply):
    document_type: DocumentType
    blank: StrictBool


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
    issue_date: StrictStr | None
    # The limit of a chunk's issuer (spec 004), so a reply that fits can always be stored.
    issuer: Annotated[StrictStr, Field(max_length=200)] | None
    fields: list[FieldReply] = Field(default_factory=list)
    summary: StrictStr | None = None
    transcript: list[PageTranscript] | None = None
    # D-13: removed from the page texts before they become chunks; never stored or returned.
    personal_details: list[StrictStr] = Field(default_factory=list)

    def extracted_fields(self) -> list[ExtractedField]:
        return [ExtractedField(f.name, f.value, f.quote, f.page) for f in self.fields]

    def transcript_pages(self) -> dict[int, str]:
        return {page.page: page.text for page in self.transcript or []}


# ---------- reply schemas (structured outputs: no numeric bounds, objects closed) ----------

CLASSIFY_SCHEMA = {
    "type": "object",
    "properties": {
        "document_type": {"type": "string", "enum": [t.value for t in DocumentType]},
        "blank": {"type": "boolean", "description": "True when there is nothing to read"},
    },
    "required": ["document_type", "blank"],
    "additionalProperties": False,
}

NULLABLE_DATE = {"type": ["string", "null"], "description": "YYYY-MM-DD, or null"}


def extraction_schema(document_type: DocumentType, read_method: ReadMethod) -> dict[str, Any]:
    """The reply schema for this type (EX-1): its field names, a transcript for a scan or a
    photo (EX-2), a summary instead of fields for `other` (EX-3), and the personal details
    to remove before the pages become chunks (016 PD-2)."""
    properties: dict[str, Any] = {
        "issue_date": NULLABLE_DATE,
        "issuer": {"type": ["string", "null"]},
        "personal_details": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Exact strings that are a person's name, ID number, address or phone",
        },
    }
    required = ["issue_date", "issuer", "personal_details"]
    if document_type == DocumentType.other:
        properties["summary"] = {"type": "string", "description": "One paragraph"}
        required.append("summary")
    else:
        properties["fields"] = {"type": "array", "items": field_item_schema(document_type)}
        required.append("fields")
    if read_method == ReadMethod.image:
        properties["transcript"] = {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "page": {"type": "integer", "description": "From 1"},
                    "text": {"type": "string"},
                },
                "required": ["page", "text"],
                "additionalProperties": False,
            },
        }
        required.append("transcript")
    return {
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": False,
    }


def field_item_schema(document_type: DocumentType) -> dict[str, Any]:
    names = "|".join(name.replace(".", r"\.") for name in FIELDS[document_type])
    if document_type == DocumentType.claims_report:
        names += "|" + CLAIM_NAME.pattern.removeprefix("^").removesuffix("$")
    return {
        "type": "object",
        "properties": {
            "name": {"type": "string", "pattern": f"^({names})$"},
            "value": {"type": ["string", "integer", "boolean"]},
            "quote": {"type": "string"},
            "page": {"type": "integer", "description": "From 1"},
        },
        "required": ["name", "value", "quote", "page"],
        "additionalProperties": False,
    }


# ---------- checking a reply ----------


def parse_classification(output: dict[str, Any] | None) -> Classification | None:
    try:
        return Classification.model_validate(output)
    except ValidationError:
        return None


def parse_extraction(
    output: dict[str, Any] | None, document_type: DocumentType, read_method: ReadMethod
) -> Extraction | None:
    """The reply, or None when it does not fit the type's schema."""
    try:
        extraction = Extraction.model_validate(output)
    except ValidationError:
        return None
    names = [f.name for f in extraction.fields]
    pages = [p.page for p in extraction.transcript or []]
    fits = (
        all(field_kind(document_type, name) for name in names)
        and len(names) == len(set(names))
        and len(pages) == len(set(pages))
        and (extraction.transcript is not None) == (read_method == ReadMethod.image)
        and (document_type != DocumentType.other or bool(extraction.summary))
        and (document_type == DocumentType.other or extraction.summary is None)
    )
    return extraction if fits else None


# ---------- the calls ----------


class DocumentModel:
    """The model calls of one document. They share one trace (NF-29) and one retry of a
    reply that does not fit (EX-5, NF-17)."""

    def __init__(
        self,
        bedrock: BedrockClient,
        model_id: str,
        max_tokens: int,
        effort: str,
        trace: Any | None,
    ) -> None:
        self._bedrock = bedrock
        self._model_id = model_id
        self._max_tokens = max_tokens
        self._effort = effort
        self._trace = trace
        self._retry_left = True

    def classify(self, source: DocumentSource) -> Classification:
        content = document_content(source, "Classify this document.")
        call = self._call(CLASSIFY_PROMPT, content, CLASSIFY_SCHEMA)
        return self._ask(call, parse_classification, "classify")

    def extract(self, source: DocumentSource, document_type: DocumentType) -> Extraction:
        task = FIELD_GUIDES[document_type]
        if source.read_method == ReadMethod.image:
            task += "\n" + TRANSCRIPT_REQUEST
        call = self._call(
            EXTRACT_PROMPT,
            document_content(source, task),
            extraction_schema(document_type, source.read_method),
        )
        return self._ask(
            call,
            lambda output: parse_extraction(output, document_type, source.read_method),
            f"extract {document_type.value}",
        )

    def _call(
        self, system: str, content: list[dict[str, Any]], reply_schema: dict[str, Any]
    ) -> ModelCall:
        return ModelCall(
            self._model_id, system, content, reply_schema, self._max_tokens, self._effort
        )

    def _ask(
        self, call: ModelCall, parse: Callable[[dict[str, Any] | None], T | None], name: str
    ) -> T:
        parsed = parse(self._bedrock.ask_json(call, self._trace, name).output)
        if parsed is None and self._retry_left:
            self._retry_left = False
            parsed = parse(self._bedrock.ask_json(call, self._trace, f"{name} (retry)").output)
        if parsed is None:
            raise ExtractionInvalid(name)
        return parsed


def document_content(source: DocumentSource, task: str) -> list[dict[str, Any]]:
    """The user message: the file itself, or the page texts inside a delimited block that the
    system prompt declares to be data (NF-25)."""
    if source.file_block is not None:
        return [source.file_block, {"type": "text", "text": task}]
    pages = "\n".join(
        f'<page number="{number}">\n{text}\n</page>' for number, text in source.page_texts.items()
    )
    return [{"type": "text", "text": f"{task}\n\n<document>\n{pages}\n</document>"}]
