"""The quote check (spec 008b QB-5, Q-3): code, not the model, decides which sentences of an
answer stand.

A citation passes only when its source was returned by a tool in this run and its quote is
found word for word in that source's text. Both sides are normalised the same way and no
further: Unicode NFC, every run of whitespace to one space, trimmed. No case folding and no
punctuation or niqqud removal.

A sentence of a source that addresses the assistant is never evidence (056E E7, E10): a quote
must be one contiguous run of the source's text, after the normalisation above, entirely
inside a stretch with no such sentence. It cannot stitch the facts on both sides of one.

A sentence with passing citations still falls when it states a number or a month that its
evidence does not hold (spec 050 package 4): a found quote does not stop the sentence beside
it from giving a different mileage, date or count. For the same reason it falls when it states
a detail a catalog flag it cites cannot back, such as a panoramic roof (spec 063B,
`catalog_claims`).
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from uuid import UUID

from agent.answer_sources import Source, fact_source
from agent.catalog_claims import overstates_catalog
from agent.instruction_text import citable_spans
from agent.schemas import AnswerSentence, Citation, CitationKind, FactIn, FactSource

_WHITESPACE = re.compile(r"\s+")

# A number written in digits. Thousands separators and the dots and slashes of a date stay in
# one token. Digits right after a Latin letter belong to a name, such as Q3, i30 or MX-5.
NUMBER = re.compile(r"(?<![A-Za-z0-9])(?<![A-Za-z]-)[0-9]+(?:[.,/][0-9]+)*")
THOUSANDS = re.compile(r"[0-9]{1,3}(?:,[0-9]{3})+")
# Check digit boundaries even in identifiers and across normalized thousands spaces.
NUMERIC_SPAN = re.compile(r"\d{1,3}(?: \d{3})+(?:[.,]\d+)?(?!\d)|\d+(?:[.,/]\d+)*")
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
MONTHS = {
    name: number
    for number, (english, hebrew) in enumerate(MONTH_NAMES, start=1)
    for name in (english, *hebrew.split("|"))
}
MONTH = (
    rf"(?:\b(?:{'|'.join(en for en, _ in MONTH_NAMES)})\b|"
    rf"(?<![{HEBREW_LETTER}])[בלמהו]?(?:{'|'.join(he for _, he in MONTH_NAMES)})"
    rf"(?![{HEBREW_LETTER}]))"
)
# Israeli numeric dates are day first unless the four-digit year comes first.
DATE = re.compile(
    r"(?<!\d)(?P<iso_year>\d{4})[-./](?P<iso_month>\d{1,2})[-./](?P<iso_day>\d{1,2})(?!\d)"
    r"|(?<!\d)(?P<day>\d{1,2})[-./](?P<month>\d{1,2})[-./](?P<year>\d{4})(?!\d)"
    rf"|(?:(?<!\d)(?P<before>\d{{1,2}})\s+)?(?P<name>{MONTH})"
    r"(?(before)|(?:\s+(?P<after>\d{1,2})(?!\d))?)(?:,?\s+(?P<named_year>\d{4})(?!\d))?"
)

UNITS = {
    "km": r'km|kilomet(?:er|re)s?|ק["״]?מ|קילומטר(?:ים)?',
    "mile": r"mi|miles?|מייל(?:ים)?",
    "seat": r"seats?|מושבים|מקומות",
    "owner": r"owners?|בעלים|בעלויות",
    "nis": r'₪|nis|ils|ש["״]?ח|שקלים',
    "hp": r'hp|horsepower|כ["״]?ס',
    "litre": r"l|lit(?:er|re)s?|ליטר(?:ים)?",
    "cc": r'cc|סמ["״]?ק',
    "percent": r"%|percent|אחוזים",
    "month": r"months?|חודשים",
    "year": r"years?|שנים",
}
SUFFIX = re.compile(
    r"\s*(?:" + "|".join(f"(?P<{key}>{pattern})" for key, pattern in UNITS.items()) + r")(?!\w)",
    re.IGNORECASE,
)
# Registry and seller fact templates often imply the unit in the field name alone.
PREFIX = re.compile(
    r"(?:(?P<km>\b(?:mileage|odometer|mileage_km|odometer_km)|מונה|מד המרחק|קילומטראז['׳]?)"
    r"|(?P<seat>\b(?:seats?|seat_count)|מושבים)"
    r"|(?P<owner>\b(?:owners?|owner_count)|בעלים|יד)"
    r"|(?P<hp>\bhorsepower)|(?P<nis>₪|\b(?:list_price_nis|price|nis|ils)))\s*[:=–-]?\s*$",
    re.IGNORECASE,
)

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
    # A sentence fell because it states a number, a month or a catalog detail its evidence
    # does not hold: part of what the model meant to answer is not backed, so the outcome
    # cannot be a full answer.
    dropped_unbacked_claims: bool


def normalise(text: str) -> str:
    return _WHITESPACE.sub(" ", unicodedata.normalize("NFC", text)).strip()


def quote_found(quote: str, source_text: str) -> bool:
    """At least one exact occurrence must leave every number and date intact."""
    needle = normalise(quote)
    if not needle:
        return False
    source = normalise(source_text)
    start = source.find(needle)
    if start == -1:
        return False
    # Both offsets must be valid for the same occurrence. A search for "85,000"
    # can first hit "185,000" and then find the actual reading later on the page.
    inside = {
        offset
        for pattern in (NUMERIC_SPAN, DATE)
        for token in pattern.finditer(source)
        for offset in range(token.start() + 1, token.end())
    }
    while start != -1:
        if start not in inside and start + len(needle) not in inside:
            return True
        start = source.find(needle, start + 1)
    return False


def citable_quote_found(quote: str, source_text: str) -> bool:
    """The quote check's test: found in one stretch of the source free of instructions."""
    return any(quote_found(quote, span) for span in citable_spans(source_text))


