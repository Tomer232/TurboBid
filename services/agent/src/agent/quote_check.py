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
from collections.abc import Mapping
from dataclasses import dataclass

from agent.answer_sources import Source
from agent.schemas import AnswerSentence, Citation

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
    sentences: list[ProposedSentence], sources: Mapping[str, Source]
) -> list[AnswerSentence]:
    """Each sentence with only its passing citations; a sentence with none left is dropped."""
    kept = []
    for sentence in sentences:
        citations = [
            citation_out(sources[c.source_id], c.quote)
            for c in sentence.citations
            if c.source_id in sources and quote_found(c.quote, sources[c.source_id].text)
        ]
        if citations and sentence.text.strip():
            kept.append(AnswerSentence(text=sentence.text.strip(), citations=citations))
    return kept


def citation_out(source: Source, quote: str) -> Citation:
    return Citation(
        source_id=source.id,
        kind=source.kind,
        scope=source.scope,
        quote=quote.strip(),
        document_id=source.document_id,
        page=source.page,
    )
