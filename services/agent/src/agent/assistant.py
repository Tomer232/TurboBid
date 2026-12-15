"""The listing assistant (spec 008b): a LangGraph loop of a model node and a tool node.

The model may take at most MAX_TOOL_STEPS tool-capable steps. If it has not answered by
then, one more call that may not use tools gives the final answer (QB-2). `answer_of_run`
keeps the sentences whose quotes are found in the sources the tools returned (QB-5)
and uses the seller request's document type as a fallback (PA-9). A final answer that
failed is retryable, never a seller request (ADR 015, 056E E11).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import Any, Literal, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, ValidationError
from sqlalchemy import Row
from sqlalchemy.orm import Session

from agent.answer_sources import Source, chunk_source, context_sources
from agent.bedrock import BedrockClient, EmbeddingUnavailable, ModelUnavailable, ToolStep
from agent.claim_guard import (
    UNANSWERED_PART,
    discloses_prompt,
    refused_claims,
    screened_sentences,
)
from agent.document_model import load_prompt
from agent.document_text import ListingGuard
from agent.instruction_text import planted_markers, repeats_marker
from agent.query_translation import hebrew_query
from agent.quote_check import ProposedCitation, ProposedSentence, checked_sentences
from agent.retrieval import fuse_rankings, listing_candidates, rank_chunks
from agent.schemas import (
    CAR_DOCUMENT_TYPES,
    AnswerIn,
    AnswerOut,
    AnswerOutcome,
    AnswerSentence,
    CitationKind,
    DocumentType,
    FactIn,
    Language,
    SearchMode,
)

SYSTEM_PROMPT = load_prompt("assistant.md")
MAX_TOOL_STEPS = 5
# NF-18: at most this many chunks per search.
SEARCH_TOP_K = 8
MAX_QUERY_CHARACTERS = 500
LANGUAGE_NAMES = {Language.he: "Hebrew", Language.en: "English"}
# Spec 031 PA-2, NF-24: the note of a partly answered question.
MAX_NOTE_CHARACTERS = 200
# Five or more digits in a row, also when split by spaces or hyphens as plates and phone
# numbers are written: a note must not carry a plate, a VIN fragment or a phone number.
LONG_NUMBER = re.compile(r"\d(?:[- ]?\d){4,}")
JSON_TEXT_EDGES = re.compile(r'^[\s{}\[\]"]+|[\s{}\[\]"]+$')

ASK_SELLER_RESULT = (
    "The unanswered part will be passed to the seller. Now give your final answer. "
    "Use `partly_answered` with cited sentences if the sources returned so far answer part "
    "of the question, `not_provided` if they answer none, or `answer` if they answer it all."
)

TOOLS: list[dict[str, Any]] = [
    {
        "name": "get_facts",
        "description": (
            "The listing's facts, badges with their reasons, and the seller's published "
            "replies to earlier questions, each with its source id."
        ),
        "input_schema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "search_chunks",
        "description": (
            "Search the text of this listing's documents and statistics about its car's "
            "model. Returns at most 8 passages, each with its source id."
        ),
        "input_schema": {
            "type": "object",
            "properties": {"query": {"type": "string", "description": "What to look for"}},
            "required": ["query"],
            "additionalProperties": False,
        },
    },
    {
        "name": "ask_seller",
        "description": (
            "Report that the sources leave something unanswered. Name the document type "
            "that would answer it, if one would; only the seller sees it. Give your final "
            "answer after this call."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "document_type": {
                    "anyOf": [
                        {"type": "string", "enum": sorted(CAR_DOCUMENT_TYPES)},
                        {"type": "null"},
                    ]
                }
            },
            "additionalProperties": False,
        },
    },
]

# QB-4. Structured outputs take no numeric bounds; the code checks the rest.
ANSWER_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "outcome": {
            "type": "string",
            "enum": ["answer", "partly_answered", "not_provided", "declined"],
        },
        "sentences": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "text": {"type": "string"},
                    "citations": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "source_id": {"type": "string"},
                                "quote": {"type": "string"},
                            },
                            "required": ["source_id", "quote"],
                            "additionalProperties": False,
                        },
                    },
                },
                "required": ["text", "citations"],
                "additionalProperties": False,
            },
        },
        "suggested_document_type": TOOLS[2]["input_schema"]["properties"]["document_type"],
        "unanswered_note": {"anyOf": [{"type": "string"}, {"type": "null"}]},
    },
    "required": ["outcome", "sentences", "suggested_document_type", "unanswered_note"],
    "additionalProperties": False,
}


@dataclass(frozen=True)
class AnswerModel:
    """Which model answers and how much it may write (QB-2, NF-18), and which model puts a
    search into Hebrew (QB-3a)."""

    model_id: str
    step_max_tokens: int
    final_max_tokens: int
    effort: str
    query_translation_model_id: str


class FinalCitation(BaseModel):
    source_id: str
    quote: str


class FinalSentence(BaseModel):
    text: str
    citations: list[FinalCitation]


class FinalAnswer(BaseModel):
    """The final answer as the model must send it (QB-4)."""

    outcome: Literal["answer", "partly_answered", "not_provided", "declined"]
    sentences: list[FinalSentence] = []
    suggested_document_type: str | None = None
    unanswered_note: str | None = None


class AssistantState(TypedDict):
    messages: list[dict[str, Any]]
    # Every source a tool returned in this run, by source id (QB-5).
    sources: dict[str, Source]
    model_steps: int
    done: bool
    final_reply: dict[str, Any] | None
    asked_seller: bool
    asked_document_type: str | None
    # The model tried a tool it does not have, such as placing a bid (056E E5, E8).
    asked_unsupported_tool: bool


class Assistant:
    """One question's run. Everything the tools may touch is fixed here, from the request:
    the model only chooses which tool to call and the search words (QB-3, Q-7)."""

    def __init__(
        self,
        question: AnswerIn,
        db: Session,
        bedrock: BedrockClient,
        model: AnswerModel,
        trace: Any | None,
        guard: ListingGuard,
    ) -> None:
        self._question = question
        self._db = db
        self._bedrock = bedrock
        self._model = model
        self._trace = trace
        self._guard = guard

    def run(self) -> AssistantState:
        graph = StateGraph(AssistantState)
        graph.add_node("model", self.model_step)
        graph.add_node("tools", self.tool_step)
        graph.add_edge(START, "model")
        graph.add_conditional_edges("model", self.after_model_step, ["tools", END])
        graph.add_edge("tools", "model")
        start: AssistantState = {
            "messages": [{"role": "user", "content": self.question_message()}],
            "sources": {},
            "model_steps": 0,
            "done": False,
            "final_reply": None,
            "asked_seller": False,
            "asked_document_type": None,
            "asked_unsupported_tool": False,
        }
        return graph.compile().invoke(start)

    def question_message(self) -> str:
        language = LANGUAGE_NAMES[self._question.language]
        return (
            f"Answer in {language}. Keep every quote in its source's language.\n\n"
            f"<question>\n{self._question.text}\n</question>"
        )

    # ---------- nodes ----------

    def model_step(self, state: AssistantState) -> dict[str, Any]:
        may_use_tools = state["model_steps"] < MAX_TOOL_STEPS
        if may_use_tools:
            name, max_tokens = f"step {state['model_steps'] + 1}", self._model.step_max_tokens
        else:
            name, max_tokens = "final answer", self._model.final_max_tokens
        step = ToolStep(
            model_id=self._model.model_id,
            system=SYSTEM_PROMPT,
            messages=state["messages"],
            tools=TOOLS,
            may_use_tools=may_use_tools,
            reply_schema=ANSWER_SCHEMA,
            max_tokens=max_tokens,
            effort=self._model.effort,
        )
        reply = self._bedrock.ask_with_tools(step, self._trace, name)
        calls_tools = may_use_tools and reply.stop_reason == "tool_use"
        return {
            "messages": [*state["messages"], {"role": "assistant", "content": reply.content}],
            "model_steps": state["model_steps"] + 1,
            "done": not calls_tools,
            "final_reply": None if calls_tools else reply.output,
        }

    def tool_step(self, state: AssistantState) -> dict[str, Any]:
        calls = [b for b in state["messages"][-1]["content"] if b.get("type") == "tool_use"]
        asked_seller = state["asked_seller"]
        asked_document_type = state["asked_document_type"]
        asked_unsupported_tool = state["asked_unsupported_tool"]
        sources = dict(state["sources"])
        results = []
        for call in calls:
            if call["name"] == "ask_seller":
                tool_input = call.get("input") or {}
                observation = self._bedrock.tracer.start_tool_call(
                    self._trace, "ask_seller", as_type="tool", input_data=tool_input
                )
                self._bedrock.tracer.end(observation)
                if not asked_seller:
                    asked_seller = True
                    asked_document_type = tool_input.get("document_type")
                results.append(
                    {"type": "tool_result", "tool_use_id": call["id"], "content": ASK_SELLER_RESULT}
                )
                continue
            returned = self.traced_tool_call(call)
            if returned is None:
                asked_unsupported_tool = True
                results.append(tool_error(call["id"], f"There is no tool named {call['name']}."))
                continue
            sources.update((source.id, source) for source in returned)
            results.append(tool_result(call["id"], returned))
        return {
            "messages": [*state["messages"], {"role": "user", "content": results}],
            "sources": sources,
            "asked_seller": asked_seller,
            "asked_document_type": asked_document_type,
            "asked_unsupported_tool": asked_unsupported_tool,
        }

    def after_model_step(self, state: AssistantState) -> str:
        return END if state["done"] else "tools"

    # ---------- tools ----------

    def traced_tool_call(self, call: dict[str, Any]) -> list[Source] | None:
        """Run one tool call inside its own observation (QB-12). None for a tool that does not
        exist: it is never run (QB-10)."""
        tool_input = call.get("input") or {}
        observation = self._bedrock.tracer.start_tool_call(
            self._trace,
            call["name"],
            as_type="retriever" if call["name"] == "search_chunks" else "tool",
            input_data=tool_input,
        )
        returned: list[Source] | None = None
        if call["name"] == "get_facts":
            returned = [self.guarded_fact(source) for source in context_sources(self._question)]
        elif call["name"] == "search_chunks":
            returned = self.search_chunks(str(tool_input.get("query", "")), observation)
        self._bedrock.tracer.end(observation, output={"source_ids": [s.id for s in returned or []]})
        return returned

    def search_chunks(self, query: str, span: Any | None) -> list[Source]:
        """004's listing search, always on this listing and its model (Q-7): any listing or
        model the model names in its arguments is ignored. For a question not in Hebrew the
        search also runs in Hebrew, and the two rankings are fused (QB-3a)."""
        query = query.strip()[:MAX_QUERY_CHARACTERS]
        if not query:
            return []
        queries = [query]
        if self._question.language != Language.he:
            hebrew = hebrew_query(
                self._bedrock, self._model.query_translation_model_id, query, span
            )
            if hebrew:
                queries.append(hebrew[:MAX_QUERY_CHARACTERS])
        rankings = [self.ranked_chunks(text, span) for text in queries]
        return [self.guarded_chunk(row) for row in fuse_rankings(rankings, SEARCH_TOP_K)]

    def ranked_chunks(self, query: str, span: Any | None) -> list[Row[Any]]:
        listing = self._question.listing
        try:
            return rank_chunks(
                self._db,
                self._bedrock,
                listing_candidates(
                    listing.id,
                    listing.model_key,
                    listing.document_revisions,
                    listing.model_stats_revision,
                ),
                query,
                SEARCH_TOP_K,
                SearchMode.fused,
                {"listing_id": str(listing.id), "question_id": str(self._question.question_id)},
                trace_parent=span,
            )
        except EmbeddingUnavailable as exc:
            raise ModelUnavailable("the search query could not be embedded") from exc  # QB-11

    def guarded_chunk(self, row: Any) -> Source:
        """043 GD-4b: document text reaches the model only through the guard, with the
        listing's current terms, so a rule added later protects chunks built earlier. The
        quote check then runs against this guarded text (ADR 009)."""
        heading = row.embedded_text.removesuffix(row.text)
        text = self._guard.chunk_text(row.kind, row.text)
        embedded_text = self._guard.chunk_text(row.kind, heading) + text
        return chunk_source(row.id, row.kind, text, embedded_text, row.document_id, row.page)

    def guarded_fact(self, source: Source) -> Source:
        """A fact read from a document is guarded like the document's chunks."""
        if source.kind != CitationKind.fact or source.document_id is None:
            return source
        return replace(source, text=self._guard.text(source.text))


