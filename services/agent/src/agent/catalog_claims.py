"""Details a catalog flag cannot back, whatever its quote (spec 063B, 063D V05 and V16).

A citation of a catalog fact passes the quote check when its words are in the rendered
registry sentence, but the flag says less than the sentence beside it may: the roof flag
lists a roof window, not whether the roof opens or is panoramic, and the alcohol interlock
indicator (#93) does not say whether a device is installed in this car. A sentence that cites
such a flag and asserts one of these details, either way, falls in Hebrew and English unless
another source it cites, not a catalog fact, asserts each of them the same way about the same
thing: "The seller says the roof opens" stands on a reply that says "The sunroof opens", not
on "The roof is panoramic", "The roof does not open" or "The doors open".

A detail with wording before it in its clause that says the evidence does not tell, as in
"The registry does not say whether the roof opens", is not asserted.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from agent.answer_sources import Source


@dataclass(frozen=True)
class FlagLimits:
    # What the flag is about: another source backs a detail only in a clause that names it.
    subject: re.Pattern[str]
    # Each detail the flag cannot back, by name.
    details: dict[str, re.Pattern[str]]


BEYOND_THE_FLAG: dict[str, FlagLimits] = {
    "catalog.halon_bagg_ind": FlagLimits(
        subject=re.compile(r"\b(?:sun|moon)?roof|גג|סאנרוף|סאן רוף", re.IGNORECASE),
        details={
            "panoramic": re.compile(r"\bpanoram|פנורמ", re.IGNORECASE),
            "opens": re.compile(
                r"\bopen(?:s|ed|ing|able)?\b|\bslid(?:e|es|ing)\b|\btilt(?:s|ed|ing)?\b"
                r"|\bretract|נפתח|פתיח|נגלל|הזזה",
                re.IGNORECASE,
            ),
        },
    ),
    "catalog.alco_lock": FlagLimits(
        subject=re.compile(r"interlock|alcolock|אלקולוק|נעילת אלכוהול", re.IGNORECASE),
        details={
            "installed": re.compile(
                r"\binstall|\bfitted\b|\bmounted\b|\bphysically\b|\bactually\b"
                r"|\b(?:has|have|comes with|equipped with) an? (?:alcohol interlock|alcolock)"
                r"|הותקן|מותקן|התקנ|בפועל|מצויד|יש\s+(?:\S+\s+)?ה?אלקולוק",
                re.IGNORECASE,
            ),
        },
    ),
}

# Wording that says the evidence does not tell. Hebrew "אם" is "whether" here.
UNTOLD = re.compile(
    r"\b(?:does|do|did|can|could)(?:n't| ?not) (?:say|state|show|tell|confirm|record|specify"
    r"|indicate)\b"
    r"|\bwhether\b|\bunknown\b|\bnot (?:known|stated|recorded|confirmed|specified)\b"
    r"|\bno (?:information|record)\b"
    r"|אינ(?:ו|ה|ם) (?:מציי?[נן]|מאשר|מתעד)|לא (?:מציי?[נן]|מצוי?[נן]|מאשר|מתועד|ידוע)"
    r"|לא ניתן (?:לדעת|לאשר|לקבוע)|אין מידע|(?<![א-ת])אם(?![א-ת])",
    re.IGNORECASE,
)

# Wording before a detail that turns it into its opposite: "does not open", "אינו פנורמי".
NEGATION = re.compile(
    r"\b(?:not|no|never|without|neither|nor)\b|n't\b"
    r"|(?<![א-ת])[וש]?(?:לא|אינו|אינה|אינם|אין|ללא|בלי|מעולם)(?![א-ת])",
    re.IGNORECASE,
)

# A detail is limited or negated only by wording before it in the same clause, so "It is
# panoramic, but the registry does not say whether it opens" and "The roof is panoramic and
# the registry does not say whether it opens" still assert that it is panoramic. "and" does
# not split a clause, so "does not say whether it is panoramic and opens" stays limited.
CLAUSE_BREAK = re.compile(
    r"[,;:.!?]|\s(?:but|though|although|while|yet|however)\s|\s(?:אבל|אך|אולם|ואילו)\s",
    re.IGNORECASE,
)
# "and" or "or" that opens a fresh subject ends the reach of the wording before it, so in
# "The registry does not confirm the trim and the roof is panoramic" the roof is asserted
# panoramic, while "does not say whether it is panoramic and opens" stays limited. In Hebrew
# a fresh subject is ו before a definite word: "אינו מאשר את הגימור והגג פנורמי".
FRESH_SUBJECT = re.compile(
    r"\s(?:and|or)\s+(?=(?:the|this|its|it|there|a|an)\b)|\sו(?=ה[א-ת])", re.IGNORECASE
)
_APOSTROPHES = str.maketrans(dict.fromkeys("\u2018\u2019\u02bc\u05f3`", "'"))

type Assertion = tuple[str, bool]


def asserted_details(
    text: str, limits: FlagLimits, *, about_subject: bool = False
) -> set[Assertion]:
    """Each detail `text` asserts, with True when it says the detail holds and False when it
    says it does not. With `about_subject`, only clauses that name the flag's subject count."""
    found: set[Assertion] = set()
    for clause in CLAUSE_BREAK.split(text.translate(_APOSTROPHES)):
        if about_subject and not limits.subject.search(clause):
            continue
        for name, pattern in limits.details.items():
            for match in pattern.finditer(clause):
                before = _wording_before(clause, match.start())
                if not UNTOLD.search(before):
                    found.add((name, not NEGATION.search(before)))
    return found


def _wording_before(clause: str, position: int) -> str:
    """The words before `position` that can limit or negate it: back to the start of the
    clause or the last fresh subject before it."""
    start = 0
    for boundary in FRESH_SUBJECT.finditer(clause, 0, position):
        start = boundary.end()
    return clause[start:position]


def overstates_catalog(sentence: str, cited: list[tuple[Source, str]]) -> bool:
    """The sentence asserts a detail beyond a catalog flag it cites that no other cited
    source asserts the same way about the flag's subject. `cited` pairs each passing
    citation's source with the text it is evidence for."""
    for source, _ in cited:
        limits = BEYOND_THE_FLAG.get(source.catalog_key or "")
        if limits is None:
            continue
        backed: set[Assertion] = set()
        for other, evidence in cited:
            if other.catalog_key is None:
                backed |= asserted_details(evidence, limits, about_subject=True)
        if not asserted_details(sentence, limits) <= backed:
            return True
    return False
