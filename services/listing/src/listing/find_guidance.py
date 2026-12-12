"""What find says besides its results (spec 050.2, 048 S4 to S6): one question before an
ambiguous or unsupported search, opt-in alternatives after an empty one, and notices.

Every word here is this service's own, in the request's language; the filter model only
names a kind of ambiguity or an unsupported topic, so nothing it writes reaches the visitor.
Each choice's text is a full request built by `find_criteria`, carrying every other
condition.
"""

from __future__ import annotations

from babel.numbers import format_decimal

from listing.email_text import BABEL_LOCALES, format_price
from listing.find_criteria import Criterion, Search, criteria_of, request_text
from listing.schemas import (
    Ambiguity,
    FindChoice,
    FindClarification,
    FindFiltersResult,
    UnsupportedRequest,
)

MAX_ALTERNATIVES = 3
# 048 S6: a budget is never raised for the visitor, even on request of a choice.
NEVER_RELAXED = {"max_price", "min_price"}

QUESTIONS = {
    "en": {
        "bare_number": "What should {number} limit?",
        "distance_kind": "Is {distance} the distance on the odometer or the driving range?",
        "price_tolerance": "Should {price} be a firm limit or a target?",
        "gearbox_conflict": "Which gearbox do you need?",
    },
    "he": {
        "bare_number": "מה המספר {number} מגביל?",
        "distance_kind": "האם {distance} הם הקילומטראז׳ במד המרחק או טווח הנסיעה?",
        "price_tolerance": "האם {price} הוא גבול קשיח או יעד?",
        "gearbox_conflict": "איזו תיבת הילוכים צריך?",
    },
}
CHOICES = {
    "en": {
        "price": "price up to {price}",
        "mileage": "up to {km} km on the odometer",
        "odometer": "up to {distance} on the odometer",
        "range": "driving range up to {distance}",
        "target": "preferably up to {price}",
        "without": "Search without it",
        "remove": "Without: {condition}",
        "automatic": "automatic",
        "manual": "manual",
        "seats": "at least {count} seats",
        "hatchback": "hatchback",
    },
    "he": {
        "price": "מחיר עד {price}",
        "mileage": "עד {km} ק״מ במד המרחק",
        "odometer": "עד {distance} במד המרחק",
        "range": "טווח נסיעה של עד {distance}",
        "target": "עדיף עד {price}",
        "without": "חיפוש בלי זה",
        "remove": "בלי: {condition}",
        "automatic": "אוטומטית",
        "manual": "ידנית",
        "seats": "לפחות {count} מושבים",
        "hatchback": "האצ׳בק",
    },
}
DISTANCE_UNITS = {
    "en": {"km": "{n} km", "mi": "{n} miles"},
    "he": {"km": "{n} ק״מ", "mi": "{n} מייל"},
}
# Why each unsupported wish cannot be checked (048 decision table, §08).
EXPLANATIONS = {
    "en": {
        "reliability": "No listing evidence measures reliability.",
        "safety": "The listings carry no crash-safety rating, and safety equipment is not "
        "searchable yet.",
        # Only a family preference reaches the visitor: a required one is read as seats.
        "family": "A family car means at least 5 seats here, and a seat count can only be a "
        "requirement. Ask for at least 5 seats to apply it.",
        "city": "A city car has no agreed definition in the listing data. Say which body type "
        "you need.",
        "luxury": "Luxury has no agreed definition in the listing data. Name the makes or "
        "trims you mean.",
        "economy": "The listings have no comparable fuel consumption figures.",
        "driving_enjoyment": "How much fun a car is to drive cannot be checked from the "
        "listing evidence. Name the models you have in mind.",
        "accident_free": "No record of an accident does not prove there never was one. The "
        "checks cover documented history only.",
        "future_repairs": "Nobody can guarantee future repairs from the listing evidence.",
        "insurance_cost": "Insurance prices depend on the driver, and TurboBid has no quotes.",
        "winning_price": "The final auction price cannot be promised; searches use the current "
        "auction price.",
        "driving_range": "The listings have no checked driving range figures.",
        "foreign_currency": "Prices are in shekels only. Give your budget in ₪.",
        "combined_alternatives": "Search one combination at a time, for example the first "
        "option and then the second.",
        "engine_size": "Engine size is not searchable yet.",
        "opening_price": "Searches use the current auction price; an opening price limit is "
        "not searchable yet.",
        "styling": "Styling packages are not a searchable category. Name the trim you want.",
        "other": "Part of the request cannot be checked against the listing evidence.",
    },
    "he": {
        "reliability": "אין במודעות נתון שמודד אמינות.",
        "safety": "אין במודעות דירוג בטיחות, ועדיין אי אפשר לחפש לפי מערכות בטיחות.",
        "family": "״רכב משפחתי״ הוא כאן רכב עם לפחות 5 מושבים, ומספר מושבים יכול להיות רק "
        "דרישה. כדי להחיל אותו, בקשו לפחות 5 מושבים.",
        "city": "ל״רכב עירוני״ אין הגדרה מוסכמת בנתוני המודעות. איזה מרכב צריך?",
        "luxury": "ל״רכב יוקרה״ אין הגדרה מוסכמת בנתוני המודעות. אילו יצרנים או רמות גימור?",
        "economy": "אין במודעות נתוני צריכת דלק שאפשר להשוות.",
        "driving_enjoyment": "אי אפשר לבדוק מהמודעות כמה כיף לנהוג ברכב. אילו דגמים יש בראש?",
        "accident_free": "היעדר רישום של תאונה אינו מוכיח שלא הייתה תאונה. הבדיקות מכסות רק "
        "היסטוריה מתועדת.",
        "future_repairs": "אי אפשר להבטיח מהמודעות שלא יידרשו תיקונים.",
        "insurance_cost": "מחיר הביטוח תלוי בנהג, ואין ל־TurboBid הצעות ביטוח.",
        "winning_price": "אי אפשר להבטיח את מחיר הסיום של המכרז; החיפוש לפי המחיר הנוכחי במכרז.",
        "driving_range": "אין במודעות נתוני טווח נסיעה שנבדקו.",
        "foreign_currency": "המחירים בשקלים בלבד. כדאי לציין את התקציב ב־₪.",
        "combined_alternatives": "כדאי לחפש צירוף אחד בכל פעם, למשל קודם את האפשרות הראשונה "
        "ואחר כך את השנייה.",
        "engine_size": "עדיין אי אפשר לחפש לפי נפח מנוע.",
        "opening_price": "החיפוש לפי המחיר הנוכחי במכרז; עדיין אי אפשר להגביל את מחיר הפתיחה.",
        "styling": "חבילות עיצוב אינן קטגוריה לחיפוש. איזו רמת גימור?",
        "other": "חלק מהבקשה אי אפשר לבדוק מול נתוני המודעות.",
    },
}
NOTICES = {
    "en": {
        "family_seats": "“Family car” was read as at least 5 seats. Boot space and child-seat "
        "fit are not checked.",
        "ignored": "Not applied: {explanation}",
        "auction_price": "Prices are current auction prices; the final price may be higher.",
        "mileage": "Mileage is the reading the seller listed.",
    },
    "he": {
        "family_seats": "״רכב משפחתי״ פורש כלפחות 5 מושבים. נפח תא המטען והתאמה למושבי ילדים "
        "לא נבדקו.",
        "ignored": "לא הופעל: {explanation}",
        "auction_price": "המחירים הם המחירים הנוכחיים במכרז; מחיר הסיום עשוי להיות גבוה יותר.",
        "mileage": "הקילומטראז׳ הוא הקריאה שהמוכר ציין.",
    },
}


