"""Spec 063A: catalog evidence by the exact model key, the same in Python and in SQL.

A1 bindings against the real importer, A2 exact-key scope, refresh and staleness, A3 the
single-listing reading against SQL membership on malformed values, A4 report-only fields,
query counts and a warm timing sample. Catalog rows are made up and go through the real
registry loader (catalog_evidence_testkit).
"""

from __future__ import annotations

import statistics
import time
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from catalog_evidence_testkit import (
    FUTURE_COLUMN,
    MAKE,
    YEAR,
    car_card,
    complete_row,
    copy_listing,
    probe_row,
    source_header,
)
from listing.catalog_evidence import (
    CatalogSnapshot,
    EvidenceState,
    ModelScope,
    catalog_evidence_for_listings,
    catalog_predicate,
    catalog_snapshot,
    catalog_value_subquery,
    listing_catalog_evidence,
    unrecognized_columns,
)
from listing.facts import registry_fact_values
from listing.models import Listing, ModelSpec, Vehicle
from listing.registry import car_card as registry_car_card
from listing.registry_sources import (
    INVALID_FLAGS_EXTRA,
    MODEL_SPECS_COLUMNS,
    SAFETY_FLAGS,
    SPEC_MAPPED_SOURCE,
)
from listing_testkit import make_live, sign_up
from registry_testkit import load
from sqlalchemy import event, select
from sqlalchemy.orm import Session
from tb_common.vehicle_catalog import CatalogError, vehicle_catalog
from tb_common.vehicle_questions import display_value

TODAY = datetime.now(UTC).date()
STALE_DAYS = 3
ROOF = "catalog.halon_bagg_ind"

# Raw texts every reading must agree on (A3): flags, whitespace, unknown tokens, numbers
# that are not whole numbers or not plain digits, the battery sentinel, and installation
# sources.
PROBES = (
    "1",
    "0",
    " 1 ",
    "\t0\t",
    "2",
    "-1",
    "1.0",
    "1e3",
    "abc",
    "לא ידוע",
    "לא ידוע קוד 0",
    "0.01",
    "0.02",
    "5",
    "99999999999",
    "٣",
    "1;DROP TABLE x",
    "יצרן",
    "מקומי",
    "בנזין",
    "4X4",
)


def _model(index: int) -> str:
    return f"7{index:03d}"


@pytest.fixture
def template(client, add_vehicle) -> str:
    """One listing made through the API; the tests copy it with other car cards."""
    sign_up(client)
    add_vehicle("1234567")
    return make_live(client, "1234567")["id"]


def _load(engine, registry_files, rows, today: date = TODAY) -> str:
    registry_files.replace("model_specs", rows, header=source_header())
    _run_id, status = load(engine, registry_files, ["model_specs"], today=today)
    return status.value


def _snapshot(db, today: date = TODAY) -> CatalogSnapshot:
    return catalog_snapshot(db, STALE_DAYS, today)


def _listing(db, listing_id: uuid.UUID) -> Listing:
    return db.get(Listing, listing_id)


class _Statements:
    def __init__(self, engine) -> None:
        self.engine = engine
        self.count = 0

    def __enter__(self) -> _Statements:
        event.listen(self.engine, "before_cursor_execute", self._count)
        return self

    def __exit__(self, *exc) -> None:
        event.remove(self.engine, "before_cursor_execute", self._count)

    def _count(self, *args) -> None:
        self.count += 1


# ---------- A1: bindings against the importer ----------


