"""What find says besides its results (spec 050.2, 048 S4 to S6): one question before an
ambiguous or unsupported search, opt-in alternatives after an empty one, and notices.

Every word here is this service's own, in the request's language; the filter model only
names a kind of ambiguity or an unsupported topic, so nothing it writes reaches the visitor.
Each choice's text is a full request built by `find_criteria`, carrying every other
condition.
"""

from __future__ import annotations

from babel.numbers import format_decimal
from tb_common.vehicle_catalog import vehicle_catalog

from listing.email_text import BABEL_LOCALES, format_price
from listing.find_criteria import (
    Criterion,
    Search,
    condition_label,
    criteria_of,
    field_name,
    request_text,
)
from listing.listing_card import ui_label
from listing.schemas import (
    Ambiguity,
    CatalogCondition,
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
        "towing": "How much does the trailer weigh when loaded, and does it have its own brakes?",
        "towing_brakes": "Does the {weight} trailer have its own brakes?",
        "vague_style": "What would make a car right for this: a body style, specific "
        "equipment or how it drives?",
        "roof_kind": "Do you mean a roof window (sunroof) or a convertible?",
        "equipment": "Should the car have {feature}, is it only a preference, or should it "
        "not have one?",
    },
    "he": {
        "bare_number": "מה המספר {number} מגביל?",
        "distance_kind": "האם {distance} הם הקילומטראז׳ במד המרחק או טווח הנסיעה?",
        "price_tolerance": "האם {price} הוא גבול קשיח או יעד?",
        "gearbox_conflict": "איזו תיבת הילוכים צריך?",
        "towing": "כמה שוקל הנגרר כשהוא טעון, והאם יש לו בלמים משלו?",
        "towing_brakes": "האם לנגרר של {weight} יש בלמים משלו?",
        "vague_style": "מה יהפוך רכב למתאים: סוג מרכב, אבזור מסוים או תחושת הנהיגה?",
        "roof_kind": "הכוונה לחלון בגג (סאנרוף) או לרכב פתוח (קבריולט)?",
        "equipment": "{feature}: חובה, רק העדפה, או בלי?",
    },
}
CHOICES = {
    "en": {
        "price": "price up to {price}",
        "mileage": "up to {km} km on the odometer",
        "odometer": "up to {distance} on the odometer",
        "range": "driving range up to {distance}",
        "target": "preferably up to {price}",
        "target_feature": "preferably {feature}",
        "without": "Search without it",
        "remove": "Without: {condition}",
        "automatic": "automatic",
        "manual": "manual",
    },
    "he": {
        "price": "מחיר עד {price}",
        "mileage": "עד {km} ק״מ במד המרחק",
        "odometer": "עד {distance} במד המרחק",
        "range": "טווח נסיעה של עד {distance}",
        "target": "עדיף עד {price}",
        "target_feature": "עדיף {feature}",
        "without": "חיפוש בלי זה",
        "remove": "בלי: {condition}",
        "automatic": "אוטומטית",
        "manual": "ידנית",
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
        # 065F: a city car is read as the small car preference before it could get here.
        "city": "A city car has no agreed definition in the listing data.",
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
        "roof_detail": "The catalog records only whether a model has a roof window. Whether "
        "it is panoramic or opens is not recorded.",
        "child_seats": "Seat count does not show how many child seats fit.",
        "contradiction": "Two of the conditions cannot both be true for any car. Which one "
        "should apply?",
        "other": "Part of the request cannot be checked against the listing evidence.",
    },
    "he": {
        "reliability": "אין במודעות נתון שמודד אמינות.",
        "safety": "אין במודעות דירוג בטיחות, ועדיין אי אפשר לחפש לפי מערכות בטיחות.",
        "family": "״רכב משפחתי״ הוא כאן רכב עם לפחות 5 מושבים, ומספר מושבים יכול להיות רק "
        "דרישה. כדי להחיל אותו, בקשו לפחות 5 מושבים.",
        "city": "ל״רכב עירוני״ אין הגדרה מוסכמת בנתוני המודעות.",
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
        "roof_detail": "הקטלוג מציין רק אם לדגם יש חלון בגג. אם הגג פנורמי או נפתח לא מתועד.",
        "child_seats": "מספר המושבים לא מראה כמה מושבי בטיחות לילדים נכנסים.",
        "contradiction": "שני תנאים בבקשה לא יכולים להתקיים יחד באף רכב. איזה מהם להחיל?",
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
        "catalog": "Equipment and specifications come from the Ministry of Transport catalog "
        "for the model and year: standard equipment, not a check of the individual car.",
        "partial": "No car here meets every preference. Each card lists the ones it meets.",
    },
    "he": {
        "family_seats": "״רכב משפחתי״ פורש כלפחות 5 מושבים. נפח תא המטען והתאמה למושבי ילדים "
        "לא נבדקו.",
        "ignored": "לא הופעל: {explanation}",
        "auction_price": "המחירים הם המחירים הנוכחיים במכרז; מחיר הסיום עשוי להיות גבוה יותר.",
        "mileage": "הקילומטראז׳ הוא הקריאה שהמוכר ציין.",
        "catalog": "האבזור והמפרט לקוחים מקטלוג משרד התחבורה לדגם ולשנה: אבזור סטנדרטי, לא "
        "בדיקה של הרכב הספציפי.",
        "partial": "אף רכב כאן לא עומד בכל ההעדפות. בכל כרטיס מופיעות ההעדפות שהוא עומד בהן.",
    },
}


