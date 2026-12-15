"""How buyers write car makes and model names in the other language.

The registry names a make in Hebrew ("פולקסווגן גרמניה") and a model in Latin letters
("POLO"), while a buyer writes either in either language: "Does this Volkswagen Polo have a
sunroof?" or "לפולו הזאת יש סאנרוף?". Only the spellings below are known; any other name is
unknown and is never guessed by transliteration.

Listing-service reads a watched make through `HEBREW_MAKE_NAMES` and `ENGLISH_MAKE_ALIASES`
(056I); agent-service reads both tables to recognise the car's own name in a question (063B).
"""

from __future__ import annotations

# Make key (`live_match.make_key` of the registry's English name) to its Hebrew spellings.
# The first spelling of each make is the one a watch chip shows.
HEBREW_MAKE_NAMES: dict[str, tuple[str, ...]] = {
    "alfa_romeo": ("אלפא רומיאו",),
    "audi": ("אאודי", "אודי"),
    "bmw": ("ב.מ.וו", "במוו", "בי אם וו"),
    "chery": ("צ׳רי",),
    "chevrolet": ("שברולט",),
    "citroen": ("סיטרואן",),
    "cupra": ("קופרה",),
    "dacia": ("דאצ׳יה", "דאציה"),
    "daihatsu": ("דייהטסו",),
    "dodge": ("דודג׳",),
    "fiat": ("פיאט",),
    "ford": ("פורד",),
    "geely": ("ג׳ילי",),
    "honda": ("הונדה",),
    "hyundai": ("יונדאי",),
    "isuzu": ("איסוזו",),
    "jaguar": ("יגואר",),
    "jeep": ("ג׳יפ",),
    "kia": ("קיה",),
    "land_rover": ("לנד רובר",),
    "lexus": ("לקסוס",),
    "mazda": ("מאזדה", "מזדה"),
    "mercedes_benz": ("מרצדס", "מרצדס בנץ", "בנץ"),
    "mg": ("אם ג׳י",),
    "mini": ("מיני",),
    "mitsubishi": ("מיצובישי",),
    "nissan": ("ניסאן", "ניסן"),
    "opel": ("אופל",),
    "peugeot": ("פיג׳ו", "פיז׳ו", "פג׳ו"),
    "polestar": ("פולסטאר",),
    "porsche": ("פורשה",),
    "renault": ("רנו",),
    "seat": ("סיאט",),
    "skoda": ("סקודה",),
    "smart": ("סמארט",),
    "ssangyong": ("סאנגיונג",),
    "subaru": ("סובארו",),
    "suzuki": ("סוזוקי",),
    "tesla": ("טסלה",),
    "toyota": ("טויוטה",),
    "volkswagen": ("פולקסווגן", "פולקסוואגן"),
    "volvo": ("וולוו",),
}

# Short English names buyers use for a make, to its make key.
ENGLISH_MAKE_ALIASES: dict[str, str] = {
    "vw": "volkswagen",
    "mercedes": "mercedes_benz",
    "benz": "mercedes_benz",
    "chevy": "chevrolet",
}

# A model's registry commercial name to its Hebrew spellings, for common models sold in
# Israel whose name is one word.
HEBREW_MODEL_NAMES: dict[str, tuple[str, ...]] = {
    "ARONA": ("ארונה",),
    "ASTRA": ("אסטרה",),
    "ATECA": ("אטקה",),
    "CAMRY": ("קאמרי",),
    "CIVIC": ("סיוויק", "סיביק"),
    "CLIO": ("קליאו",),
    "COROLLA": ("קורולה",),
    "CORSA": ("קורסה",),
    "ELANTRA": ("אלנטרה",),
    "FABIA": ("פאביה",),
    "FIESTA": ("פיאסטה",),
    "FOCUS": ("פוקוס",),
    "FORESTER": ("פורסטר",),
    "GOLF": ("גולף",),
    "IBIZA": ("איביזה",),
    "IMPREZA": ("אימפרזה",),
    "IONIQ": ("איוניק",),
    "KAROQ": ("קארוק",),
    "KODIAQ": ("קודיאק",),
    "KONA": ("קונה",),
    "KUGA": ("קוגה",),
    "LEON": ("לאון",),
    "MEGANE": ("מגאן",),
    "MICRA": ("מיקרה",),
    "NIRO": ("נירו",),
    "OCTAVIA": ("אוקטביה", "אוקטאביה"),
    "OUTLANDER": ("אאוטלנדר",),
    "PASSAT": ("פאסאט", "פסאט"),
    "PICANTO": ("פיקנטו",),
    "POLO": ("פולו",),
    "PRIUS": ("פריוס",),
    "QASHQAI": ("קשקאי",),
    "SORENTO": ("סורנטו",),
    "SPORTAGE": ("ספורטאז׳",),
    "SUPERB": ("סופרב",),
    "SWIFT": ("סוויפט",),
    "TIGUAN": ("טיגואן",),
    "TUCSON": ("טוסון",),
    "YARIS": ("יאריס",),
}


def name_spellings() -> list[tuple[str, ...]]:
    """Every known make and model name with all its spellings in both languages, one tuple
    per name: ("volkswagen", "vw", "פולקסווגן", "פולקסוואגן"), ("POLO", "פולו")."""
    makes = [
        (
            key.replace("_", " "),
            *(alias for alias, make in ENGLISH_MAKE_ALIASES.items() if make == key),
            *hebrew,
        )
        for key, hebrew in HEBREW_MAKE_NAMES.items()
    ]
    models = [(latin, *hebrew) for latin, hebrew in HEBREW_MODEL_NAMES.items()]
    return makes + models