def test_a1_every_binding_is_where_the_importer_stores_the_column():
    importer_columns = set(MODEL_SPECS_COLUMNS)
    safety_sources = {source: code for code, source in SAFETY_FLAGS.items()}
    for field in vehicle_catalog().fields:
        binding = field.binding
        if binding.store == "extra":
            assert field.source not in SPEC_MAPPED_SOURCE, field.source
            assert binding.name == field.source.lower()
        elif binding.store == "safety":
            assert safety_sources[field.source] == binding.name
            assert field.key == f"safety.{binding.name}"
        elif binding.store in ("key", "column"):
            assert field.source in SPEC_MAPPED_SOURCE, field.source
            assert binding.name in importer_columns, field.source
        else:
            assert field.source == "_id"
    mapped_safety = {f.source for f in vehicle_catalog().fields if f.binding.store == "safety"}
    assert mapped_safety == set(SAFETY_FLAGS.values())


def test_a1_a_complete_row_is_known_in_every_projected_field(engine, registry_files, template, db):
    assert _load(engine, registry_files, [complete_row(_model(1))]) == "ok"
    listing_id = copy_listing(engine, template, car_card(_model(1)))
    evidence = listing_catalog_evidence(db, _listing(db, listing_id), _snapshot(db))
    not_known = {key: e.state for key, e in evidence.items() if e.state != "known"}
    assert not_known == {}
    assert len(evidence) == 85  # the 95 fields less the 10 internal ones
    assert evidence[ROOF].value is True
    assert evidence["seats"].value == 5
    assert evidence["catalog.kamut_CO2"].value == "0.1234"  # precision kept as text
    one = evidence[ROOF]
    assert one.scope == ModelScope(MAKE, _model(1), YEAR, "P")
    assert (one.source, one.catalog_date, one.revision) == ("halon_bagg_ind", TODAY, "063A.1")


def test_a1_unknown_future_columns_stay_inert_and_counted(engine, registry_files, template, db):
    _load(engine, registry_files, [complete_row(_model(1)), complete_row(_model(2))])
    assert unrecognized_columns(db) == {FUTURE_COLUMN: 2}
    listing_id = copy_listing(engine, template, car_card(_model(1)))
    evidence = listing_catalog_evidence(db, _listing(db, listing_id), _snapshot(db))
    assert all(FUTURE_COLUMN not in key for key in evidence)
    with pytest.raises(CatalogError) as raised:
        catalog_predicate(f"catalog.{FUTURE_COLUMN}", "eq", "inert", _snapshot(db))
    assert raised.value.code == "unknown_key"


@pytest.mark.parametrize(
    ("key", "op", "value", "code"),
    [
        (ROOF, "min", 1, "operation_not_allowed"),
        (ROOF, "eq", 1, "type_mismatch"),
        (ROOF, "eq", "true", "type_mismatch"),
        ("seats", "min", "5", "type_mismatch"),
        ("seats", "min", 0, "out_of_domain"),
        ("seats", "min", True, "type_mismatch"),
        ("body_type", "eq", "spaceship", "out_of_domain"),
        ("catalog.kamut_CO2", "max", 100, "operation_not_allowed"),
        ("catalog._id", "eq", "1", "operation_not_allowed"),
        ("catalog.delek_nm", "eq", "1 OR 1=1", "out_of_domain"),
        ("catalog.halon_bagg_ind; DROP TABLE x", "eq", True, "unknown_key"),
    ],
)
def test_a1_unsafe_predicates_fail_closed(key, op, value, code):
    snapshot = CatalogSnapshot(TODAY, True, "063A.1")
    with pytest.raises(CatalogError) as raised:
        catalog_predicate(key, op, value, snapshot)
    assert raised.value.code == code


# ---------- A2: exact key, refresh and staleness ----------


