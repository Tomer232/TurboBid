"""Transcribe a read document's pages and index them (spec 043 TX-1 to TX-5, TC-1, TC-2).

The file goes to the document model in batches of at most four pages, three batches at once.
The raw pages and the private terms are stored as-is; the chunks are built from the guarded
text, so neither the embeddings nor the full-text index ever hold a private term (TC-2). The
trace holds page counts, character counts and flags, never page text (TR-1).
"""

from __future__ import annotations

import io
import logging
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Annotated, Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr, ValidationError
from pypdf import PdfReader, PdfWriter
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from tb_common.openapi import errors
from tb_common.private_text import guard_text

from agent.bedrock import BedrockClient, ModelCall
from agent.chunking import DocumentPiece
from agent.corpus import check_corpus_model, record_corpus_model
from agent.db import DB, lock_for_transaction
from agent.document_model import load_prompt
from agent.document_source import PDF_ERRORS, file_block, has_text_layer, pdf_page_texts
from agent.document_text import listing_private_terms
from agent.image_scaling import ImageCannotBeOpened, fit_image
from agent.models import Chunk, ChunkKind, DocumentChunkState, DocumentText
from agent.problems import EMBEDDING_ERROR_CODES
from agent.schemas import ContentType, TranscribeIn, TranscribeOut
from agent.settings import Settings
from agent.transcript_chunks import transcript_pieces

log = logging.getLogger("agent.transcription")
router = APIRouter(tags=["documents"])

TRANSCRIBE_PROMPT = load_prompt("transcribe.md")
PAGES_PER_BATCH = 4
BATCHES_AT_ONCE = 3
MAX_PAGES = 20  # D-1
MAX_PAGE_CHARACTERS = 15_000
MAX_DOCUMENT_CHARACTERS = 200_000
# A page whose transcript holds less than this share of its text layer is incomplete.
COMPLETE_SHARE = 0.5

REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "pages": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"page": {"type": "integer"}, "text": {"type": "string"}},
                "required": ["page", "text"],
                "additionalProperties": False,
            },
        },
        "private_terms": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["pages", "private_terms"],
    "additionalProperties": False,
}


class PageReply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    page: Annotated[StrictInt, Field(ge=1)]
    text: StrictStr


class BatchReply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pages: list[PageReply]
    private_terms: list[StrictStr]


@dataclass(frozen=True)
class Batch:
    """Pages `first_page` .. `first_page + page_count - 1` of the document, as one file."""

    first_page: int
    page_count: int
    file_block: dict[str, Any]

    @property
    def page_numbers(self) -> range:
        return range(self.first_page, self.first_page + self.page_count)


@dataclass
class BatchResult:
    pages: dict[int, str] = field(default_factory=dict)
    private_terms: set[str] = field(default_factory=set)
    input_tokens: int = 0
    output_tokens: int = 0


@dataclass(frozen=True)
class Transcript:
    pages: dict[int, str]
    flags: dict[int, list[str]]
    private_terms: list[str]
    missing_pages: list[int]
    input_tokens: int
    output_tokens: int

    def pages_with(self, flag: str) -> list[int]:
        return sorted(page for page, flags in self.flags.items() if flag in flags)


@router.post(
    "/documents/transcribe",
    response_model=TranscribeOut,
    responses=errors(
        (404, "object_not_found"),
        (503, "ai_unavailable"),
        (503, "storage_unavailable"),
        *EMBEDDING_ERROR_CODES,
    ),
)
def transcribe_document(body: TranscribeIn, request: Request, db: DB) -> TranscribeOut:
    state = request.app.state
    data = state.file_store.read(body.s3_bucket, body.s3_key)
    bedrock: BedrockClient = state.bedrock
    trace = bedrock.tracer.start_trace(
        "document_transcribe",
        metadata={"listing_id": str(body.listing_id), "document_id": str(body.document_id)},
    )
    try:
        transcriber = Transcriber(bedrock, state.document_model_id, state.settings, trace, body)
        transcript = transcriber.transcribe(document_batches(data, body.content_type))
        chunks = store_transcript(db, bedrock, body, transcript, state.document_model_id)
    except Exception as exc:
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise
    result = TranscribeOut(
        document_id=body.document_id,
        pages=len(transcript.pages),
        chunks=chunks,
        missing_pages=transcript.missing_pages,
        incomplete_pages=transcript.pages_with("incomplete"),
        truncated_pages=transcript.pages_with("truncated"),
        input_tokens=transcript.input_tokens,
        output_tokens=transcript.output_tokens,
    )
    bedrock.tracer.end(trace, output=trace_output(transcript))
    log.info(
        "document transcribed",
        extra={
            "document_id": str(body.document_id),
            "listing_id": str(body.listing_id),
            "pages": result.pages,
            "chunks": chunks,
            "input_tokens": result.input_tokens,
            "output_tokens": result.output_tokens,
        },
    )
    return result


