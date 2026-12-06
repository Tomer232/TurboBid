"""Registry body type (`merkav`, Hebrew text) to the F-1 body type (spec 015 F-2).

Built on 6 Dec 2026 from every `merkav` value in the full model spec sheet (102,848 rows,
read through the datastore API); the counts are in docs/data/israel-vehicle-data.md. A value
missing here is `other`, and the load logs it once with its count (registry_sources), so new
values show up in the logs. A blank `merkav` is no body type at all, not `other`.
"""

from __future__ import annotations

from listing.models import BodyType

BODY_TYPE_FROM_HE: dict[str, BodyType] = {
    "סדאן": BodyType.sedan,
    "הצ'בק": BodyType.hatchback,
    "סטיישן": BodyType.station,
    "פנאי-שטח": BodyType.suv,
    "שדה": BodyType.suv,
    "MPV": BodyType.mpv,
    "קופה": BodyType.coupe,
    "קבריולט": BodyType.convertible,
    "תא כפול": BodyType.pickup,
    "תא בודד": BodyType.pickup,
    "קומבי": BodyType.van,
    "ואן/נוסעים": BodyType.van,
    "משא אחוד": BodyType.van,
    "סגור/משלוח": BodyType.van,
}


def body_type_of(merkav: str | None) -> BodyType | None:
    if merkav is None or not merkav.strip():
        return None
    return BODY_TYPE_FROM_HE.get(merkav.strip(), BodyType.other)


def merkav_values(body_types: list[BodyType]) -> list[str]:
    """The registry values that map to any of these body types, `other` excluded."""
    return [value for value, body_type in BODY_TYPE_FROM_HE.items() if body_type in body_types]
