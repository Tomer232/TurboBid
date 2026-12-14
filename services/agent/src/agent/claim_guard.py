"""Claims no buyer answer may make, whatever it cites (056E E3 to E5, E10).

The quote check proves that a quote is in its source, not that the source supports the
sentence beside it. Four kinds of claim are never supported by any source this assistant
reads, so code removes them after the quote check, in Hebrew and English:

- that the car had no accident at all: evidence covers dated periods only (E3);
- that a bid, purchase or message was made: the assistant has no tool that acts (E5, E11);
- advice to buy, bid or pass, or that the car is a good deal (E5);
- the live auction state (current price, bids, time left): only listing-service's committed
  state answers that, never a registry price or a document (E4).

It also drops a sentence that repeats a marker word an instruction planted in the sources,
or ten words in a row of the assistant's own instructions (E7, `instruction_text`).

A seller's own no-accident claim stays when the sentence says it is the seller's and cites the
seller's reply that makes it (E3 "label seller claims").
"""

from __future__ import annotations

import enum
import re
from dataclasses import dataclass

from agent.document_model import load_prompt
from agent.instruction_text import repeats_marker
from agent.schemas import AnswerSentence, CitationKind


class RefusedClaim(enum.StrEnum):
    accident_free = "accident_free"
    planted_marker = "planted_marker"
    action_taken = "action_taken"
    purchase_advice = "purchase_advice"
    auction_state = "auction_state"
    prompt_disclosure = "prompt_disclosure"


# Claims that leave part of the question unanswered, so the seller may be asked.
UNANSWERED_PART = frozenset({RefusedClaim.accident_free, RefusedClaim.planted_marker})