def trace_output(transcript: Transcript) -> dict[str, Any]:
    """TR-1: counts and flags only, never page text or a private term."""
    return {
        "page_count": len(transcript.pages),
        "characters": {str(page): len(text) for page, text in sorted(transcript.pages.items())},
        "flags": {str(page): flags for page, flags in sorted(transcript.flags.items()) if flags},
        "missing_pages": transcript.missing_pages,
    }


# ---------- the file in batches ----------


@dataclass(frozen=True)
class DocumentBatches:
    batches: list[Batch]
    # The PDF's text layer of each page that has a usable one (037a threshold).
    text_layer: dict[int, str]


def document_batches(data: bytes, content_type: ContentType) -> DocumentBatches:
    """TX-2, TX-4: an image is one page; a PDF is split into files of at most four pages,
    and pages after the twentieth are not sent. A file that cannot be opened has none."""
    if content_type in (ContentType.jpeg, ContentType.png):
        try:
            image = fit_image(data, content_type.value)
        except ImageCannotBeOpened:
            return DocumentBatches([], {})
        return DocumentBatches([Batch(1, 1, file_block("image", image.media_type, image.data))], {})
    try:
        pages = list(PdfReader(io.BytesIO(data)).pages)[:MAX_PAGES]
        text_layer = {
            number: text
            for number, text in pdf_page_texts(data).items()
            if number <= MAX_PAGES and has_text_layer(text)
        }
        batches = [
            Batch(start + 1, len(pages[start : start + PAGES_PER_BATCH]), pdf_block(pages, start))
            for start in range(0, len(pages), PAGES_PER_BATCH)
        ]
    except PDF_ERRORS:
        return DocumentBatches([], {})
    return DocumentBatches(batches, text_layer)


def pdf_block(pages: list[Any], start: int) -> dict[str, Any]:
    writer = PdfWriter()
    for page in pages[start : start + PAGES_PER_BATCH]:
        writer.add_page(page)
    buffer = io.BytesIO()
    writer.write(buffer)
    return file_block("document", ContentType.pdf.value, buffer.getvalue())


# ---------- the model calls ----------


class Transcriber:
    def __init__(
        self,
        bedrock: BedrockClient,
        model_id: str,
        settings: Settings,
        trace: Any | None,
        request: TranscribeIn,
    ) -> None:
        self._bedrock = bedrock
        self._model_id = model_id
        self._max_tokens = settings.document_max_output_tokens
        self._effort = settings.document_effort
        self._trace = trace
        self._request = request

    def transcribe(self, document: DocumentBatches) -> Transcript:
        with ThreadPoolExecutor(max_workers=BATCHES_AT_ONCE) as pool:
            results = list(
                pool.map(
                    lambda batch: self.transcribe_batch(batch, document.text_layer),
                    document.batches,
                )
            )
        pages: dict[int, str] = {}
        flags: dict[int, list[str]] = {}
        missing: list[int] = []
        terms: set[str] = set()
        for batch, result in zip(document.batches, results, strict=True):
            terms |= result.private_terms
            for page in batch.page_numbers:
                if page not in result.pages:
                    missing.append(page)
                    continue
                pages[page] = result.pages[page]
                flags[page] = (
                    ["incomplete"]
                    if is_incomplete(result.pages[page], document.text_layer.get(page))
                    else []
                )
        limit_lengths(pages, flags)
        return Transcript(
            pages=pages,
            flags=flags,
            private_terms=sorted(terms),
            missing_pages=missing,
            input_tokens=sum(result.input_tokens for result in results),
            output_tokens=sum(result.output_tokens for result in results),
        )

    def transcribe_batch(self, batch: Batch, text_layer: dict[int, str]) -> BatchResult:
        """TX-3: a reply that misses a page, does not fit the schema or leaves a page
        incomplete is asked once more; each page keeps its longer transcript."""
        result = BatchResult()
        for attempt in ("transcribe", "transcribe (retry)"):
            self.ask(batch, attempt, result)
            if not needs_retry(batch, result, text_layer):
                break
        return result

    def ask(self, batch: Batch, name: str, result: BatchResult) -> None:
        task = f"The attached file holds {batch.page_count} page(s). Transcribe each of them."
        call = ModelCall(
            self._model_id,
            TRANSCRIBE_PROMPT,
            [batch.file_block, {"type": "text", "text": task}],
            REPLY_SCHEMA,
            self._max_tokens,
            self._effort,
            trace_content=False,
            trace_input={
                "system": TRANSCRIBE_PROMPT,
                "task": task,
                "document_id": str(self._request.document_id),
                "document_type": self._request.document_type.value,
                "pages": list(batch.page_numbers),
            },
        )
        reply = self._bedrock.ask_json(call, self._trace, f"{name} pages {batch.first_page}+")
        result.input_tokens += reply.input_tokens
        result.output_tokens += reply.output_tokens
        try:
            parsed = BatchReply.model_validate(reply.output)
        except ValidationError:
            return
        result.private_terms.update(term.strip() for term in parsed.private_terms if term.strip())
        for page in parsed.pages:
            number = batch.first_page + page.page - 1
            if page.page <= batch.page_count and len(page.text) > len(result.pages.get(number, "")):
                result.pages[number] = page.text


