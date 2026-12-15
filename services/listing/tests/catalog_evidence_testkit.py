"""Helpers for the 063A catalog evidence tests. Made-up catalog rows only.

Rows are written as a model spec CSV with all 95 source headers, in their source spelling,
and loaded through the real registry loader, so the importer's own parsing and its
lowercasing of header names are part of every test. Listings are copies of one listing the
API created, with only the car card changed, so many can be made quickly.
"""

from __future__ import annotations

import uuid
from typing import Any

from listing.models import Listing
from sqlalchemy import Engine, inspect
from sqlalchemy.orm import Session
from tb_common.vehicle_catalog import vehicle_catalog

MAKE = "598"
YEAR = 2021
FUTURE_COLUMN = "future_column_063a"

# A valid value for every source column of a complete row.
VALID_BY_KIND = {
    "flag": "1",
    "decimal": "0.1234",
    "registry_name": "NAME",
    "code": "7",
}
VALID_ENUM = {
    "sug_degem": "P",
    "automatic_ind": "1",
    "merkav": "הצ'בק",
    "delek_nm": "בנזין",
    "technologiat_hanaa_nm": "הנעה רגילה",
}
VALID_INTEGER = {
    "shnat_yitzur": str(YEAR),
    "nefah_manoa": "1984",
    "mishkal_kolel": "1700",
    "mispar_kariot_avir": "7",
    "mispar_halonot_hashmal": "4",
    "mispar_dlatot": "5",
    "koah_sus": "207",
    "mispar_moshavim": "5",
    "kosher_grira_im_blamim": "1200",
    "kosher_grira_bli_blamim": "600",
    "kvutzat_zihum": "7",
    "ramat_eivzur_betihuty": "6",
}
NAMES = {
    "tozeret_nm": "פולקסווגן גרמניה",
    "degem_nm": "AW12GTI",
    "kinuy_mishari": "POLO",
    "ramat_gimur": "GTI",
    "hanaa_nm": "4X2",
}


def source_header() -> list[str]:
    return [field.source for field in vehicle_catalog().fields] + [FUTURE_COLUMN]


def complete_row(model_code: str, **overrides: str) -> dict[str, str]:
    """A catalog row with a valid value in every column; overrides use source names."""
    row: dict[str, str] = {}
    for field in vehicle_catalog().fields:
        source = field.source
        if source in VALID_ENUM:
            value = VALID_ENUM[source]
        elif field.domain.kind == "enum":
            value = "יצרן"  # the installation sources
        elif source in VALID_INTEGER:
            value = VALID_INTEGER[source]
        else:
            value = NAMES.get(source, VALID_BY_KIND.get(field.domain.kind, "1"))
        row[source] = value
    row.update(tozeret_cd=MAKE, degem_cd=model_code, _id="1", dg_metach_solela="400")
    row[FUTURE_COLUMN] = "inert"
    row.update(overrides)
    return row


# Columns the importer parses into integer table columns. A number too large for them fails
# the whole model_specs load (registry_load COPY), so probes keep those columns short; the
# failure itself is tested on its own.
INTEGER_TABLE_COLUMNS = ("koah_sus", "nefah_manoa", "mishkal_kolel", "mispar_kariot_avir")


def probe_row(model_code: str, raw: str) -> dict[str, str]:
    """The same raw text in every non-key column, to compare both readings on it."""
    row = {source: raw for source in source_header()}
    if len(raw) > 9:
        row.update(dict.fromkeys(INTEGER_TABLE_COLUMNS, ""))
    row.update(tozeret_cd=MAKE, degem_cd=model_code, shnat_yitzur=str(YEAR), sug_degem="P")
    return row


def car_card(model_code: str | None, **overrides: Any) -> dict[str, Any]:
    """A saved car card holding the model key and identity fields, without any specs."""
    car: dict[str, Any] = {
        "make_code": MAKE,
        "model_code": model_code,
        "year": YEAR,
        "model_type": "P",
        "make_he": "פולקסווגן גרמניה",
        "model_he": "AW12GTI",
        "commercial_name": "POLO",
        "trim": "GTI",
        "fuel": "petrol",
    }
    car.update(overrides)
    return {k: v for k, v in car.items() if v is not None}


def copy_listing(
    engine: Engine, template_id: str, car: dict[str, Any], car_year: int | None = YEAR
) -> uuid.UUID:
    """A copy of the template listing with another plate and car card."""
    with Session(engine) as db:
        template = db.get(Listing, uuid.UUID(template_id))
        values = {c.key: getattr(template, c.key) for c in inspect(Listing).column_attrs}
        new_id = uuid.uuid4()
        values.update(
            id=new_id,
            plate=f"9{new_id.int % 10**7:07d}",
            car=car,
            car_year=car_year,
        )
        db.add(Listing(**values))
        db.commit()
    return new_id