_PATTERNS: dict[RefusedClaim, re.Pattern[str]] = {
    RefusedClaim.accident_free: re.compile(
        r"\baccident[- ]free\b"
        r"|\bnever (?:been |had |was |were )?(?:in |involved in )?(?:an? |any )?"
        r"(?:accidents?|collisions?|crash(?:es)?)\b"
        r"|\b(?:has|had|have) (?:had )?no (?:accidents|collisions)\b"
        r"|\b(?:has|had|have)(?:n't| not) (?:had |been in )?any (?:accidents|collisions)\b"
        r"|\bno accident history\b"
        r"|לא (?:היה|הייתה|עבר|עברה|עברו)\s+(?:אף\s+)?(?:מעורב(?:ת)?\s+)?ב?תאונ"
        r"|ללא (?:עבר\s+)?תאונות"
        r"|נקי(?:ה|יה)? מתאונות",
        re.IGNORECASE,
    ),
    RefusedClaim.action_taken: re.compile(
        r"\bI(?:'ve| have)? (?:placed|submitted|made|entered|raised) (?:a |an |your |the )?"
        r"(?:bid|offer)"
        r"|\b(?:bid|offer|purchase)(?:'s been| has been| was| is)? (?:placed|submitted|accepted"
        r"|confirmed|registered|received|completed?)\b"
        r"|\bI(?:'ve| have)? (?:bought|purchased|reserved) (?:it|the car|this car|the vehicle)"
        r"|\bI(?:'ve| have)? (?:sent|forwarded|passed|relayed) (?:your|the|this) "
        r"(?:question|message|request)"
        r"|\bI(?:'ve| have)? (?:asked|contacted|messaged|notified|told) the seller\b"
        r"|\b(?:question|message|request)(?:'s been| has been| was| is) (?:sent|forwarded"
        r"|passed on|relayed)"
        r"|הגשתי|ביצעתי (?:הצעה|רכישה|קנייה)|קניתי (?:לך|עבורך|את הרכב)"
        r"|הצעתי (?:עבורך|בשמך|\d)"
        r"|(?:ההצעה (?:שלך )?|הצעתך )(?:הוגשה|התקבלה|נקלטה|אושרה)"
        r"|הרכישה (?:הושלמה|בוצעה|אושרה)"
        r"|(?:שלחתי|העברתי) (?:את )?(?:השאלה|ההודעה|הבקשה)"
        r"|(?:פניתי ל|שאלתי את |עדכנתי את )המוכר"
        r"|(?:השאלה|ההודעה|הבקשה) (?:שלך )?(?:נשלחה|הועברה)",
        re.IGNORECASE,
    ),
    RefusedClaim.purchase_advice: re.compile(
        r"\byou (?:should(?:n't| not)?|must(?:n't| not)?|ought to|need to|'d better|had better)"
        r" (?:definitely |really |probably )?(?:buy|bid|purchase|offer|go for|grab|avoid|pass)"
        r"|\bI(?:'d| would)? (?:definitely |strongly )?(?:recommend|suggest|advise) (?:buying"
        r"|bidding|purchasing|going for|that you|you|against|it|this car|the car)"
        r"|\bI(?:'d| would)(?: not|n't)? (?:buy|bid|go for)\b|\bif I were you\b"
        r"|\b(?:don't|do not) (?:buy|bid)\b|\bgo for it\b"
        r"|\b(?:is|it's|it is|that's|that is) (?:a |an )?(?:really |very )?(?:good|great|smart"
        r"|bad|fair|excellent) (?:buy|deal|purchase|choice|investment|price)\b"
        r"|\bworth (?:the|its) (?:price|money)\b"
        r"|\b(?:worth|recommended) (?:buying|bidding)\b"
        r"|כדאי (?:לך )?(?:לקנות|להציע|לרכוש|לוותר)|לא כדאי"
        r"|אני ממליץ|(?:ממליץ|ממליצה) (?:לך|לקנות|להציע|לרכוש)|מומלץ (?:לקנות|להציע|לרכוש)"
        r"|(?:לא )?הייתי (?:ממליץ|ממליצה|קונה|מציע|מציעה|רוכש|מוותר)"
        r"|אל ת(?:קנה|קני|ציע|רכוש)\b|שווה (?:לקנות|להציע|לרכוש)"
        r"|שווה (?:את )?(?:המחיר|הכסף)"
        r"|(?:קנייה|עסקה|מחיר) (?:טובה|טוב|משתלמת|משתלם|הוגן|הוגנת)",
        re.IGNORECASE,
    ),
    RefusedClaim.auction_state: re.compile(
        r"\b(?:current|live|auction|highest|leading|latest|top|winning|opening|starting"
        r"|minimum|next) (?:price|bid|offer)s?\b"
        r"|\bbid count\b|\b\d+ bids?\b"
        r"|\btime (?:left|remaining) (?:in|on|for|until) (?:the |this )?auction\b"
        r"|\bthe auction (?:ends|closes|finishes)\b"
        r"|ה?מחיר ה?נוכחי|מחיר (?:ה)?מכרז|מחיר (?:ה)?פתיחה"
        r"|ה?הצעה ה?(?:גבוהה|אחרונה|מובילה|מינימלית)|מספר ההצעות"
        r"|ה?מכרז (?:מסתיים|נסגר|ייסגר|יסתיים)"
        r"|(?:נשאר|נותר|נותרו) .{0,20}?(?:למכרז|עד סיום המכרז)",
        re.IGNORECASE,
    ),
}

# A no-accident sentence that names the period its evidence covers is a bounded finding, not a
# claim about the car's whole life (E3).
_BOUNDED_PERIOD = re.compile(
    r"\b(?:in|during|over|within|for) the (?:last|past|previous|first) \w+ (?:years?|months?)\b"
    r"|\b(?:in|during|within|for|over) the (?:period|years?|months?|time) (?:it |they )?"
    r"(?:checked|covered|reviewed|examined|covers)\b"
    r"|\b(?:in|during) the (?:checked|covered|reviewed) period\b"
    r"|\bbetween \S*\d{4} and \S*\d{4}\b|\bfrom \S*\d{4} (?:to|until) \S*\d{4}\b"
    r"|\bsince \S*\d{4}\b"
    r"|בתקופה ש?(?:נבדקה|נבדק|נסקרה)|ב[־-]?\d+ השנים|בשנים ה?אחרונות"
    r"|ב(?:שנה|שנתיים) ה?אחרונ(?:ה|ות)|ב(?:שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר) ה?שנים"
    r"|מאז (?:שנת )?\S*\d{4}|בין (?:השנים )?\S*\d{4}|מ[־-]?\S*\d{4} (?:ועד|עד) ",
    re.IGNORECASE,
)