def _choice(language: str, label: str, kept: list[Criterion], query: str) -> FindChoice | None:
    """A choice whose text is every kept condition plus the new one."""
    text = request_text(language, [*kept, Criterion("choice", label)], query)
    return None if text is None else FindChoice(label=label, text=text)


def _choices(
    language: str, labels: list[str], kept: list[Criterion], query: str
) -> list[FindChoice]:
    choices = [_choice(language, label, kept, query) for label in labels]
    return [choice for choice in choices if choice is not None]


def _number(language: str, value: int) -> str:
    return format_decimal(value, locale=BABEL_LOCALES[language])


def _ambiguity_choices(language: str, ambiguity: Ambiguity) -> tuple[str, list[str]]:
    """The question and the labels of its answers (048 S5: no unit or currency is changed
    for the visitor; each reading is offered and none is applied)."""
    words = CHOICES[language]
    amount = ambiguity.amount or 0
    if ambiguity.kind == "bare_number":
        values, labels = _bare_number_readings(language, amount, ambiguity.thousands)
    elif ambiguity.kind == "distance_kind":
        distance = _distance(language, amount, ambiguity.unit or "km")
        values = {"distance": distance}
        labels = [words[reading].format(distance=distance) for reading in ("odometer", "range")]
    elif ambiguity.kind == "price_tolerance":
        price = format_price(language, amount)
        values = {"price": price}
        labels = [words[reading].format(price=price) for reading in ("price", "target")]
    else:
        values, labels = {}, [words["automatic"], words["manual"]]
    return QUESTIONS[language][ambiguity.kind].format(**values), labels


