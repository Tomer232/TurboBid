"""The quote check (spec 008b QB-5, Q-3): code, not the model, decides which sentences of an
answer stand.

A citation passes only when its source was returned by a tool in this run and its quote is
found word for word in that source's text. Both sides are normalised the same way and no
further: Unicode NFC, every run of whitespace to one space, trimmed. No case folding and no
punctuation or niqqud removal.
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from uuid import UUID

from agent.answer_sources import Source, fact_source
from agent.schemas import AnswerSentence, Citation, CitationKind, FactIn, FactSource

_WHITESPACE = re.compile(r"\s+")


@dataclass(frozen=True)
class ProposedCitation:
    source_id: str
    quote: str


@dataclass(frozen=True)
class ProposedSentence:
    text: str
    citations: list[ProposedCitation]


def normalise(text: str) -> str:
    return _WHITESPACE.sub(" ", unicodedata.normalize("NFC", text)).strip()


def quote_found(quote: str, source_text: str) -> bool:
    """An empty quote proves nothing, so it never passes."""
    needle = normalise(quote)
    return bool(needle) and needle in normalise(source_text)


def checked_sentences(
    sentences: list[ProposedSentence],
    sources: Mapping[str, Source],
    facts: Sequence[FactIn] = (),
) -> list[AnswerSentence]:
    """Keep sentences with passing citations (QB-5), then prefer stored facts (QB-6a)."""
    facts_by_document: dict[UUID, list[FactIn]] = defaultdict(list)
    for fact in facts:
        if fact.source == FactSource.document and fact.document_id is not None and fact.quote:
            facts_by_document[fact.document_id].append(fact)

    kept = []
    for sentence in sentences:
        citations = [
            citation_out(sources[c.source_id], c.quote.strip())
            for c in sentence.citations
            if c.source_id in sources and quote_found(c.quote, sources[c.source_id].text)
        ]
        if citations and sentence.text.strip():
            citations = prefer_document_facts(citations, facts_by_document)
            kept.append(AnswerSentence(text=sentence.text.strip(), citations=citations))
    return kept


def prefer_document_facts(
    citations: list[Citation], facts_by_document: Mapping[UUID, list[FactIn]]
) -> list[Citation]:
    rewritten: list[tuple[Citation, bool]] = []
    replaced_fact_ids: set[str] = set()
    for citation in citations:
        matches = matching_fact_citations(citation, facts_by_document)
        if not matches:
            rewritten.append((citation, False))
        for match in matches:
            if match.source_id not in replaced_fact_ids:
                rewritten.append((match, True))
                replaced_fact_ids.add(match.source_id)

    # The model may also have cited the same fact directly with a different quote.
    return [
        citation
        for citation, is_replacement in rewritten
        if is_replacement or citation.source_id not in replaced_fact_ids
    ]


def matching_fact_citations(
    citation: Citation, facts_by_document: Mapping[UUID, list[FactIn]]
) -> list[Citation]:
    if citation.kind != CitationKind.document or citation.document_id is None:
        return []
    chunk_quote = normalise(citation.quote)
    matches = []
    for fact in facts_by_document.get(citation.document_id, []):
        if fact.quote is None:
            continue
        stored_quote = normalise(fact.quote)
        if stored_quote and (stored_quote in chunk_quote or chunk_quote in stored_quote):
            matches.append(citation_out(fact_source(fact), fact.quote))
    return matches


def citation_out(source: Source, quote: str) -> Citation:
    return Citation(
        source_id=source.id,
        kind=source.kind,
        scope=source.scope,
        quote=quote,
        document_id=source.document_id,
        page=source.page,
    )