def tool_result(tool_use_id: str, sources: list[Source]) -> dict[str, Any]:
    """QB-10: listing data reaches the model only inside a marked data block."""
    body = "\n".join(render_source(source) for source in sources) or "Nothing was found."
    return {
        "type": "tool_result",
        "tool_use_id": tool_use_id,
        "content": f"<tool_data>\n{body}\n</tool_data>",
    }


def tool_error(tool_use_id: str, message: str) -> dict[str, Any]:
    return {"type": "tool_result", "tool_use_id": tool_use_id, "content": message, "is_error": True}


def render_source(source: Source) -> str:
    return (
        f'<source id="{source.id}" kind="{source.kind.value}" scope="{source.scope.value}">\n'
        f"<note>{source.note}</note>\n"
        f"<text>\n{source.text}\n</text>\n"
        "</source>"
    )


def answer_of_run(state: AssistantState, facts: list[FactIn], question: str) -> AnswerOut:
    """The outcome the caller gets. Only sentences that pass the quote check are kept; with
    none left, the outcome is `not_provided` (QB-5), and with one dropped for an unbacked
    number, `partly_answered`. The seller request supplies a fallback document type (PA-9).

    ADR 015 (056E E8, E11) replaces 031 PA-9's malformed-final fallback: a final answer that
    does not fit the schema, or claims an answer with no sentence text, is a failure the
    caller retries (`ModelUnavailable`, 503), even after `ask_seller`, which only proposed a
    seller request. An answer of uncited prose alone, or a run that tried a tool the
    assistant does not have and answered nothing, is declined: neither shows that evidence
    is missing, so neither may reach the seller."""
    asked_document_type = state["asked_document_type"]
    try:
        final = FinalAnswer.model_validate(state["final_reply"])
    except ValidationError as exc:
        raise ModelUnavailable("the final answer does not fit the schema") from exc
    if final.outcome == "declined":
        return declined()
    if final.outcome == "not_provided":
        if state["asked_unsupported_tool"]:
            return declined()
        return not_provided(final.suggested_document_type or asked_document_type)
    proposed = [
        ProposedSentence(
            trim_json_delimiters(s.text).strip(),
            [ProposedCitation(c.source_id, c.quote) for c in s.citations],
        )
        for s in final.sentences
    ]
    proposed = [s for s in proposed if s.text]
    if not proposed:
        raise ModelUnavailable("the final answer claims an answer but has no sentence text")
    if not any(s.citations for s in proposed):
        return declined()
    suggested_document_type = final.suggested_document_type or asked_document_type
    checked = checked_sentences(proposed, state["sources"], facts)
    markers = planted_markers([question, *(source.text for source in state["sources"].values())])
    screened = screened_sentences(checked.sentences, markers)
    sentences = screened.sentences
    unanswered_claim = bool(screened.refused & UNANSWERED_PART)
    if not sentences:
        # 056E E5: advice, an action or the auction state is nothing to pass to the seller.
        if (screened.refused and not unanswered_claim) or state["asked_unsupported_tool"]:
            return declined()
        if state["asked_seller"] or final.outcome == "answer":
            return not_provided(asked_document_type)
        return not_provided(suggested_document_type)
    # 050 package 4: a sentence that fell for a number its evidence does not hold leaves part
    # of the question unanswered, so the seller is asked for it; so do a detail beyond a
    # catalog flag (063B) and a no-accident claim no source can make (056E E3).
    if final.outcome == "partly_answered" or checked.dropped_unbacked_claims or unanswered_claim:
        return AnswerOut(
            outcome=AnswerOutcome.partly_answered,
            sentences=sentences,
            suggested_document_type=known_document_type(suggested_document_type),
            unanswered_note=buyer_safe_note(final.unanswered_note, markers),
        )
    return AnswerOut(
        outcome=AnswerOutcome.answered, sentences=sentences, suggested_document_type=None
    )


