"""An explicit order in a find request (spec 065P), read from the words with no model call.

The visitor's superlatives and sort instructions ("the cheapest", ״הכי זול״, ״ועכשיו הכי
זול״) are read here, one line of a refined search at a time, so a later line's order
replaces an earlier one and a new search, which carries no earlier lines, starts with the
default order. Their words are taken out before the filter model reads the rest, so a
refinement that only changes the order leaves the remembered parse untouched. A plain
"cheap" or ״זול״ is no order: it stays the 065F affordability preference, and a price limit
stays a filter. The filter model's own `sort` is used only when these rules find none.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from listing.schemas import FindSort

RELEVANCE: FindSort = "relevance"

# Each order's words as the criterion label a removable chip shows; a label read back as a
# request gives the same order, so chip removal and refinements keep or drop it.
LABELS: dict[str, dict[FindSort, str]] = {
    "en": {
        "price_asc": "cheapest first",
        "price_desc": "most expensive first",
        "year_desc": "newest first",
        "year_asc": "oldest first",
        "mileage_asc": "lowest mileage first",
        "mileage_desc": "highest mileage first",
        "documentation_desc": "best documented first",
    },
    "he": {
        "price_asc": "הכי זול קודם",
        "price_desc": "הכי יקר קודם",
        "year_desc": "הכי חדש קודם",
        "year_asc": "הכי ישן קודם",
        "mileage_asc": "הכי מעט ק״מ קודם",
        "mileage_desc": "הכי הרבה ק״מ קודם",
        "documentation_desc": "הכי מתועד קודם",
    },
}

# Hebrew adjectives agree with the noun (זול, זולה, זולים, זולות), with or without the
# definite article; "הכי X" and "ה-X ביותר" are both superlatives.
_KM = r"(?:ק[\"״']?מ|קילומטר(?:ים|אז[׳']?)?|קילומטראז[׳']?)"
_PATTERNS: dict[FindSort, tuple[str, ...]] = {
    "price_asc": (
        r"cheapest",
        r"(?:by )?price (?:asc|ascending)",
        r"least expensive",
        r"lowest[- ]priced?",
        r"by price(?: \(?low(?:est)? to high(?:est)?\)?)?",
        r"price(?:s)? (?:from )?low(?:est)? to high(?:est)?",
        r"הכי זול(?:ה|ים|ות)?",
        r"ה?זול(?:ה|ים|ות)? ביותר",
        r"מהזול(?: ביותר)? ליקר(?: ביותר)?",
        r"(?:ה?מחיר )?הנמוך ביותר",
        r"(?:ממוין |מסודר )?לפי מחיר",
    ),
    "price_desc": (
        r"most expensive",
        r"priciest",
        r"(?:by )?price (?:desc|descending|high to low)",
        r"highest[- ]priced?",
        r"price(?:s)? (?:from )?high(?:est)? to low(?:est)?",
        r"הכי יקר(?:ה|ים|ות)?",
        r"ה?יקר(?:ה|ים|ות)? ביותר",
        r"מהיקר(?: ביותר)? לזול(?: ביותר)?",
    ),
    "year_desc": (
        r"newest(?: model)?(?: year)?",
        r"latest model(?: year)?",
        r"(?:by )?(?:model )?year (?:desc|descending|high to low)",
        r"most recent(?: model)?(?: year)?",
        r"by (?:model )?year",
        r"הכי חדש(?:ה|ים|ות)?",
        r"ה?חדש(?:ה|ים|ות)? ביותר",
        r"מהחדש(?: ביותר)? לישן(?: ביותר)?",
        r"(?:ה?שנתון|שנת הייצור) (?:הכי חדש|החדש ביותר|הגבוה ביותר)",
        r"לפי שנ(?:ה|תון)",
    ),
    "year_asc": (
        r"oldest",
        r"(?:by )?(?:model )?year (?:asc|ascending|low to high)",
        r"הכי (?:ישן|ישנ(?:ה|ים|ות))",
        r"ה?(?:ישן|ישנ(?:ה|ים|ות)) ביותר",
        r"מהישן(?: ביותר)? לחדש(?: ביותר)?",
    ),
    "mileage_asc": (
        r"(?:the )?(?:lowest|least|fewest|smallest) (?:mileage|km|kilometers|kilometres|miles)",
        r"least driven",
        r"(?:by )?mileage (?:asc|ascending|low to high)",
        r"by (?:mileage|km)",
        rf"הכי (?:מעט|פחות) {_KM}",
        rf"(?:ה?){_KM} (?:הכי נמוך|הנמוך ביותר)",
        rf"(?:עם )?(?:הכי מעט|הכי פחות|מעט ביותר) {_KM}",
        rf"לפי {_KM}",
    ),
    "mileage_desc": (
        r"(?:by )?mileage (?:desc|descending|high to low)",
        r"(?:the )?(?:highest|most) (?:mileage|km|kilometers|kilometres|miles)",
        rf"הכי הרבה {_KM}",
        rf"(?:ה?){_KM} (?:הכי גבוה|הגבוה ביותר)",
    ),
    "documentation_desc": (
        r"(?:the )?(?:best|most) documented",
        r"(?:the )?most documents",
        r"by documentation",
        r"הכי מתועד(?:ת|ים|ות)?",
        r"ה?מתועד(?:ת|ים|ות)? ביותר",
        r"הכי הרבה מסמכים",
    ),
    "relevance": (
        r"(?:sort(?:ed)? )?by relevance",
        r"(?:the )?default order",
        r"(?:in )?any order",
        r"no (?:particular )?(?:order|sorting)",
        r"לפי רלוונטיות",
        r"בלי מיון",
        r"(?:ב)?סדר רגיל",
    ),
}
# "first" or ״קודם״ after an order, and a sort verb before it, belong to the order's words.
_VERBS = r"(?:sort(?:ed)?|order|show(?: me)?|list|תמיין|מיין|תסדר|סדר|תציג|הצג)"
_BEFORE = rf"(?:{_VERBS}(?: (?:them|it|אותם|את זה))? )?"
_AFTER = r"(?: (?:first|on top|קודם|בהתחלה|ראשון|ראשונים|למעלה))?"
# Hebrew joins "and" and "that" to the next word: ״והכי זול״, ״שהכי זול״.
_PREFIX = r"(?:ו|ש|וש)?"
_ORDERS = [
    (
        sort,
        re.compile(rf"(?<!\w){_PREFIX}{_BEFORE}(?:{'|'.join(words)}){_AFTER}(?!\w)", re.I),
    )
    for sort, words in _PATTERNS.items()
]
# What may be left on a line whose only content was the order ("and now the cheapest").
_FILLER = re.compile(
    r"(?:and|now|then|instead|please|just|only|show|me|the|ones?|first|car|cars|"
    r"ו?עכשיו|אז|ו?רק|בבקשה|את|תראה|תראי|לי|במקום|ה?רכב|ה?רכבים|ה?אחד|ו)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class SortWords:
    """The order the words ask for (None when they ask for none) and the words left over."""

    sort: FindSort | None
    remaining: str


def read_sort(text: str) -> SortWords:
    """The last line that names an order sets it. Each order's words are taken out of its
    line, and a line left with filler only is dropped."""
    sort: FindSort | None = None
    lines = []
    for line in text.splitlines():
        line_sort, rest = _sort_of_line(line)
        if line_sort is not None:
            sort = line_sort
            rest = re.sub(r"\s+", " ", rest)
            rest = re.sub(r"\s*,(?:\s*,)+", ",", rest).strip(" ,.;")
            if all(_FILLER.fullmatch(word) for word in re.findall(r"\w+", rest)):
                continue
        lines.append(rest)
    return SortWords(sort, "\n".join(lines))


def _sort_of_line(line: str) -> tuple[FindSort | None, str]:
    """The order a line asks for, the later one when it names two, and the line without
    the words of either."""
    # Consume the longest instruction at each position so “by price” cannot
    # swallow the direction in “by price descending”.
    matches = [
        (match.start(), -match.end(), sort)
        for sort, pattern in _ORDERS
        for match in pattern.finditer(line)
    ]
    last = None
    cursor = 0
    parts = []
    for start, negative_end, sort in sorted(matches):
        if start < cursor:
            continue
        parts.append(line[cursor:start])
        cursor = -negative_end
        last = sort
    parts.append(line[cursor:])
    return last, " ".join(parts)


def label(language: str, sort: FindSort) -> str:
    return LABELS[language][sort]


NOTICE = {
    "en": "{order}, across every matching car ({count}).",
    "he": "{order}, מתוך כל הרכבים המתאימים ({count}).",
}


def notices(sort: FindSort, language: str, total: int) -> list[str]:
    if sort == RELEVANCE or total == 0:
        return []
    order = label(language, sort)
    return [NOTICE[language].format(order=order[0].upper() + order[1:], count=total)]