def test_a2_vehicle_type_p_and_m_read_their_own_roof(engine, registry_files, template, db):
    _load(
        engine,
        registry_files,
        [
            complete_row(_model(1), sug_degem="P", halon_bagg_ind="1"),
            complete_row(_model(1), sug_degem="M", halon_bagg_ind="0"),
        ],
    )
    private = copy_listing(engine, template, car_card(_model(1), model_type="P"))
    commercial = copy_listing(engine, template, car_card(_model(1), model_type="M"))
    snapshot = _snapshot(db)
    for listing_id, roof, vehicle_type in (
        (private, True, "private"),
        (commercial, False, "commercial"),
    ):
        evidence = listing_catalog_evidence(db, _listing(db, listing_id), snapshot)
        assert evidence[ROOF].value is roof
        assert evidence["catalog.sug_degem"].value == vehicle_type
    many = catalog_evidence_for_listings(db, [private, commercial], snapshot)
    assert many[private][ROOF].value is True and many[commercial][ROOF].value is False
    with_roof = db.scalars(
        select(Listing.id).where(
            Listing.id.in_([private, commercial]),
            catalog_predicate(ROOF, "eq", True, snapshot),
        )
    ).all()
    assert with_roof == [private]


@pytest.mark.parametrize(
    "card",
    [
        pytest.param({"make_code": None}, id="no-make-code"),
        pytest.param({"model_code": None}, id="no-model-code"),
        pytest.param({"year": None}, id="no-year"),
        pytest.param({"model_type": None}, id="no-model-type"),
        pytest.param({"make_code": "599"}, id="other-make"),
        pytest.param({"year": YEAR + 1}, id="card-year-differs"),
        pytest.param({"year": str(YEAR)}, id="year-as-text"),
    ],
)
def test_a2_each_key_part_is_required_with_no_fallback(engine, registry_files, template, db, card):
    """The catalog has P and M rows for the model and an older year; none may stand in."""
    _load(
        engine,
        registry_files,
        [
            complete_row(_model(1), sug_degem="P"),
            complete_row(_model(1), sug_degem="M"),
            complete_row(_model(1), shnat_yitzur=str(YEAR - 1)),
        ],
    )
    changed = {k: v for k, v in {**car_card(_model(1)), **card}.items() if v is not None}
    listing_id = copy_listing(engine, template, changed)
    snapshot = _snapshot(db)
    single = listing_catalog_evidence(db, _listing(db, listing_id), snapshot)
    many = catalog_evidence_for_listings(db, [listing_id], snapshot)[listing_id]
    for evidence in (single, many):
        assert {e.state for e in evidence.values()} == {EvidenceState.missing}
        assert {e.value for e in evidence.values()} == {None}
        assert evidence[ROOF].scope is None
    matched = db.scalars(
        select(Listing.id).where(
            Listing.id == listing_id, catalog_predicate(ROOF, "eq", True, snapshot)
        )
    ).all()
    assert matched == []


@pytest.mark.parametrize(
    "card",
    [
        pytest.param({"model_type": None}, id="type-absent"),
        pytest.param({"model_type": ""}, id="type-empty"),
        pytest.param({"model_type": " "}, id="type-blank"),
        pytest.param({"model_type": "p"}, id="type-lowercase"),
        pytest.param({"model_type": "X"}, id="type-unknown"),
        pytest.param({"model_type": 5}, id="type-number"),
        pytest.param({"model_type": ["P"]}, id="type-list"),
        pytest.param({"model_type": {"P": 1}}, id="type-object"),
        pytest.param({"make_code": ""}, id="make-empty"),
        pytest.param({"model_code": "  "}, id="model-blank"),
        pytest.param({"make_code": 598}, id="make-number"),
    ],
)
def test_a2_an_incomplete_key_never_matches_an_incomplete_row(
    engine, registry_files, template, db, card
):
    """A catalog row with a blank vehicle type (stored as "") beside its P and M rows: a card
    with a missing, blank or malformed key part reads nothing, and no condition matches it."""
    rows = [
        complete_row(_model(1), sug_degem="", halon_bagg_ind="1"),
        complete_row(_model(1), sug_degem="P", halon_bagg_ind="1"),
        complete_row(_model(1), sug_degem="M", halon_bagg_ind="0"),
    ]
    assert _load(engine, registry_files, rows) == "ok"
    assert db.get(ModelSpec, (MAKE, _model(1), YEAR, "")) is not None
    base = car_card(_model(1))
    base.pop("model_type")
    changed = {k: v for k, v in {**base, **card}.items() if v is not None}
    listing_id = copy_listing(engine, template, changed)
    snapshot = _snapshot(db)
    single = listing_catalog_evidence(db, _listing(db, listing_id), snapshot)
    many = catalog_evidence_for_listings(db, [listing_id], snapshot)[listing_id]
    assert single == many
    for evidence in single.values():
        assert (evidence.state, evidence.value, evidence.scope) == ("missing", None, None)
    for op, value in (("eq", True), ("eq", False)):
        predicate = catalog_predicate(ROOF, op, value, snapshot)
        for condition in (predicate, ~predicate):
            assert (
                db.scalars(select(Listing.id).where(Listing.id == listing_id, condition)).all()
                == []
            ), (op, value)
    assert (
        db.scalar(select(catalog_value_subquery(ROOF, snapshot)).where(Listing.id == listing_id))
        is None
    )


