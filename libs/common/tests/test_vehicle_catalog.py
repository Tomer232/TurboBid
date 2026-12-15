"""Spec 063A A1: the vehicle catalog dictionary names exactly the 95 Ministry columns, in two
languages, with a safe policy for each, and refuses anything it does not list."""

from __future__ import annotations

import copy
import hashlib
import json
from importlib.resources import files

import pytest
from pydantic import ValidationError
from tb_common.vehicle_catalog import (
    CatalogError,
    VehicleCatalog,
    read_catalog_text,
    vehicle_catalog,
)

pytestmark = pytest.mark.nodb

# The pinned content of revision 063A.2 (065F added two signals). Changing the dictionary
# means a new revision, so parser caches and stored answers can tell the two apart.
REVISION = "063A.2"
REVISION_DIGEST = "216f9938ba393f7f2a4a02980e0e0577c2579e3efee7cd7026773a3dd57ff5f3"

# docs/specs/063/fields.md, frozen by hand: number, exact source name, policy and labels.
# Independent of the dictionary file and of the import fixtures.
FIELDS_MD = (
    (1, "_id", "I", "Source row ID", "מזהה שורה"),
    (2, "sug_degem", "T", "Vehicle type", "סוג דגם"),
    (3, "tozeret_cd", "I", "Make code", "קוד תוצר"),
    (4, "tozeret_nm", "T", "Manufacturer label", "שם תוצר"),
    (5, "tozeret_eretz_nm", "T", "Country of manufacture", "ארץ ייצור"),
    (6, "tozar", "T", "Brand", "מותג"),
    (7, "degem_cd", "I", "Model code", "קוד דגם"),
    (8, "degem_nm", "T", "Model designation", "דגם טכני"),
    (9, "shnat_yitzur", "N", "Manufacture year", "שנת ייצור"),
    (10, "kvuzat_agra_cd", "T", "Fee group", "קבוצת אגרה"),
    (11, "nefah_manoa", "N", "Engine displacement", "נפח מנוע"),
    (12, "mishkal_kolel", "N", "Maximum gross weight", "משקל כולל מותר"),
    (13, "gova", "R", "Reported height", "גובה"),
    (14, "hanaa_cd", "I", "Drive configuration code", "קוד הנעה"),
    (15, "hanaa_nm", "T", "Drive configuration e.g. 4x4", "תצורת הנעה"),
    (16, "mazgan_ind", "B", "Air conditioning", "מזגן"),
    (17, "abs_ind", "B", "ABS", "מערכת למניעת נעילת גלגלים"),
    (18, "kariot_avir_source", "I", "Original airbag entry", "רישום מקורי של כריות אוויר"),
    (19, "mispar_kariot_avir", "N", "Airbag count", "מספר כריות אוויר"),
    (20, "hege_koah_ind", "B", "Power steering", "הגה כוח"),
    (21, "automatic_ind", "B", "Automatic gearbox", "גיר אוטומטי"),
    (
        22,
        "halonot_hashmal_source",
        "I",
        "Original power window entry",
        "רישום מקורי של חלונות חשמל",
    ),
    (23, "mispar_halonot_hashmal", "N", "Power window count", "מספר חלונות חשמל"),
    (24, "halon_bagg_ind", "B", "Sunroof (roof window)", "חלון בגג"),
    (25, "galgaley_sagsoget_kala_ind", "B", "Alloy wheels", "חישוקי סגסוגת קלה"),
    (26, "argaz_ind", "B", "Cargo box", "ארגז מטען"),
    (27, "merkav", "T", "Body style", "מרכב"),
    (28, "ramat_gimur", "T", "Trim", "רמת גימור"),
    (29, "delek_cd", "I", "Fuel code", "קוד דלק"),
    (30, "delek_nm", "T", "Fuel name", "סוג דלק"),
    (31, "mispar_dlatot", "N", "Door count", "מספר דלתות"),
    (32, "koah_sus", "N", "Horsepower", "כוח סוס"),
    (33, "mispar_moshavim", "N", "Seat count", "מספר מושבים"),
    (34, "bakarat_yatzivut_ind", "B", "Stability control", "בקרת יציבות"),
    (35, "kosher_grira_im_blamim", "N", "Braked towing capacity", "כושר גרירה עם בלמים"),
    (36, "kosher_grira_bli_blamim", "N", "Unbraked towing capacity", "כושר גרירה ללא בלמים"),
    (37, "sug_tkina_cd", "I", "Approval standard code", "קוד תקינה"),
    (38, "sug_tkina_nm", "T", "Approval standard", "סוג תקינה"),
    (39, "sug_mamir_cd", "I", "Converter code", "קוד ממיר"),
    (40, "sug_mamir_nm", "T", "Converter type", "סוג ממיר"),
    (41, "technologiat_hanaa_cd", "I", "Propulsion code", "קוד טכנולוגיית הנעה"),
    (42, "technologiat_hanaa_nm", "T", "Propulsion technology", "טכנולוגיית הנעה"),
    (43, "kamut_CO2", "R", "Reported CO2 emissions", "פליטת CO2"),
    (44, "kamut_NOX", "R", "Reported NOx emissions", "פליטת NOx"),
    (45, "kamut_PM10", "R", "Reported PM10 emissions", "פליטת PM10"),
    (46, "kamut_HC", "R", "Reported HC emissions", "פליטת HC"),
    (47, "kamut_HC_NOX", "R", "Reported HC + NOx emissions", "פליטת HC + NOx"),
    (48, "kamut_CO", "R", "Reported CO emissions", "פליטת CO"),
    (49, "kamut_CO2_city", "R", "Reported CO2 emissions city", "פליטת CO2 בעיר"),
    (50, "kamut_NOX_city", "R", "Reported NOx emissions city", "פליטת NOx בעיר"),
    (51, "kamut_PM10_city", "R", "Reported PM10 emissions city", "פליטת PM10 בעיר"),
    (52, "kamut_HC_city", "R", "Reported HC emissions city", "פליטת HC בעיר"),
    (53, "kamut_CO_city", "R", "Reported CO emissions city", "פליטת CO בעיר"),
    (54, "kamut_CO2_hway", "R", "Reported CO2 emissions highway", "פליטת CO2 בכביש בין עירוני"),
    (55, "kamut_NOX_hway", "R", "Reported NOx emissions highway", "פליטת NOx בכביש בין עירוני"),
    (56, "kamut_PM10_hway", "R", "Reported PM10 emissions highway", "פליטת PM10 בכביש בין עירוני"),
    (57, "kamut_HC_hway", "R", "Reported HC emissions highway", "פליטת HC בכביש בין עירוני"),
    (58, "kamut_CO_hway", "R", "Reported CO emissions highway", "פליטת CO בכביש בין עירוני"),
    (59, "madad_yarok", "R", "Green index", "מדד ירוק"),
    (60, "kvutzat_zihum", "N", "Pollution group", "קבוצת זיהום"),
    (61, "bakarat_stiya_menativ_ind", "B", "Lane departure warning", "התרעה על סטייה מנתיב"),
    (
        62,
        "bakarat_stiya_menativ_makor_hatkana",
        "T",
        "Lane warning installation source",
        "מקור התקנת התרעת סטייה",
    ),
    (63, "nitur_merhak_milfanim_ind", "B", "Following distance monitor", "ניטור מרחק מלפנים"),
    (
        64,
        "nitur_merhak_milfanim_makor_hatkana",
        "T",
        "Distance monitor installation source",
        "מקור התקנת ניטור מרחק",
    ),
    (65, "zihuy_beshetah_nistar_ind", "B", "Blind spot detection", "זיהוי שטח מת"),
    (66, "bakarat_shyut_adaptivit_ind", "B", "Adaptive cruise control", "בקרת שיוט אדפטיבית"),
    (67, "zihuy_holchey_regel_ind", "B", "Pedestrian detection", "זיהוי הולכי רגל"),
    (
        68,
        "zihuy_holchey_regel_makor_hatkana",
        "T",
        "Pedestrian detection installation source",
        "מקור התקנת זיהוי הולכי רגל",
    ),
    (69, "maarechet_ezer_labalam_ind", "B", "Brake assist", "סיוע בבלימה"),
    (70, "matzlemat_reverse_ind", "B", "Reverse camera", "מצלמת רוורס"),
    (
        71,
        "hayshaney_lahatz_avir_batzmigim_ind",
        "B",
        "Tyre pressure monitoring",
        "ניטור לחץ אוויר בצמיגים",
    ),
    (72, "hayshaney_hagorot_ind", "B", "Seat belt sensors", "חיישני חגורות"),
    (73, "nikud_betihut", "R", "Safety points", "ניקוד בטיחות"),
    (74, "ramat_eivzur_betihuty", "N", "Safety equipment level", "רמת אבזור בטיחותי"),
    (
        75,
        "teura_automatit_benesiya_kadima_ind",
        "B",
        "Automatic forward lighting",
        "תאורה אוטומטית בנסיעה קדימה",
    ),
    (
        76,
        "shlita_automatit_beorot_gvohim_ind",
        "B",
        "Automatic high beams",
        "אורות גבוהים אוטומטיים",
    ),
    (
        77,
        "shlita_automatit_beorot_gvohim_makor_hatkana",
        "T",
        "High beam installation source",
        "מקור התקנת בקרת אורות גבוהים",
    ),
    (
        78,
        "zihuy_matzav_hitkarvut_mesukenet_ind",
        "B",
        "Forward collision warning",
        "התרעה על סכנת התנגשות מלפנים",
    ),
    (79, "zihuy_tamrurey_tnua_ind", "B", "Traffic sign recognition", "זיהוי תמרורים"),
    (80, "zihuy_rechev_do_galgali", "B", "Two wheeler detection", "זיהוי רכב דו גלגלי"),
    (
        81,
        "zihuy_tamrurey_tnua_makor_hatkana",
        "T",
        "Sign recognition installation source",
        "מקור התקנת זיהוי תמרורים",
    ),
    (82, "CO2_WLTP", "R", "WLTP CO2", "פליטת CO2 לפי WLTP"),
    (83, "HC_WLTP", "R", "WLTP HC", "פליטת HC לפי WLTP"),
    (84, "PM_WLTP", "R", "WLTP PM", "פליטת PM לפי WLTP"),
    (85, "NOX_WLTP", "R", "WLTP NOx", "פליטת NOx לפי WLTP"),
    (86, "CO_WLTP", "R", "WLTP CO", "פליטת CO לפי WLTP"),
    (87, "CO2_WLTP_NEDC", "R", "WLTP CO2 converted to NEDC", "פליטת CO2 בהמרה לתקן NEDC"),
    (88, "bakarat_stiya_activ_s", "B", "Active lane keeping", "שמירה אקטיבית על נתיב"),
    (
        89,
        "blima_otomatit_nesia_leahor",
        "B",
        "Automatic reverse braking",
        "בלימה אוטומטית בנסיעה לאחור",
    ),
    (90, "bakarat_mehirut_isa", "B", "Intelligent speed assistance", "בקרת מהירות חכמה"),
    (
        91,
        "blimat_hirum_lifnei_holhei_regel_ofanaim",
        "B",
        "Pedestrian and cyclist emergency braking",
        "בלימת חירום להולכי רגל ורוכבי אופניים",
    ),
    (
        92,
        "hitnagshut_cad_shetah_met",
        "B",
        "Blind spot collision intervention",
        "מניעת התנגשות צד בשטח מת",
    ),
    (93, "alco_lock", "R", "Alcohol interlock indicator", "סימון אלקולוק"),
    (94, "dg_metach_solela", "R", "Reported battery voltage", "מתח סוללה"),
    (95, "kinuy_mishari", "T", "Commercial model name", "כינוי מסחרי"),
)


