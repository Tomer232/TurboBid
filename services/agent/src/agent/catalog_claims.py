"""Details a catalog flag cannot back, whatever its quote (spec 063B, 063D V05 and V16).

A citation of a catalog fact passes the quote check when its words are in the rendered
registry sentence, but the flag says less than the sentence beside it may: the roof flag
lists a roof window, not whether the roof opens or is panoramic, and the alcohol interlock
indicator (#93) does not say that a device is installed in this car. A sentence that cites
such a flag and states one of these details falls, in Hebrew and English, unless

- another source it cites, not a catalog fact, states the same detail, such as a service
  record or the seller's reply that says the roof opens; or
- the clause that names the detail says the evidence does not tell, as in "The registry does
  not say whether the roof opens."
"""

from __future__ import annotations

import re

from agent.answer_sources import Source

# The details each catalog flag cannot back, by catalog key.
BEYOND_THE_FLAG: dict[str, re.Pattern[str]] = {
    "catalog.halon_bagg_ind": re.compile(
        r"\bpanoram|\bopen(?:s|ed|ing|able)?\b|\bslid(?:e|es|ing)\b|\btilt(?:s|ed|ing)?\b"
        r"|\bretract|פנורמ|נפתח|פתיח|נגלל|הזזה",
        re.IGNORECASE,
    ),
    "catalog.alco_lock": re.compile(
        r"\binstall|\bfitted\b|\bmounted\b|\bphysically\b|\bactually\b"
        r"|\b(?:has|have|comes with|equipped with) an? (?:alcohol interlock|alcolock)"
        r"|הותקן|מותקן|התקנ|בפועל|מצויד|יש\s+(?:\S+\s+)?ה?אלקולוק",
        re.IGNORECASE,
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

# A detail is limited only by wording before it in the same clause, so "It is panoramic, but
# the registry does not say whether it opens" and "The roof is panoramic and the registry does
# not say whether it opens" still state that it is panoramic. "and" does not split a clause,
# so "does not say whether it is panoramic and opens" stays limited.
CLAUSE_BREAK = re.compile(
    r"[,;:.!?]|\s(?:but|though|although|while|yet|however)\s|\s(?:אבל|אך|אולם|ואילו)\s",
    re.IGNORECASE,
)


def states_detail(text: str, detail: re.Pattern[str]) -> bool:
    """A clause of `text` names the detail with no wording before it that says the evidence
    leaves it open."""
    return any(
        not UNTOLD.search(clause[: match.start()])
        for clause in CLAUSE_BREAK.split(text)
        for match in detail.finditer(clause)
    )


def overstates_catalog(sentence: str, cited: list[tuple[Source, str]]) -> bool:
    """The sentence states a detail beyond a catalog flag it cites, and no other source it
    cites states that detail. `cited` pairs each passing citation's source with the text it
    is evidence for."""
    for source, _ in cited:
        detail = BEYOND_THE_FLAG.get(source.catalog_key or "")
        if detail is None or not states_detail(sentence, detail):
            continue
        if not any(
            other.catalog_key is None and states_detail(evidence, detail)
            for other, evidence in cited
        ):
            return True
    return False