def test_a2_old_card_without_specs_resolves_and_sees_a_refresh_without_republishing(
    engine, registry_files, template, db
):
    _load(engine, registry_files, [complete_row(_model(1), halon_bagg_ind="1")])
    listing_id = copy_listing(engine, template, car_card(_model(1)))
    stored_before = db.execute(
        select(Listing.car, Listing.updated_at).where(Listing.id == listing_id)
    ).one()
    assert "specs" not in stored_before.car
    assert listing_catalog_evidence(db, _listing(db, listing_id), _snapshot(db))[ROOF].value

    tomorrow = TODAY + timedelta(days=1)
    _load(engine, registry_files, [complete_row(_model(1), halon_bagg_ind="0")], tomorrow)
    db.expire_all()
    snapshot = _snapshot(db, tomorrow)
    assert snapshot.data_date == tomorrow
    single = listing_catalog_evidence(db, _listing(db, listing_id), snapshot)
    many = catalog_evidence_for_listings(db, [listing_id], snapshot)[listing_id]
    assert single[ROOF].value is False and many[ROOF].value is False
    assert single[ROOF].catalog_date == tomorrow
    stored_after = db.execute(
        select(Listing.car, Listing.updated_at).where(Listing.id == listing_id)
    ).one()
    assert stored_after == stored_before


def test_a2_a_failed_refresh_keeps_the_last_load_until_it_is_stale(
    engine, registry_files, template, db
):
    _load(engine, registry_files, [complete_row(_model(1))])
    listing_id = copy_listing(engine, template, car_card(_model(1)))
    model_specs = vehicle_catalog().source_dataset
    registry_files.files[model_specs] = registry_files.workdir / "missing.csv"
    _run_id, status = load(engine, registry_files, ["model_specs"], today=TODAY)
    assert status.value == "failed"

    fresh = _snapshot(db, TODAY + timedelta(days=STALE_DAYS))
    assert (fresh.data_date, fresh.fresh) == (TODAY, True)
    assert listing_catalog_evidence(db, _listing(db, listing_id), fresh)[ROOF].value is True

    stale = _snapshot(db, TODAY + timedelta(days=STALE_DAYS + 1))
    assert stale.fresh is False
    single = listing_catalog_evidence(db, _listing(db, listing_id), stale)
    many = catalog_evidence_for_listings(db, [listing_id], stale)[listing_id]
    for evidence in (single, many):
        assert {e.state for e in evidence.values()} == {EvidenceState.stale}
        assert {e.value for e in evidence.values()} == {None}
    for op, value in (("eq", True), ("eq", False)):
        assert (
            db.scalars(select(Listing.id).where(catalog_predicate(ROOF, op, value, stale))).all()
            == []
        )
    never_loaded = CatalogSnapshot(None, False, "063A.1")
    assert listing_catalog_evidence(db, _listing(db, listing_id), never_loaded)[ROOF].state == (
        "stale"
    )