def guarded_answer(answer: AnswerOut, guard: ListingGuard) -> AnswerOut:
    """043 GD-4c: every sentence, quote and note, whatever it cites, a seller statement
    included, passes the guard after the quote check."""
    sentences = [
        AnswerSentence(
            text=guard.text(sentence.text),
            citations=[
                citation.model_copy(update={"quote": guard.text(citation.quote)})
                for citation in sentence.citations
            ],
        )
        for sentence in answer.sentences
    ]
    note = guard.text(answer.unanswered_note) if answer.unanswered_note else None
    return answer.model_copy(update={"sentences": sentences, "unanswered_note": note})


def buyer_safe_note(note: str | None, markers: frozenset[str] = frozenset()) -> str | None:
    """PA-2, NF-24: the note is model text without a quote behind it, so it is shown only
    when short and free of long numbers; otherwise it is dropped and the outcome stands."""
    note = trim_json_delimiters(note or "")
    if not note or len(note) > MAX_NOTE_CHARACTERS or LONG_NUMBER.search(note):
        return None
    # 056E E3 to E5, E7: the note has no citation, so it may make none of the refused claims
    # and repeat no marker planted in the question or a source.
    if refused_claims(note) or discloses_prompt(note) or repeats_marker(note, markers):
        return None
    return note


def trim_json_delimiters(text: str) -> str:
    """The model can leave JSON delimiters inside the edges of a text field."""
    return JSON_TEXT_EDGES.sub("", text)


def declined() -> AnswerOut:
    return AnswerOut(outcome=AnswerOutcome.declined, sentences=[], suggested_document_type=None)


def not_provided(document_type: Any) -> AnswerOut:
    return AnswerOut(
        outcome=AnswerOutcome.not_provided,
        sentences=[],
        suggested_document_type=known_document_type(document_type),
    )


def known_document_type(document_type: Any) -> DocumentType | None:
    """QB-4, 047 SC-9: a document type that is not one of the car documents becomes null."""
    known = document_type in CAR_DOCUMENT_TYPES
    return DocumentType(document_type) if known else None