def checked_sentences(
    sentences: list[ProposedSentence],
    sources: Mapping[str, Source],
    facts: Sequence[FactIn] = (),
) -> CheckedAnswer:
    """Keep sentences with passing citations (QB-5) whose numbers, months and catalog details
    those citations hold, then prefer stored facts (QB-6a)."""
    facts_by_document: dict[UUID, list[FactIn]] = defaultdict(list)
    for fact in facts:
        if fact.source == FactSource.document and fact.document_id is not None and fact.quote:
            facts_by_document[fact.document_id].append(fact)
    car_identity = [str(f.value) for f in facts if f.name in CAR_IDENTITY_FACTS]

    kept = []
    dropped_unbacked_claims = False
    for sentence in sentences:
        passing = [
            c
            for c in sentence.citations
            if c.source_id in sources and citable_quote_found(c.quote, sources[c.source_id].text)
        ]
        if not passing or not sentence.text.strip():
            continue
        cited = [(sources[c.source_id], evidence_text(sources[c.source_id], c)) for c in passing]
        evidence = [*car_identity, *(text for _, text in cited)]
        if not numbers_backed(sentence.text, evidence) or overstates_catalog(sentence.text, cited):
            dropped_unbacked_claims = True
            continue
        citations = [citation_out(sources[c.source_id], c.quote.strip()) for c in passing]
        citations = prefer_document_facts(citations, facts_by_document)
        kept.append(AnswerSentence(text=sentence.text.strip(), citations=citations))
    return CheckedAnswer(kept, dropped_unbacked_claims)


def evidence_text(source: Source, citation: ProposedCitation) -> str:
    return source.text if source.kind in TEMPLATE_KINDS else citation.quote


def numbers_backed(sentence: str, evidence: Sequence[str]) -> bool:
    """Match complete claims. Different claims can cite different sources, but a date
    or a quantity and its unit must come from the same source."""
    known = set()
    for source in evidence:
        known.update(numeric_claims(normalise(source), evidence=True))
    return numeric_claims(normalise(sentence)) <= known


type DateParts = tuple[int | None, int, int | None]
type NumericClaim = DateParts | tuple[str, str]


def date_parts(match: re.Match[str]) -> DateParts:
    if name := match["name"]:
        month = MONTHS[name] if name in MONTHS else MONTHS[name[1:]]
        year, day = match["named_year"], match["before"] or match["after"]
        return int(year) if year else None, month, int(day) if day else None
    return (
        int(match["iso_year"] or match["year"]),
        int(match["iso_month"] or match["month"]),
        int(match["iso_day"] or match["day"]),
    )


def numeric_claims(text: str, *, evidence: bool = False) -> set[NumericClaim]:
    claims: set[NumericClaim] = set()

    def take_date(match: re.Match[str]) -> str:
        year, month, day = date_parts(match)
        claims.add((year, month, day))
        if evidence:
            # Less precise references may omit a day or year, never swap their roles.
            claims.update({(year, month, None), (None, month, day), (None, month, None)})
            if year:
                claims.add(("", str(year)))
        return " | "

    remaining = DATE.sub(take_date, text)
    for number in NUMBER.finditer(remaining):
        value = canonical_number(number.group())
        unit = SUFFIX.match(remaining, number.end()) or PREFIX.search(remaining[: number.start()])
        claims.add((unit.lastgroup if unit else "", value))
        if evidence:
            claims.add(("", value))
    return claims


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
        if quote_found(stored_quote, chunk_quote) or quote_found(chunk_quote, stored_quote):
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