def test_a5_an_out_of_range_integer_fails_the_load_and_keeps_the_last_snapshot(
    engine, registry_files, template, db
):
    """Existing importer behaviour, recorded for 063A A5: one value too large for an integer
    table column fails the whole model_specs load. The previous snapshot stays in use."""
    _load(engine, registry_files, [complete_row(_model(1), halon_bagg_ind="1")])
    listing_id = copy_listing(engine, template, car_card(_model(1)))
    tomorrow = TODAY + timedelta(days=1)
    rows = [complete_row(_model(1), halon_bagg_ind="0", koah_sus="99999999999")]
    assert _load(engine, registry_files, rows, tomorrow) == "failed"
    db.expire_all()
    snapshot = _snapshot(db, tomorrow)
    assert snapshot.data_date == TODAY
    assert listing_catalog_evidence(db, _listing(db, listing_id), snapshot)[ROOF].value is True


# ---------- A3: Python reading equals SQL membership ----------


def _expected(evidence, op: str, value) -> bool:
    if evidence.state != EvidenceState.known:
        return False
    current = evidence.value
    if op == "min":
        return current >= value
    if op == "max":
        return current <= value
    if isinstance(value, list):
        return current in value if op == "eq" else current not in value
    return current == value if op == "eq" else current != value


def _predicate_cases(field, known_values: set) -> list[tuple[str, object]]:
    """Predicates whose answer depends on the value: around every known value."""
    if field.domain.kind == "flag":
        return [("eq", True), ("eq", False)]
    if field.domain.kind == "integer":
        lo, hi = field.domain.min, field.domain.max
        points = {lo, hi} | {v for v in known_values if isinstance(v, int)}
        return [(op, p) for p in sorted(points) for op in ("eq", "min", "max")]
    if field.domain.kind == "enum":
        return [(op, v) for v in field.domain.values for op in field.operations if op != "explain"]
    names = sorted(v for v in known_values if isinstance(v, str)) or ["NAME"]
    return [(op, v) for v in names for op in ("eq", "ne")] + [("eq", names), ("ne", names)]


def test_a3_single_listing_reading_equals_sql_for_every_probe(engine, registry_files, template, db):
    rows = [probe_row(_model(i), raw) for i, raw in enumerate(PROBES)]
    rows += [
        complete_row(_model(100)),
        # Contradictions and pairings, each in an otherwise valid row.
        complete_row(_model(101), delek_nm="דיזל"),  # the listing says petrol
        complete_row(_model(102), ramat_gimur="  gti "),  # same trim, other spacing
        complete_row(
            _model(103),
            bakarat_stiya_menativ_ind="0",  # 62 says manufacturer, 61 says no system
            nitur_merhak_milfanim_ind="1",
            nitur_merhak_milfanim_makor_hatkana="מקומי",
            zihuy_holchey_regel_ind="",
            zihuy_holchey_regel_makor_hatkana="יצרן",
            mispar_moshavim="0",
            merkav="גג נפתח",
            abs_ind="2",
            automatic_ind="1.0",
        ),
    ]
    assert _load(engine, registry_files, rows) == "ok"
    models = [_model(i) for i in range(len(PROBES))] + [_model(i) for i in range(100, 104)]
    ids = [copy_listing(engine, template, car_card(model)) for model in models]
    snapshot = _snapshot(db)

    single = {i: listing_catalog_evidence(db, _listing(db, i), snapshot) for i in ids}
    many = catalog_evidence_for_listings(db, ids, snapshot)
    for listing_id in ids:
        assert many[listing_id] == single[listing_id], listing_id

    for field in vehicle_catalog().fields:
        if not field.filterable:
            continue
        known = {single[i][field.key].value for i in ids} - {None}
        for op, value in _predicate_cases(field, known):
            matched = set(
                db.scalars(
                    select(Listing.id).where(
                        Listing.id.in_(ids), catalog_predicate(field.key, op, value, snapshot)
                    )
                ).all()
            )
            expected = {i for i in ids if _expected(single[i][field.key], op, value)}
            assert matched == expected, (field.key, op, value)
            negated = set(
                db.scalars(
                    select(Listing.id).where(
                        Listing.id.in_(ids), ~catalog_predicate(field.key, op, value, snapshot)
                    )
                ).all()
            )
            known_ids = {i for i in ids if single[i][field.key].state == "known"}
            assert negated == known_ids - expected, (field.key, op, value, "NOT")