def _document() -> dict:
    return json.loads(read_catalog_text())


def _invalid(change) -> None:
    document = _document()
    change(document)
    with pytest.raises(ValidationError):
        VehicleCatalog.model_validate(document)


def _field(document: dict, source: str) -> dict:
    return next(f for f in document["fields"] if f["source"] == source)


def test_a1_exactly_the_95_names_with_case_policies_and_labels():
    catalog = vehicle_catalog()
    actual = [(f.number, f.source, f.policy, f.label.en, f.label.he) for f in catalog.fields]
    assert actual == list(FIELDS_MD)
    sources = [f.source for f in catalog.fields]
    assert len(set(sources)) == 95
    assert {"kamut_CO2", "CO2_WLTP", "_id"} <= set(sources)
    assert "kamut_co2" not in sources  # case is part of the name


def test_a1_every_field_has_both_languages_a_policy_and_a_binding():
    for field in vehicle_catalog().fields:
        for text in (field.label, field.explanation, field.caveat):
            assert text.en.strip() and text.he.strip(), field.source
        assert field.aliases.en and field.aliases.he, field.source
        if field.binding.store == "extra":
            # The importer lowercases header names before storing them.
            assert field.binding.name == field.source.lower(), field.source
        if field.policy == "N":
            assert field.unit and field.domain.min is not None, field.source
        if field.policy == "R" and field.type == "decimal":
            assert field.unit, field.source