# 063C: how each applied signal was read, shown whether or not a car matches. Each says
# what evidence ranks cars and what it cannot establish.
SIGNAL_NOTICES = {
    "en": {
        "family_access": "“Family” also ranks cars with four or more doors higher. The door "
        "count does not show child-seat fit.",
        "larger_body": "“Big” ranks SUV, MPV and station wagon bodies higher. Boot space and "
        "interior room are not listed.",
        "performance": "“Fun to drive” ranks reviewed performance versions higher, then higher "
        "horsepower. Horsepower is only a proxy; how a car drives is not checked.",
        "parking": "Parking help ranks cars with a reverse camera or automatic reverse "
        "braking higher. The car's size is not checked.",
        "night": "Night driving ranks cars with automatic high beams or automatic headlights "
        "higher.",
        "highway": "Long trips rank cars with adaptive cruise control or active lane keeping "
        "higher. Comfort is not checked.",
        "compact": "“Small” ranks hatchbacks higher. The listings have no length or width, so "
        "size is not measured.",
        "affordability": "A student budget ranks cars priced in the lower half of these matches "
        "higher. No budget was assumed, and running costs are not checked.",
    },
    "he": {
        "family_access": "״משפחתי״ מדרג גבוה יותר גם רכבים עם ארבע דלתות או יותר. מספר "
        "הדלתות לא מראה התאמה למושבי בטיחות.",
        "larger_body": "״גדול״ מדרג גבוה יותר מרכבי פנאי-שטח, רב-תכליתי וסטיישן. נפח תא "
        "המטען והמרחב הפנימי לא מופיעים.",
        "performance": "״כיף לנהוג״ מדרג גבוה יותר גרסאות ביצועים שנבדקו, ואחריהן כוח סוס "
        "גבוה יותר. כוח סוס הוא רק קירוב; חוויית הנהיגה לא נבדקה.",
        "parking": "עזרה בחניה מדרגת גבוה יותר רכבים עם מצלמת רוורס או בלימה אוטומטית "
        "לאחור. גודל הרכב לא נבדק.",
        "night": "נהיגת לילה מדרגת גבוה יותר רכבים עם אורות גבוהים אוטומטיים או תאורה אוטומטית.",
        "highway": "נסיעות ארוכות מדרגות גבוה יותר רכבים עם בקרת שיוט אדפטיבית או שמירה "
        "אקטיבית על נתיב. הנוחות לא נבדקה.",
        "compact": "״קטן״ מדרג גבוה יותר רכבי האצ׳בק. במודעות אין אורך או רוחב, ולכן הגודל "
        "לא נמדד.",
        "affordability": "תקציב סטודנט מדרג גבוה יותר רכבים שמחירם בחצי הזול של ההתאמות. לא "
        "הונח תקציב, ועלויות האחזקה לא נבדקו.",
    },
}
BRAKED_TOWING = "catalog.kosher_grira_im_blamim"
UNBRAKED_TOWING = "catalog.kosher_grira_bli_blamim"
ROOF = "catalog.halon_bagg_ind"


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
    elif ambiguity.kind in ("towing", "vague_style", "roof_kind", "equipment"):
        return _catalog_question(language, ambiguity)
    else:
        values, labels = {}, [words["automatic"], words["manual"]]
    return QUESTIONS[language][ambiguity.kind].format(**values), labels