def test_a3_malformed_values_never_become_true(engine, registry_files, template, db):
    rows = [probe_row(_model(i), raw) for i, raw in enumerate(PROBES)]
    _load(engine, registry_files, rows)
    snapshot = _snapshot(db)
    by_raw = {
        raw: listing_catalog_evidence(
            db, _listing(db, copy_listing(engine, template, car_card(_model(i)))), snapshot
        )
        for i, raw in enumerate(PROBES)
    }
    flags = [f for f in vehicle_catalog().fields if f.domain.kind == "flag"]
    for raw, evidence in by_raw.items():
        for field in flags:
            reading = evidence[field.key]
            if raw.strip() == "1":
                assert reading.value is True, (raw, field.key)
            elif raw.strip() == "0":
                assert reading.value is False, (raw, field.key)
            elif raw.strip() in ("", "לא ידוע", "לא ידוע קוד 0"):
                assert reading.state == "missing", (raw, field.key)
            else:
                assert reading.state == "invalid", (raw, field.key)
    assert by_raw["0"]["seats"].state == "invalid"  # zero seats is unknown, never a value
    assert by_raw["5"]["seats"].value == 5
    assert by_raw["99999999999"]["seats"].state == "invalid"
    assert by_raw["٣"]["seats"].state == "invalid"
    assert by_raw["0.01"]["catalog.dg_metach_solela"].state == "invalid"
    assert by_raw["0.02"]["catalog.dg_metach_solela"].value == "0.02"
    assert by_raw["לא ידוע קוד 0"]["catalog.tozar"].state == "missing"
    assert by_raw["4X4"]["catalog.hanaa_nm"].value == "4X4"
    # The importer reads a non-whole horsepower as no value: the column is empty (A5).
    assert by_raw["1.0"]["horsepower"].value == 1
    assert by_raw["abc"]["horsepower"].state == "missing"


def test_a3_contradictions_pairings_and_sentinels(engine, registry_files, template, db):
    _load(
        engine,
        registry_files,
        [
            complete_row(_model(101), delek_nm="דיזל"),
            complete_row(
                _model(103),
                bakarat_stiya_menativ_ind="0",
                nitur_merhak_milfanim_ind="1",
                nitur_merhak_milfanim_makor_hatkana="מקומי",
                zihuy_holchey_regel_ind="",
                zihuy_holchey_regel_makor_hatkana="יצרן",
                mispar_moshavim="0",
                abs_ind="2",
                automatic_ind="1.0",
                tozeret_nm="טויוטה יפן",
            ),
        ],
    )
    snapshot = _snapshot(db)
    diesel = listing_catalog_evidence(
        db, _listing(db, copy_listing(engine, template, car_card(_model(101)))), snapshot
    )
    assert diesel["catalog.delek_nm"].state == "conflicting"
    assert diesel["catalog.delek_nm"].value is None
    odd = listing_catalog_evidence(
        db, _listing(db, copy_listing(engine, template, car_card(_model(103)))), snapshot
    )
    assert odd["catalog.bakarat_stiya_menativ_makor_hatkana"].state == "conflicting"
    assert odd["catalog.nitur_merhak_milfanim_makor_hatkana"].value == "local"
    assert odd["catalog.zihuy_holchey_regel_makor_hatkana"].state == "missing"
    assert odd["seats"].state == "invalid"
    assert odd["safety.abs"].state == "invalid"
    assert odd["gearbox"].state == "invalid"
    assert odd["catalog.tozeret_nm"].state == "conflicting"