def _bare_number_readings(
    language: str, amount: int, thousands: bool
) -> tuple[dict[str, str], list[str]]:
    """ "SUV 100": ₪100,000, a literal ₪100, or 100,000 km. "Honda 80k": ₪80,000 or 80,000 km."""
    words = CHOICES[language]
    scaled = amount * 1000 if not thousands and amount < 1000 else amount
    labels = [words["price"].format(price=format_price(language, scaled))]
    if scaled != amount:
        labels.append(words["price"].format(price=format_price(language, amount)))
    labels.append(words["mileage"].format(km=_number(language, scaled)))
    return {"number": _number(language, amount)}, labels


def _distance(language: str, amount: int, unit: str) -> str:
    return DISTANCE_UNITS[language][unit].format(n=_number(language, amount))


def _unsupported_suggestions(language: str, topics: set[str]) -> list[str]:
    """Measurable replacements the visitor may choose (048 B072, B073); never applied."""
    words = CHOICES[language]
    labels = []
    if "family" in topics:
        labels += [words["seats"].format(count=5), words["seats"].format(count=7)]
    if "city" in topics:
        labels.append(words["hatchback"])
    return labels


def clarification(search: Search, wanted: FindFiltersResult) -> FindClarification | None:
    """048 S4, S5: one question when two readings change which cars are eligible, or when a
    requirement cannot be checked. Nothing is searched meanwhile."""
    language = wanted.language
    kept = criteria_of(search, language)
    if wanted.ambiguity is not None:
        question, labels = _ambiguity_choices(language, wanted.ambiguity)
        return FindClarification(
            question=question, choices=_choices(language, labels, kept, wanted.query)
        )
    required = [request.topic for request in wanted.unsupported if request.required]
    if not required:
        return None
    question = " ".join(EXPLANATIONS[language][topic] for topic in dict.fromkeys(required))
    choices = _choices(language, _unsupported_suggestions(language, set(required)), kept, "")
    without = request_text(language, kept, wanted.query)
    if kept and without is not None:
        choices.append(FindChoice(label=CHOICES[language]["without"], text=without))
    return FindClarification(question=question, choices=choices)


def notices(
    search: Search,
    language: str,
    unsupported: list[UnsupportedRequest],
    has_results: bool,
    family_seats_added: bool,
) -> list[str]:
    """How a family car was read and the ignored preferences, shown even with no cars, then,
    when cars are shown, caveats about the evidence the conditions used."""
    words = NOTICES[language]
    found = [words["family_seats"]] if family_seats_added else []
    ignored = [r.topic for r in unsupported if not r.required]
    found += [
        words["ignored"].format(explanation=EXPLANATIONS[language][topic])
        for topic in dict.fromkeys(ignored)
    ]
    if not has_results:
        return found
    keys = {criterion.key for criterion in criteria_of(search, language)}
    if keys & {"max_price", "min_price", "prefer.max_price"}:
        found.append(words["auction_price"])
    if keys & {"min_mileage_km", "max_mileage_km", "prefer.max_mileage_km"}:
        found.append(words["mileage"])
    return found


def relaxable_keys(search: Search, language: str) -> list[str]:
    """The hard conditions one alternative may drop: never a budget, and never the only
    condition, since dropping it would search everything (048 S6)."""
    hard = [c.key for c in criteria_of(search, language) if not c.key.startswith("prefer.")]
    if len(hard) < 2:
        return []
    return [key for key in hard if key not in NEVER_RELAXED]


def alternative(search: Search, key: str, language: str, query: str) -> FindChoice | None:
    """An opt-in search without one named condition, every other condition kept."""
    criteria = criteria_of(search, language)
    removed = next(c for c in criteria if c.key == key)
    kept = [c for c in criteria if c.key != key]
    text = request_text(language, kept, query)
    if text is None:
        return None
    label = CHOICES[language]["remove"].format(condition=removed.label)
    return FindChoice(label=label, text=text)