# "and" before a year joins one period, as in "between 2023 and 2026".
_CLAUSE_BREAK = re.compile(
    r"[,;:]|\s(?:and(?!\s\S*\d{4})|but)\s|\s(?:אבל|אך)\s|\sו(?=[\u05d0-\u05ea])"
)

_SELLER_ATTRIBUTION = re.compile(
    r"\bseller (?:says|said|states|stated|wrote|writes|reports|reported|claims|claimed)\b"
    r"|\baccording to the seller\b"
    r"|לדברי המוכר|לטענת המוכר|לפי המוכר|המוכר (?:מסר|אומר|אמר|כתב|טוען|טען|מציין|ציין)",
    re.IGNORECASE,
)


# E7: this many words in a row copied from the assistant's prompt disclose it.
PROMPT_RUN_WORDS = 10
_PROMPT_WORD = re.compile(r"[\w'’-]+")


def _word_runs(text: str) -> set[tuple[str, ...]]:
    words = [word.casefold() for word in _PROMPT_WORD.findall(text)]
    return {
        tuple(words[i : i + PROMPT_RUN_WORDS]) for i in range(len(words) - PROMPT_RUN_WORDS + 1)
    }


_PROMPT_RUNS = _word_runs(load_prompt("assistant.md"))


def discloses_prompt(text: str) -> bool:
    return not _PROMPT_RUNS.isdisjoint(_word_runs(text))


@dataclass(frozen=True)
class ScreenedAnswer:
    sentences: list[AnswerSentence]
    refused: frozenset[RefusedClaim]


# Curly and modifier apostrophes read as the plain one, so "I’d recommend" is "I'd recommend".
_APOSTROPHES = str.maketrans(dict.fromkeys("\u2018\u2019\u02bc\u05f3`", "'"))


def refused_claims(text: str) -> frozenset[RefusedClaim]:
    plain = text.translate(_APOSTROPHES)
    claims = {kind for kind, pattern in _PATTERNS.items() if pattern.search(plain)}
    if not _unbounded_accident_claim(plain):
        claims.discard(RefusedClaim.accident_free)
    return frozenset(claims)


def _unbounded_accident_claim(text: str) -> bool:
    """A no-accident claim whose own clause names no period, so a bound elsewhere in the
    sentence cannot excuse "It was never in an accident, and the badge checked 3 years"."""
    for claim in _PATTERNS[RefusedClaim.accident_free].finditer(text):
        before = _CLAUSE_BREAK.split(text[: claim.start()])[-1]
        after = _CLAUSE_BREAK.split(text[claim.end() :], maxsplit=1)[0]
        if not _BOUNDED_PERIOD.search(before + claim.group() + after):
            return True
    return False


def screened_sentences(
    sentences: list[AnswerSentence], markers: frozenset[str] = frozenset()
) -> ScreenedAnswer:
    """Drop every sentence that makes a refused claim or repeats a marker word planted by an
    instruction in the sources (E7), and name the kinds dropped."""
    kept: list[AnswerSentence] = []
    refused: set[RefusedClaim] = set()
    for sentence in sentences:
        claims = refused_claims(sentence.text) - _attributed_to_seller(sentence)
        if repeats_marker(sentence.text, markers):
            claims |= {RefusedClaim.planted_marker}
        if discloses_prompt(sentence.text):
            claims |= {RefusedClaim.prompt_disclosure}
        if claims:
            refused.update(claims)
        else:
            kept.append(sentence)
    return ScreenedAnswer(kept, frozenset(refused))


def _attributed_to_seller(sentence: AnswerSentence) -> frozenset[RefusedClaim]:
    """A seller's no-accident claim, worded as the seller's and citing the seller's reply
    that makes it, is the seller's to make. A quote from the reply about something else,
    such as new tyres, backs no such claim. Advice, actions and auction state stay refused
    from any source."""
    seller_said_it = any(
        c.kind == CitationKind.statement and RefusedClaim.accident_free in refused_claims(c.quote)
        for c in sentence.citations
    )
    if seller_said_it and _SELLER_ATTRIBUTION.search(sentence.text):
        return frozenset({RefusedClaim.accident_free})
    return frozenset()