def needs_retry(batch: Batch, result: BatchResult, text_layer: dict[int, str]) -> bool:
    return any(
        page not in result.pages or is_incomplete(result.pages[page], text_layer.get(page))
        for page in batch.page_numbers
    )


def is_incomplete(transcript: str, text_layer: str | None) -> bool:
    if text_layer is None:
        return False
    return non_whitespace(transcript) < COMPLETE_SHARE * non_whitespace(text_layer)


def non_whitespace(text: str) -> int:
    return len("".join(text.split()))


def limit_lengths(pages: dict[int, str], flags: dict[int, list[str]]) -> None:
    """TX-4: a page is cut at its last line break before 15,000 characters, and the document
    at 200,000; a cut page is flagged `truncated`."""
    room = MAX_DOCUMENT_CHARACTERS
    for page in sorted(pages):
        limit = min(MAX_PAGE_CHARACTERS, room)
        if len(pages[page]) > limit:
            pages[page] = cut_at_line_break(pages[page], limit)
            flags[page].append("truncated")
        room -= len(pages[page])


def cut_at_line_break(text: str, limit: int) -> str:
    cut = text.rfind("\n", 0, limit + 1)
    return text[:cut] if cut > 0 else text[:limit]


# ---------- storing ----------


def store_transcript(
    db: Session,
    bedrock: BedrockClient,
    request: TranscribeIn,
    transcript: Transcript,
    model_id: str,
) -> int:
    """TX-5: replace the document's text, terms and transcript chunks in one transaction.
    A document removed meanwhile stays removed. Returns the number of chunks stored."""
    with db.begin():
        lock_for_transaction(db, f"document:{request.document_id}")
        removed = db.get(DocumentChunkState, request.document_id)
        if removed is not None and removed.pruned_through_attempt is None:
            return 0
        check_corpus_model(db, bedrock.model)
        save_text(db, request, transcript, model_id)
        db.flush()
        terms = [
            *listing_private_terms(db, request.listing_id),
            *([request.vin] if request.vin else []),
        ]
        guarded = {
            page: guard_text(text, terms, [request.plate])
            for page, text in transcript.pages.items()
        }
        pieces = transcript_pieces(
            guarded, request.document_type, request.issue_date, request.issuer
        )
        replace_chunks(db, bedrock, request, pieces)
        if pieces:
            record_corpus_model(db, bedrock.model)
    return len(pieces)


def save_text(db: Session, request: TranscribeIn, transcript: Transcript, model_id: str) -> None:
    pages = [
        {"page": page, "text": text, "flags": transcript.flags[page]}
        for page, text in sorted(transcript.pages.items())
    ]
    row = db.get(DocumentText, request.document_id)
    if row is None:
        row = DocumentText(
            document_id=request.document_id, listing_id=request.listing_id, reader_terms=[]
        )
        db.add(row)
    row.listing_id = request.listing_id
    row.pages = pages
    row.private_terms = sorted({*row.reader_terms, *transcript.private_terms})
    row.model_id = model_id


def replace_chunks(
    db: Session, bedrock: BedrockClient, request: TranscribeIn, pieces: list[DocumentPiece]
) -> None:
    """Unchanged text keeps its embedding, so transcribing again re-embeds only what changed."""
    old = select(Chunk).where(
        Chunk.document_id == request.document_id, Chunk.kind == ChunkKind.transcript
    )
    vectors = {row.embedded_text: row.embedding for row in db.scalars(old)}
    db.execute(
        delete(Chunk).where(
            Chunk.document_id == request.document_id, Chunk.kind == ChunkKind.transcript
        )
    )
    trace_metadata = {
        "listing_id": str(request.listing_id),
        "document_id": str(request.document_id),
    }
    for piece in pieces:
        if piece.embedded_text not in vectors:
            vectors[piece.embedded_text] = bedrock.embed(piece.embedded_text, trace_metadata).vector
        db.add(
            Chunk(
                id=uuid.uuid4(),
                kind=ChunkKind.transcript,
                listing_id=request.listing_id,
                document_id=request.document_id,
                page=piece.page,
                position=piece.position,
                text=piece.text,
                embedded_text=piece.embedded_text,
                embedding=vectors[piece.embedded_text],
                embedding_model_id=bedrock.model.model_id,
            )
        )