def test_a3_the_strict_flag_marker_leaves_public_behaviour_unchanged(
    engine, registry_files, client, add_vehicle, db
):
    """The card and registry facts still read `flag`'s non-zero as true (existing behaviour);
    only the catalog evidence sees the marker."""
    row = complete_row(_model(1), abs_ind="2", automatic_ind="1.0")
    _load(engine, registry_files, [row])
    spec = db.get(ModelSpec, (MAKE, _model(1), YEAR, "P"))
    assert spec.extra[INVALID_FLAGS_EXTRA] == {"abs_ind": "2", "automatic_ind": "1.0"}
    assert spec.safety["abs"] is True and spec.gearbox == "automatic"
    add_vehicle("1234568", make_code=MAKE, model_code=_model(1), year=YEAR, model_type="P")
    vehicle = db.get(Vehicle, "1234568")
    card = registry_car_card(db, vehicle)
    assert "abs" in card["specs"]["safety_systems"]
    assert INVALID_FLAGS_EXTRA not in str(card)
    facts = registry_fact_values(card, "1234568", 5)
    assert facts["safety.abs"] is True


# ---------- A4: report-only and internal fields, cost ----------


def test_a4_report_and_internal_fields_explain_but_never_filter():
    catalog = vehicle_catalog()
    snapshot = CatalogSnapshot(TODAY, True, "063A.1")
    for field in catalog.fields:
        if field.policy not in ("R", "I"):
            continue
        assert field.explanation.en and field.explanation.he
        for op, value in (("eq", "1"), ("min", 1), ("max", 1), ("ne", "1")):
            with pytest.raises(CatalogError):
                catalog_predicate(field.key, op, value, snapshot)
    internal = [f.key for f in catalog.fields if f.policy == "I"]
    with pytest.raises(CatalogError) as raised:
        listing_catalog_evidence(None, None, snapshot, keys=internal[:1])
    assert raised.value.code == "internal_field"


def test_a4_display_values_in_both_languages():
    catalog = vehicle_catalog()
    assert display_value(catalog.field(ROOF), True, "en") == "yes"
    assert display_value(catalog.field(ROOF), False, "he") == "לא"
    assert display_value(catalog.field("horsepower"), 207, "he") == '207 כ"ס'
    assert display_value(catalog.field("horsepower"), 207, "en") == "207 hp"
    assert display_value(catalog.field("body_type"), "suv", "en") == "SUV"
    assert display_value(catalog.field("catalog.kamut_CO2"), "0.1234", "en") == "0.1234"
    assert display_value(catalog.field("catalog.dg_metach_solela"), "400", "en") == "400 V"


