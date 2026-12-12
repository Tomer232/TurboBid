"""The quote check (spec 008b QB-5, Q-3): code, not the model, decides which sentences of an
answer stand.

A citation passes only when its source was returned by a tool in this run and its quote is
found word for word in that source's text. Both sides are normalised the same way and no
further: Unicode NFC, every run of whitespace to one space, trimmed. No case folding and no
punctuation or niqqud removal.

A sentence with passing citations still falls when it states a number or a month that its
evidence does not hold (spec 050 package 4): a found quote does not stop the sentence beside
it from giving a different mileage, date or count.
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

# A number written in digits. Thousands separators and the dots and slashes of a date stay in
# one token. Digits right after a Latin letter belong to a name, such as Q3, i30 or MX-5.
NUMBER = re.compile(r"(?<![A-Za-z0-9])(?<![A-Za-z]-)[0-9]+(?:[.,/][0-9]+)*")
DIGIT_RUN = re.compile(r"[0-9]+")
THOUSANDS = re.compile(r"[0-9]{1,3}(?:,[0-9]{3})+")
DATE_SEPARATORS = re.compile(r"[./]")
# Each month's English name and Hebrew spellings; מרס is the other spelling of מרץ.
MONTH_NAMES = [
    ("January", "ינואר"),
    ("February", "פברואר"),
    ("March", "מרץ|מרס"),
    ("April", "אפריל"),
    ("May", "מאי"),
    ("June", "יוני"),
    ("July", "יולי"),
    ("August", "אוגוסט"),
    ("September", "ספטמבר"),
    ("October", "אוקטובר"),
    ("November", "נובמבר"),
    ("December", "דצמבר"),
]
HEBREW_LETTER = "\u05d0-\u05ea"
# A Hebrew month may carry one prefix letter, as in "במרץ".
MONTH_WORDS = [
    (
        number,
        re.compile(rf"\b{english}\b"),
        re.compile(rf"(?<![{HEBREW_LETTER}])[בלמהו]?(?:{hebrew})(?![{HEBREW_LETTER}])"),
    )
    for number, (english, hebrew) in enumerate(MONTH_NAMES, start=1)
]
# The facts that name the car itself. A sentence may name the car, its year included, without
# citing them.
CAR_IDENTITY_FACTS = frozenset({"make", "model", "commercial_name", "year", "trim"})
# Facts and badges are short texts made by fixed templates, so the whole text is evidence for
# the sentence that cites them: a fact's value and its "as of" date. Free text, such as a
# document page or a seller's reply, backs only the words quoted from it.
TEMPLATE_KINDS = frozenset({CitationKind.fact, CitationKind.badge})


@dataclass(frozen=True)
class ProposedCitation:
    source_id: str
    quote: str


@dataclass(frozen=True)
class ProposedSentence:
    text: str
    citations: list[ProposedCitation]


@dataclass(frozen=True)
class CheckedAnswer:
    sentences: list[AnswerSentence]
    # A sentence fell because it states a number or month its evidence does not hold: part of
    # what the model meant to answer is not backed, so the outcome cannot be a full answer.
    dropped_unbacked_numbers: bool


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
) -> CheckedAnswer:
    """Keep sentences with passing citations (QB-5) whose numbers and months those citations
    hold, then prefer stored facts (QB-6a)."""
    facts_by_document: dict[UUID, list[FactIn]] = defaultdict(list)
    for fact in facts:
        if fact.source == FactSource.document and fact.document_id is not None and fact.quote:
            facts_by_document[fact.document_id].append(fact)
    car_identity = [str(f.value) for f in facts if f.name in CAR_IDENTITY_FACTS]

    kept = []
    dropped_unbacked_numbers = False
    for sentence in sentences:
        passing = [
            c
            for c in sentence.citations
            if c.source_id in sources and quote_found(c.quote, sources[c.source_id].text)
        ]
        if not passing or not sentence.text.strip():
            continue
        evidence = [*car_identity, *(evidence_text(sources[c.source_id], c) for c in passing)]
        if not numbers_backed(sentence.text, evidence):
            dropped_unbacked_numbers = True
            continue
        citations = [citation_out(sources[c.source_id], c.quote.strip()) for c in passing]
        citations = prefer_document_facts(citations, facts_by_document)
        kept.append(AnswerSentence(text=sentence.text.strip(), citations=citations))
    return CheckedAnswer(kept, dropped_unbacked_numbers)


def evidence_text(source: Source, citation: ProposedCitation) -> str:
    return source.text if source.kind in TEMPLATE_KINDS else citation.quote


def numbers_backed(sentence: str, evidence: Sequence[str]) -> bool:
    """Every number and month the sentence states appears in its evidence. A number is
    compared as a value, so 123,456 matches 123456 and 01/03/2027 matches 2027-03-01."""
    joined = normalise("\n".join(evidence))
    known = numbers_in(joined)
    for token in NUMBER.findall(sentence):
        is_date = len(DATE_SEPARATORS.findall(token)) >= 2
        if canonical_number(token) not in known and not (
            is_date and all(str(int(run)) in known for run in DIGIT_RUN.findall(token))
        ):
            return False
    for number, english, hebrew in MONTH_WORDS:
        named = english.search(sentence) or hebrew.search(sentence)
        held = english.search(joined) or hebrew.search(joined) or str(number) in known
        if named and not held:
            return False
    return True


def numbers_in(text: str) -> set[str]:
    """Each number token of the text, and each run of digits inside one, as values."""
    tokens = NUMBER.findall(text)
    return {canonical_number(t) for t in tokens} | {
        str(int(run)) for t in tokens for run in DIGIT_RUN.findall(t)
    }


def canonical_number(token: str) -> str:
    if THOUSANDS.fullmatch(token):
        token = token.replace(",", "")
    return str(int(token)) if token.isdigit() else token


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