def test_a1_added_keys_are_catalog_source_names_and_existing_keys_are_reused():
    catalog = vehicle_catalog()
    assert catalog.by_source("halon_bagg_ind").key == "catalog.halon_bagg_ind"
    assert catalog.by_source("kamut_CO2").key == "catalog.kamut_CO2"
    existing = {
        "mispar_moshavim": "seats",
        "koah_sus": "horsepower",
        "nefah_manoa": "engine_cc",
        "mispar_kariot_avir": "airbags",
        "mishkal_kolel": "weight_kg",
        "merkav": "body_type",
        "automatic_ind": "gearbox",
        "technologiat_hanaa_nm": "drive_technology",
        "shnat_yitzur": "year",
        "matzlemat_reverse_ind": "safety.reverse_camera",
        "blima_otomatit_nesia_leahor": "safety.reverse_auto_braking",
    }
    for source, key in existing.items():
        assert catalog.by_source(source).key == key


def test_a1_the_revision_is_pinned_to_its_content():
    document = _document()
    digest = hashlib.sha256(
        json.dumps(document, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    assert document["revision"] == REVISION
    assert digest == REVISION_DIGEST, "the dictionary changed: bump its revision and digest"


def test_a1_the_data_file_ships_inside_the_package():
    assert (files("tb_common") / "vehicle_catalog.json").is_file()


def test_a1_unknown_names_fail_closed():
    catalog = vehicle_catalog()
    with pytest.raises(CatalogError) as raised:
        catalog.field("catalog.halon_bagg_IND")
    assert raised.value.code == "unknown_key"
    with pytest.raises(CatalogError):
        catalog.by_source("new_future_column")
    assert catalog.resolve_alias("halon_bagg_ind; DROP TABLE", "en") is None


@pytest.mark.parametrize(
    "change",
    [
        pytest.param(lambda d: d["fields"].pop(), id="94-fields"),
        pytest.param(lambda d: d["fields"].append(copy.deepcopy(d["fields"][0])), id="duplicate"),
        pytest.param(
            lambda d: _field(d, "kamut_CO2").update(operations=["explain", "report", "min"]),
            id="r-filter",
        ),
        pytest.param(
            lambda d: _field(d, "_id").update(operations=["explain", "eq"]), id="i-filter"
        ),
        pytest.param(
            lambda d: _field(d, "halon_bagg_ind").update(operations=["explain", "eq", "min"]),
            id="b-range",
        ),
        pytest.param(
            lambda d: _field(d, "mazgan_ind")["aliases"]["en"].append("Sunroof"),
            id="alias-collision",
        ),
        pytest.param(
            lambda d: _field(d, "bakarat_stiya_menativ_makor_hatkana").update(
                paired_with="no_such_column"
            ),
            id="unknown-pair",
        ),
        pytest.param(lambda d: _field(d, "gova").update(unit=None), id="r-without-unit"),
        pytest.param(lambda d: _field(d, "tozar").update(key="tozar"), id="bare-added-key"),
        pytest.param(lambda d: d.update(revision="latest"), id="revision"),
        pytest.param(lambda d: _field(d, "tozar").update(sql="1=1"), id="unknown-property"),
    ],
)
def test_a1_an_unsafe_or_inconsistent_dictionary_is_refused(change):
    _invalid(change)


def test_a1_aliases_resolve_in_both_languages_and_ambiguity_is_not_guessed():
    catalog = vehicle_catalog()
    for phrase in ("sunroof", "Sun Roof", "moonroof", "roof window"):
        assert catalog.resolve_alias(phrase, "en").key == "catalog.halon_bagg_ind"
    for phrase in ("גג שמש", "חלון בגג", "סאנרוף", "סאן רוף"):
        assert catalog.resolve_alias(phrase, "he").key == "catalog.halon_bagg_ind"
    assert catalog.resolve_alias("reversing camera", "en").key == "safety.reverse_camera"
    assert catalog.resolve_alias("מצלמת רוורס", "he").key == "safety.reverse_camera"
    assert catalog.resolve_alias("גג נפתח", "he") is None
    assert catalog.resolve_alias("panoramic roof", "en") is None
    ambiguous = {p.phrase for p in catalog.phrases.ambiguous}
    assert "גג נפתח" in ambiguous


def test_a6_parser_vocabulary_offers_only_filterable_fields():
    vocabulary = {entry["key"]: entry for entry in vehicle_catalog().parser_vocabulary()}
    policies = {entry["policy"] for entry in vocabulary.values()}
    assert policies == {"B", "T", "N"}
    assert "catalog.kamut_CO2" not in vocabulary and "catalog._id" not in vocabulary
    assert vocabulary["catalog.halon_bagg_ind"]["operations"] == ["eq"]
    assert vocabulary["catalog.kosher_grira_im_blamim"]["range"] == [1, 10000]
    assert vocabulary["catalog.kosher_grira_im_blamim"]["unit"] == "kg"
    assert vocabulary["catalog.bakarat_stiya_menativ_makor_hatkana"]["requires"] == (
        "safety.lane_departure_warning"
    )
    assert "סאנרוף" in vocabulary["catalog.halon_bagg_ind"]["he"]


def test_a4_raw_equipment_entries_route_to_the_normalized_counts():
    definitions = {d["source"]: d for d in vehicle_catalog().definitions("he")}
    assert definitions["kariot_avir_source"]["use_instead"] == "airbags"
    assert definitions["halonot_hashmal_source"]["use_instead"] == (
        "catalog.mispar_halonot_hashmal"
    )
    assert definitions["halon_bagg_ind"]["label"] == "חלון בגג"


def test_a6_signals_use_dictionary_keys_only():
    catalog = vehicle_catalog()
    signals = {signal.id for signal in catalog.signals}
    assert signals == {
        "family_access",
        "larger_body",
        "performance",
        "parking",
        "night",
        "highway",
        "compact",
        "affordability",
    }
    for signal in catalog.signals:
        for condition in signal.any_of:
            assert condition.op in catalog.field(condition.key).operations