def test_a4_bounded_queries_for_1_and_201_listings_and_warm_timing(
    engine, registry_files, template, db, capsys
):
    rows = [complete_row(_model(i), halon_bagg_ind=str(i % 2)) for i in range(201)]
    _load(engine, registry_files, rows)
    ids = [copy_listing(engine, template, car_card(_model(i))) for i in range(201)]

    with _Statements(engine) as one:
        snapshot = _snapshot(db)
        listing = _listing(db, ids[0])
        listing_catalog_evidence(db, listing, snapshot)
    with _Statements(engine) as single_set:
        catalog_evidence_for_listings(db, ids[:1], _snapshot(db))
    with _Statements(engine) as full_set:
        evidence = catalog_evidence_for_listings(db, ids, _snapshot(db))
    with _Statements(engine) as filtered:
        snapshot = _snapshot(db)
        matched = db.scalars(
            select(Listing.id).where(
                Listing.id.in_(ids),
                catalog_predicate(ROOF, "eq", True, snapshot),
                catalog_predicate("seats", "min", 5, snapshot),
            )
        ).all()
    assert one.count == 3  # the snapshot, the listing and one primary-key catalog read
    assert single_set.count == 2 and full_set.count == 2 and filtered.count == 2
    assert len(evidence) == 201 and len(matched) == 100

    timings = []
    for _ in range(7):
        started = time.perf_counter()
        catalog_evidence_for_listings(db, ids, _snapshot(db))
        timings.append((time.perf_counter() - started) * 1000)
    filtered_timings = []
    for _ in range(7):
        started = time.perf_counter()
        snapshot = _snapshot(db)
        db.scalars(
            select(Listing.id).where(
                Listing.id.in_(ids), catalog_predicate(ROOF, "eq", True, snapshot)
            )
        ).all()
        filtered_timings.append((time.perf_counter() - started) * 1000)
    with capsys.disabled():
        print(
            f"\n063A warm timing, 201 listings, all 85 fields: median "
            f"{statistics.median(timings):.1f} ms, max {max(timings):.1f} ms; roof filter "
            f"median {statistics.median(filtered_timings):.1f} ms, "
            f"max {max(filtered_timings):.1f} ms"
        )
    assert statistics.median(timings) < 1500


def test_a4_no_network_and_no_model_calls(engine, registry_files, template, db, monkeypatch):
    import httpx

    def _refuse(*args, **kwargs):
        pytest.fail("catalog evidence made an outbound call")

    monkeypatch.setattr(httpx.Client, "send", _refuse)
    monkeypatch.setattr(httpx.AsyncClient, "send", _refuse)
    _load(engine, registry_files, [complete_row(_model(1))])
    listing_id = copy_listing(engine, template, car_card(_model(1)))
    snapshot = _snapshot(db)
    listing_catalog_evidence(db, _listing(db, listing_id), snapshot)
    catalog_evidence_for_listings(db, [listing_id], snapshot)
    with Session(engine) as other:
        other.scalars(select(Listing.id).where(catalog_predicate(ROOF, "eq", True, snapshot)))


def test_a5_value_subquery_orders_known_values_first_for_find(engine, registry_files, template, db):
    """063C's horsepower tie-break: known values descending, unknown last, no join needed."""
    _load(
        engine,
        registry_files,
        [
            complete_row(_model(1), koah_sus="150"),
            complete_row(_model(2), koah_sus="207"),
            complete_row(_model(3), koah_sus=""),
        ],
    )
    ids = [copy_listing(engine, template, car_card(_model(i))) for i in (1, 2, 3)]
    horsepower = catalog_value_subquery("horsepower", _snapshot(db))
    ordered = db.scalars(
        select(Listing.id)
        .where(Listing.id.in_(ids))
        .order_by(horsepower.desc().nulls_last(), Listing.id)
    ).all()
    assert ordered == [ids[1], ids[0], ids[2]]
    with pytest.raises(CatalogError):
        catalog_value_subquery("catalog._id", _snapshot(db))


def test_a4_a_few_keys_for_201_listings_warm_timing(engine, registry_files, template, db):
    keys = [
        ROOF,
        "seats",
        "catalog.mispar_dlatot",
        "body_type",
        "horsepower",
        "safety.reverse_camera",
    ]
    _load(engine, registry_files, [complete_row(_model(i)) for i in range(201)])
    ids = [copy_listing(engine, template, car_card(_model(i))) for i in range(201)]
    catalog_evidence_for_listings(db, ids, _snapshot(db), keys)
    timings = []
    for _ in range(7):
        started = time.perf_counter()
        catalog_evidence_for_listings(db, ids, _snapshot(db), keys)
        timings.append((time.perf_counter() - started) * 1000)
    print(
        f"\n063A warm timing, 201 listings, {len(keys)} keys: median "
        f"{statistics.median(timings):.1f} ms, max {max(timings):.1f} ms"
    )
    assert statistics.median(timings) < 1500