def _catalog_question(language: str, ambiguity: Ambiguity) -> tuple[str, list[str]]:
    """063C: a trailer's weight and brakes, a vague wish, an opening roof, or equipment the
    words and the reading disagree about. Each answer reads back as its condition."""
    questions = QUESTIONS[language]

    def label(key: str, op: str, value: bool | int) -> str:
        return condition_label(language, CatalogCondition(key=key, op=op, value=value))

    if ambiguity.kind == "towing":
        if not ambiguity.amount:
            return questions["towing"], []
        weight = f"{_number(language, ambiguity.amount)} {'ק״ג' if language == 'he' else 'kg'}"
        labels = [label(key, "min", ambiguity.amount) for key in (BRAKED_TOWING, UNBRAKED_TOWING)]
        return questions["towing_brakes"].format(weight=weight), labels
    if ambiguity.kind == "roof_kind":
        convertible = ui_label(language, "enums.body_type.convertible")
        return questions["roof_kind"], [label(ROOF, "eq", True), convertible]
    if ambiguity.kind == "equipment" and ambiguity.key:
        feature = field_name(vehicle_catalog().field(ambiguity.key), language)
        required = label(ambiguity.key, "eq", True)
        preferred = CHOICES[language]["target_feature"].format(feature=required)
        labels = [required, preferred, label(ambiguity.key, "eq", False)]
        return questions["equipment"].format(feature=feature), labels
    return questions["vague_style"], []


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


def clarification(search: Search, wanted: FindFiltersResult) -> FindClarification | None:
    """048 S4, S5: one question when two readings change which cars are eligible, or when a
    requirement cannot be checked. Nothing is searched meanwhile."""
    language = wanted.language
    kept = criteria_of(search, language)
    if wanted.ambiguity is not None:
        question, labels = _ambiguity_choices(language, wanted.ambiguity)
        if wanted.ambiguity.key:
            # The question replaces whatever reading the words got for this equipment.
            kept = [c for c in kept if wanted.ambiguity.key not in c.key]
        return FindClarification(
            question=question, choices=_choices(language, labels, kept, wanted.query)
        )
    required = [request.topic for request in wanted.unsupported if request.required]
    if not required:
        return None
    question = " ".join(EXPLANATIONS[language][topic] for topic in dict.fromkeys(required))
    choices: list[FindChoice] = []
    without = request_text(language, kept, wanted.query)
    # Searching "without it" would keep both sides of a contradiction.
    if kept and without is not None and "contradiction" not in required:
        choices.append(FindChoice(label=CHOICES[language]["without"], text=without))
    return FindClarification(question=question, choices=choices)


def notices(
    search: Search,
    language: str,
    unsupported: list[UnsupportedRequest],
    has_results: bool,
    family_seats_added: bool,
    partial: bool = False,
) -> list[str]:
    """How a family car was read and the ignored preferences, shown even with no cars, then,
    when cars are shown, whether they only meet some preferences (065F) and caveats about
    the evidence the conditions used."""
    words = NOTICES[language]
    found = [words["family_seats"]] if family_seats_added else []
    found += [SIGNAL_NOTICES[language][signal] for signal in search.signals]
    ignored = [r.topic for r in unsupported if not r.required]
    found += [
        words["ignored"].format(explanation=EXPLANATIONS[language][topic])
        for topic in dict.fromkeys(ignored)
    ]
    if not has_results:
        return found
    if partial:
        found.append(words["partial"])
    keys = {criterion.key for criterion in criteria_of(search, language)}
    if keys & {"max_price", "min_price", "prefer.max_price"}:
        found.append(words["auction_price"])
    if keys & {"min_mileage_km", "max_mileage_km", "prefer.max_mileage_km"}:
        found.append(words["mileage"])
    if search.uses_catalog:
        found.append(words["catalog"])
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
