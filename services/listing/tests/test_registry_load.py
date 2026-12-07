"""The registry load: spec 014 G-1 to G-7, G-11 to G-13, NF-39 (AC-1, AC-5 to AC-11,
AC-15 to AC-17, AC-20)."""

from __future__ import annotations

import csv
import io
import json
import logging
import threading
import time
import urllib.error
import urllib.parse
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from listing import registry_download, registry_load
from listing.models import History, Mileage, Ownership, Vehicle
from listing.registry import lookup_plate
from listing.registry_load import Hooks, check_count, read_rows
from listing.registry_sources import (
    DATASET_NAMES,
    LoadStats,
    normalize_vin,
    original_use,
    owner_type,
    parse_year_month,
)
from registry_testkit import (
    PLATE_DRIVING_SCHOOL,
    PLATE_NEVER_TESTED,
    PLATE_OK,
    PLATE_UNMAPPED_MAKE,
    load,
)
from sqlalchemy import Engine, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session


def _today() -> date:
    return datetime.now(UTC).date()


def _count(engine, table: str) -> int:
    with engine.connect() as conn:
        return conn.execute(text(f"SELECT count(*) FROM registry.{table}")).scalar_one()  # noqa: S608


def _datasets(engine) -> dict[str, dict]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT * FROM registry.datasets")).mappings().all()
    return {r["name"]: dict(r) for r in rows}


def _run(engine, run_id) -> dict:
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT * FROM registry.load_runs WHERE id = :id"), {"id": run_id}
        ).mappings()
        return dict(row.one())


# ---------- AC-1 ----------


def test_ac1_fixture_load_fills_every_table(engine, registry_files):
    """AC-1 / G-1, G-2, G-5.a, G-12: every table filled; one datasets row per dataset, ok,
    with a row count and today's data_date."""
    run_id, status = load(engine, registry_files)
    assert status.value == "ok"
    for table in (
        "vehicles",
        "mileage",
        "ownership",
        "recalls",
        "recall_campaigns",
        "model_specs",
        "list_prices",
        "plate_status",
        "licensed_garages",
    ):
        assert _count(engine, table) > 0, table
    datasets = _datasets(engine)
    assert set(datasets) == set(DATASET_NAMES)
    for name, d in datasets.items():
        assert d["last_status"] == "ok", (name, d["last_error"])
        assert d["row_count"] > 0
        assert d["data_date"] == _today()
        assert d["last_error"] is None
    assert datasets["vehicles"]["row_count"] == 6
    assert datasets["inactive"]["row_count"] == 3  # both inactive files are one status list
    run = _run(engine, run_id)
    assert run["status"] == "ok" and run["finished_at"] is not None
    assert set(run["results"]) == set(DATASET_NAMES)


def test_g12_licensed_garages_one_row_per_garage_with_trades(engine, loaded):
    """G-12: one row per licence number, its licensed trades gathered."""
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT licence_number, trades_he FROM registry.licensed_garages ORDER BY 1")
        ).all()
    assert [r[0] for r in rows] == [16, 17]
    assert sorted(rows[0][1]) == ["מכונאות רכב בנזין", "מכונאות רכב דיזל"]


def test_nf39b_files_deleted_after_a_good_load(engine, loaded):
    """NF-39.b: downloaded files are deleted after a successful load of that dataset."""
    downloads = loaded.workdir / "downloads"
    assert loaded.fetched  # the loader did download (from fixtures)
    assert list(downloads.glob("*.csv")) == []


# ---------- normalisation (G-7): AC-4 storage, AC-5, AC-6 ----------


def test_ac4_zero_km_stored_as_null_never_tested(engine, loaded, db):
    """AC-4 / G-7.d: kilometer_test_aharon = 0 is stored as null with never_tested true."""
    row = db.get(Mileage, PLATE_NEVER_TESTED)
    assert row.last_test_km is None
    assert row.never_tested is True
    assert db.get(Mileage, PLATE_OK).never_tested is False


def test_ac5_owner_types_and_original_use(engine, loaded, db):
    """AC-5 / G-7.b, G-7.c: both leasing spellings -> leasing; the driving-school value with
    its stray quote -> driving_school; an invented owner type -> other, and the load is ok."""
    assert db.get(Vehicle, PLATE_NEVER_TESTED).owner_type == "leasing"  # ליסינג (vehicles)
    periods = db.scalars(select(Ownership).where(Ownership.plate == PLATE_OK)).all()
    assert {p.start_month: p.owner_type for p in periods} == {
        "2019-04": "private",
        "2021-04": "leasing",  # החכר (ownership timeline)
    }
    school = db.get(Mileage, PLATE_DRIVING_SCHOOL)
    assert school.original_use == "driving_school"
    assert school.original_use_he == 'ביס לנהיגה"'
    invented = db.get(Ownership, (PLATE_DRIVING_SCHOOL, "2019-05"))
    assert invented.owner_type == "other"
    assert invented.owner_type_he == "סוג בעלות בדוי"
    assert _datasets(engine)["ownership"]["last_status"] == "ok"


@pytest.mark.nodb
def test_ac5_mapping_functions():
    """AC-5 / G-7.b, G-7.c at the function level, unknown values counted once each."""
    stats = LoadStats()
    assert owner_type("ליסינג", stats).value == "leasing"
    assert owner_type("החכר", stats).value == "leasing"
    assert owner_type("משהו", stats).value == "other"
    assert original_use('ביס לנהיגה"', stats).value == "driving_school"
    assert original_use("ביס  לנהיגה", stats).value == "driving_school"
    assert original_use("", stats) is None
    assert stats.unmapped["owner_type"] == {"משהו": 1}


def test_ac6_vin_normalised_with_raw_kept(engine, loaded, db):
    """AC-6 / G-7.a: an 18-character VIN with a dash is stored normalised, original kept."""
    car = db.get(Vehicle, PLATE_NEVER_TESTED)
    assert car.vin_raw == "jtd-KB3FU30300002X"
    assert len(car.vin_raw) == 18
    assert car.vin == "JTDKB3FU30300002X"


@pytest.mark.nodb
def test_g7a_normalize_vin():
    assert normalize_vin(" ab-12 34.x ") == "AB1234X"
    assert normalize_vin("--") is None


def test_g7f_unparsed_dates_are_null_and_counted(engine, loaded, db):
    """G-7.f: a date that does not parse is null and counted; the load still succeeds."""
    car = db.get(Vehicle, PLATE_DRIVING_SCHOOL)
    assert car.last_test_date is None
    assert car.first_registration is None  # "2019-13"
    result = _run_results(engine)["vehicles"]
    assert result["status"] == "ok"
    assert result["unparsed"] == {"last_test_date": 1, "first_registration": 1}
    assert db.get(Vehicle, PLATE_OK).first_registration == "2019-04"  # "2019-4"


@pytest.mark.nodb
def test_g7f_year_month_forms():
    stats = LoadStats()
    assert parse_year_month("2019-4", "x", stats) == "2019-04"
    assert parse_year_month("201904", "x", stats) == "2019-04"
    assert parse_year_month("2019-13", "x", stats) is None
    assert stats.unparsed["x"] == 1


def _run_results(engine) -> dict:
    with engine.connect() as conn:
        return conn.execute(
            text("SELECT results FROM registry.load_runs ORDER BY started_at DESC LIMIT 1")
        ).scalar_one()


# ---------- the check (G-3): AC-7, AC-8 ----------


def test_ac7_empty_vehicles_file_keeps_yesterday(engine, loaded, db):
    """AC-7 / G-3.b, G-3.c: an empty vehicles file leaves vehicles unchanged, marks the
    dataset failed, the other datasets still load, and the run is partial."""
    before = _datasets(engine)["vehicles"]
    loaded.replace("vehicles", [])
    run_id, status = load(engine, loaded)
    assert status.value == "partial"
    assert _count(engine, "vehicles") == 6
    after = _datasets(engine)
    assert after["vehicles"]["last_status"] == "failed"
    assert "empty" in after["vehicles"]["last_error"]
    assert after["vehicles"]["row_count"] == before["row_count"]
    assert after["vehicles"]["data_date"] == before["data_date"]
    for name in DATASET_NAMES:
        if name != "vehicles":
            assert after[name]["last_status"] == "ok", name
    run = _run(engine, run_id)
    assert run["status"] == "partial"
    assert run["results"]["vehicles"]["status"] == "failed"
    assert lookup_plate(db, PLATE_OK).outcome.value == "ok"


def test_ac8_vehicles_file_with_half_the_rows_is_rejected(engine, loaded):
    """AC-8 / G-3.b: 50% fewer rows is outside the 10% rule: rejected the same way."""
    loaded.edit("vehicles", lambda rows: rows[:3])
    _run_id, status = load(engine, loaded)
    assert status.value == "partial"
    assert _count(engine, "vehicles") == 6
    d = _datasets(engine)["vehicles"]
    assert d["last_status"] == "failed"
    assert "within 10%" in d["last_error"]


@pytest.mark.nodb
def test_g3b_check_rule():
    """G-3.b: above zero; within 10% of the previous count; first load only above zero."""
    check_count(1, None)
    check_count(110, 100)
    check_count(90, 100)
    for rows, previous in ((0, None), (0, 100), (111, 100), (89, 100)):
        with pytest.raises(registry_load.CheckFailed):
            check_count(rows, previous)


def test_g3c_a_dataset_that_cannot_download_fails_alone(engine, registry_files):
    """G-3.c: a download failure marks that dataset failed; the others still load."""
    real_fetch = registry_files.fetch

    def flaky(base_url, resource_id, dest):
        if resource_id == "39f455bf-6db0-4926-859d-017f34eacbcb":
            raise registry_download.DownloadError("HTTP 403")
        return real_fetch(base_url, resource_id, dest)

    registry_files.fetch = flaky
    _run_id, status = load(engine, registry_files)
    assert status.value == "partial"
    datasets = _datasets(engine)
    assert datasets["list_prices"]["last_status"] == "failed"
    assert "403" in datasets["list_prices"]["last_error"]
    assert datasets["list_prices"]["data_date"] is None
    assert datasets["vehicles"]["last_status"] == "ok"


# ---------- history (G-6): AC-9 ----------


def _bump_km(rows):
    for r in rows:
        if r["mispar_rechev"] == PLATE_OK:
            r["kilometer_test_aharon"] = "55000"
    return rows


def test_ac9_changed_mileage_appends_history_once(engine, loaded, db):
    """AC-9 / G-6.a, G-6.b: 40,000 -> 55,000 leaves 55,000 in mileage and one history row
    with old_value 40000; a third identical load appends nothing. The first load appended
    nothing."""
    assert _count(engine, "history") == 0  # G-6.b: the first load appends nothing
    loaded.edit("mileage", _bump_km)
    _run_id, status = load(engine, loaded)
    assert status.value == "ok"
    db.expire_all()
    assert db.get(Mileage, PLATE_OK).last_test_km == 55000
    rows = db.scalars(select(History)).all()
    assert [(h.plate, h.field, h.old_value) for h in rows] == [(PLATE_OK, "last_test_km", "40000")]
    assert rows[0].seen_until == _today()
    _run_id, status = load(engine, loaded)
    assert status.value == "ok"
    assert _count(engine, "history") == 1


def test_g6a_test_dates_and_owner_periods_history(engine, loaded, db):
    """G-6.a: changed test and validity dates, and an owner period gone today, are appended."""

    def new_test(rows):
        for r in rows:
            if r["mispar_rechev"] == PLATE_OK:
                r["mivchan_acharon_dt"] = "2026-05-01"
                r["tokef_dt"] = "2027-05-09"
        return rows

    loaded.edit("vehicles", new_test)
    loaded.edit(
        "ownership",
        lambda rows: (
            [r for r in rows if (r["mispar_rechev"], r["baalut_dt"]) != (PLATE_OK, "202104")]
            + [{"mispar_rechev": PLATE_OK, "baalut_dt": "202110", "baalut": "פרטי"}]
        ),
    )
    _run_id, status = load(engine, loaded)
    assert status.value == "ok"
    got = {(h.field, h.old_value) for h in db.scalars(select(History)).all()}
    assert got == {
        ("last_test_date", "2025-05-10"),
        ("test_valid_until", "2026-05-09"),
        ("owner_period", "2021-04 leasing"),
    }


def test_g6b_history_is_append_only(engine, loaded):
    """G-6.b: no code path updates or deletes history; the database refuses it too."""
    loaded.edit("mileage", _bump_km)
    load(engine, loaded)
    for sql in ("UPDATE registry.history SET old_value = 'x'", "DELETE FROM registry.history"):
        with pytest.raises(DBAPIError, match="append-only"), engine.begin() as conn:
            conn.execute(text(sql))
    assert _count(engine, "history") == 1


# ---------- reads during a load: AC-10 ----------


def test_ac10_lookup_during_load_reads_previous_contents(engine, loaded, app):
    """AC-10 / G-3.a, NF-39.a: while a load is held before the swap, and again after the
    swap but before its commit, a concurrent lookup returns the complete previous card,
    without waiting."""
    loaded.edit("mileage", _bump_km)
    seen: list[tuple[str, int | None, int, float]] = []

    def read(point: str):
        def hook(name: str) -> None:
            if name != "mileage":
                return
            start = time.monotonic()
            with Session(engine) as s:
                card = lookup_plate(s, PLATE_OK).car
            seen.append(
                (point, card["last_test_km"], card["owner_count"], time.monotonic() - start)
            )

        return hook

    hooks = Hooks(before_swap=read("before_swap"), before_commit=read("before_commit"))
    _run_id, status = load(engine, loaded, hooks=hooks)
    assert status.value == "ok"
    assert [(p, km, owners) for p, km, owners, _ in seen] == [
        ("before_swap", 40000, 2),
        ("before_commit", 40000, 2),
    ]
    assert all(elapsed < 5 for *_, elapsed in seen)  # not blocked by the load's transaction
    with Session(engine) as s:
        assert lookup_plate(s, PLATE_OK).car["last_test_km"] == 55000


# ---------- runs: AC-11, G-11 ----------


def _wait_finished(client, run_id: str, timeout: float = 60) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body = client.get(f"/internal/v1/registry/load/{run_id}").json()
        if body["status"] != "running":
            return body
        time.sleep(0.1)
    raise AssertionError("load did not finish")


def test_ac11_second_load_while_running_is_409(client, registry_files, use_loader):
    """AC-11 / G-11.a: a second POST /registry/load during a run returns 409
    load_in_progress; the first run finishes; then a new run can start."""
    entered, release = threading.Event(), threading.Event()

    def hold(name: str) -> None:
        if name == "vehicles":
            entered.set()
            release.wait(30)

    use_loader(registry_files.config(hooks=Hooks(hold)))
    first = client.post("/internal/v1/registry/load", json={"datasets": ["vehicles"]})
    assert first.status_code == 202, first.text
    run_id = first.json()["run_id"]
    assert first.json()["status"] == "running"
    try:
        assert entered.wait(30)
        assert client.get(f"/internal/v1/registry/load/{run_id}").json()["status"] == "running"
        second = client.post("/internal/v1/registry/load", json={})
        assert second.status_code == 409
        assert second.headers["content-type"].startswith("application/problem+json")
        assert second.json()["code"] == "load_in_progress"
    finally:
        release.set()
    body = _wait_finished(client, run_id)
    assert body["status"] == "ok"
    assert body["datasets"] == ["vehicles"]
    assert body["results"]["vehicles"]["status"] == "ok"
    assert body["results"]["vehicles"]["rows"] == 6
    use_loader(registry_files.config())
    third = client.post("/internal/v1/registry/load", json={"datasets": ["recall_campaigns"]})
    assert third.status_code == 202
    assert _wait_finished(client, third.json()["run_id"])["status"] == "ok"


def test_g11a_load_route_defaults_and_validation(client, registry_files, use_loader):
    """G-11.a: no body loads every dataset; an unknown dataset name is a validation error;
    an unknown run is 404 run_not_found."""
    use_loader(registry_files.config())
    bad = client.post("/internal/v1/registry/load", json={"datasets": ["nope"]})
    assert bad.status_code == 422 and bad.json()["code"] == "validation_error"
    resp = client.post("/internal/v1/registry/load")
    assert resp.status_code == 202
    body = _wait_finished(client, resp.json()["run_id"])
    assert body["status"] == "ok"
    assert body["datasets"] == list(DATASET_NAMES)
    missing = client.get(f"/internal/v1/registry/load/{uuid.uuid4()}")
    assert missing.status_code == 404 and missing.json()["code"] == "run_not_found"


def test_g11a_rerun_is_safe(engine, loaded, db):
    """G-11: re-running the same load changes nothing and appends no history."""
    before = _count(engine, "vehicles"), _count(engine, "plate_status")
    _run_id, status = load(engine, loaded)
    assert status.value == "ok"
    assert (_count(engine, "vehicles"), _count(engine, "plate_status")) == before
    assert _count(engine, "history") == 0


def test_g11_interrupted_run_reads_as_failed(engine, client):
    """A run left `running` by a process that died (no lock held) reads as failed."""
    run_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO registry.load_runs (id, status, datasets, results, started_at) "
                "VALUES (:id, 'running', '[]', '{}', now())"
            ),
            {"id": run_id},
        )
    body = client.get(f"/internal/v1/registry/load/{run_id}").json()
    assert body["status"] == "failed"
    assert body["error"] == "interrupted"


def test_g11_run_finishing_while_polled_is_not_interrupted(
    engine, client, registry_files, monkeypatch
):
    """A poll that lands as the run finishes reads the run's real outcome. Here the run
    commits its result and drops its lock between the poll's two reads, the moment that
    made a successful run read as failed/interrupted."""
    entered, release = threading.Event(), threading.Event()

    def hold(name: str) -> None:
        entered.set()
        release.wait(30)

    cfg = registry_files.config(hooks=Hooks(hold))
    run_id, thread = registry_load.start_background_run(engine, cfg, ["recall_campaigns"])
    assert entered.wait(30)
    real_lock_held = registry_load.lock_held

    def lock_held_after_the_run_finishes(checked_engine: Engine) -> bool:
        release.set()
        thread.join(30)
        return real_lock_held(checked_engine)

    monkeypatch.setattr(registry_load, "lock_held", lock_held_after_the_run_finishes)
    body = client.get(f"/internal/v1/registry/load/{run_id}").json()
    assert body["status"] == "ok", body
    assert body["error"] is None


@pytest.mark.nodb
def test_g11a_cli_rejects_unknown_dataset(capsys):
    """G-11.a: the command-line wrapper validates dataset names before touching anything."""
    assert registry_load.main(["no_such_dataset"]) == 2
    assert "unknown datasets" in capsys.readouterr().err


# ---------- disk and network: AC-15, AC-16 ----------


def test_ac15_insufficient_disk_fails_before_any_download(engine, registry_files, monkeypatch):
    """AC-15 / NF-39.b: with free disk below the limit, the run fails with
    insufficient_disk and nothing is downloaded."""
    monkeypatch.setattr(registry_load, "free_disk_bytes", lambda path: 4 * registry_load.GB)
    run_id, status = load(engine, registry_files)
    assert status.value == "failed"
    assert registry_files.fetched == []
    run = _run(engine, run_id)
    assert run["error"] == "insufficient_disk"
    assert run["status"] == "failed"
    assert _count(engine, "vehicles") == 0


@pytest.mark.nodb
def test_ac16_http_client_is_replaced_in_tests(tmp_path):
    """AC-16 / NF-34: the loader's HTTP client fails the test if anything calls it."""
    with pytest.raises(pytest.fail.Exception, match=r"data\.gov\.il"):
        registry_download.download_resource("https://data.gov.il", "x", tmp_path / "x.csv")
    with pytest.raises(pytest.fail.Exception, match=r"data\.gov\.il"):
        registry_download.probe_row("https://data.gov.il", "x")


# ---------- paging through the API: G-4.a, ADR 003 ----------


class _Resp(io.BytesIO):
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeApi:
    """A fake datastore_search: serves `rows` in pages, as CSV records without a header.
    No network (AC-16)."""

    FIELDS = ("_id", "MISPAR_RECHEV", "TEUR_TAKALA")

    def __init__(
        self,
        rows: int,
        total: int | None = None,
        failures: dict[int, int] | None = None,
        estimated: bool = False,
    ):
        self.rows = [
            (str(i + 1), str(1000000 + i), f"תיאור {i}, עם פסיק\nושורה") for i in range(rows)
        ]
        self.total = rows if total is None else total
        self.failures = dict(failures or {})  # offset -> how many times it fails first
        self.calls: list[dict[str, str]] = []
        self.estimated = estimated

    def __call__(self, req, timeout):
        assert req.get_header("User-agent") == "registry-loader/1.0"  # ADR 003: honest name
        url = urllib.parse.urlsplit(req.full_url)
        assert url.path == "/api/3/action/datastore_search"
        q = dict(urllib.parse.parse_qsl(url.query))
        self.calls.append(q)
        offset, limit = int(q["offset"]), int(q["limit"])
        if self.failures.get(offset, 0) > 0:
            self.failures[offset] -= 1
            raise urllib.error.URLError("connection reset")
        out = io.StringIO()
        csv.writer(out).writerows(self.rows[offset : offset + limit])
        result = {"records": out.getvalue(), "fields": [{"id": f} for f in self.FIELDS]}
        if q.get("include_total") != "false":
            result["total"] = self.total
            result["total_was_estimated"] = self.estimated
        return _Resp(json.dumps({"success": True, "result": result}).encode())


@pytest.fixture
def fake_api(monkeypatch):
    pauses: list[float] = []
    monkeypatch.setattr(registry_download, "sleep", pauses.append)

    def install(api: FakeApi) -> list[float]:
        monkeypatch.setattr(registry_download, "urlopen", api)
        return pauses

    return install


@pytest.mark.nodb
def test_g4a_pages_until_a_short_page(tmp_path, fake_api):
    """G-4.a / ADR 003: several full pages then a short last page, requested one after the
    other with a rising offset, sort=_id, CSV records, include_total=false after page one;
    one local CSV with a header from `fields`, `_id` dropped, quoted values intact."""
    api = FakeApi(rows=7)
    fake_api(api)
    result = registry_download.download_dataset(
        "https://data.gov.il", "rid", tmp_path / "r.csv", page_size=3
    )
    assert (result.rows, result.total, result.pages) == (7, 7, 3)
    assert [int(c["offset"]) for c in api.calls] == [0, 3, 6]
    for i, c in enumerate(api.calls):
        assert c["sort"] == "_id"
        assert c["records_format"] == "csv"
        assert c["limit"] == "3"
        assert c["resource_id"] == "rid"
        assert ("include_total" in c) == (i > 0)
    rows = list(read_rows(tmp_path / "r.csv"))
    assert len(rows) == 7
    assert rows[0] == {"mispar_rechev": "1000000", "teur_takala": "תיאור 0, עם פסיק\nושורה"}
    assert "_id" not in (tmp_path / "r.csv").read_text(encoding="utf-8").splitlines()[0]


@pytest.mark.nodb
def test_g4a_exact_multiple_of_page_size_ends_on_an_empty_page(tmp_path, fake_api):
    """G-4.a: when the rows fill the last page exactly, one more (empty) page ends it."""
    api = FakeApi(rows=6)
    fake_api(api)
    result = registry_download.download_dataset(
        "https://data.gov.il", "rid", tmp_path / "r.csv", page_size=3
    )
    assert result.rows == 6
    assert [int(c["offset"]) for c in api.calls] == [0, 3, 6]


@pytest.mark.nodb
def test_g4a_row_count_must_match_total(tmp_path, fake_api):
    """G-4.a / ADR 003: the file must hold `total` rows (from page one) or the dataset
    fails, and no file is left behind."""
    fake_api(FakeApi(rows=7, total=8))
    with pytest.raises(registry_download.DownloadError, match="got 7 rows, the API's total is 8"):
        registry_download.download_dataset(
            "https://data.gov.il", "rid", tmp_path / "r.csv", page_size=3
        )
    assert list(tmp_path.iterdir()) == []


@pytest.mark.nodb
def test_g4a_page_retried_three_times_then_succeeds(tmp_path, fake_api):
    """G-4.a / ADR 003: a failed page is retried, with a pause, up to three times."""
    api = FakeApi(rows=7, failures={3: 3})
    pauses = fake_api(api)
    result = registry_download.download_dataset(
        "https://data.gov.il", "rid", tmp_path / "r.csv", page_size=3
    )
    assert result.rows == 7
    assert [int(c["offset"]) for c in api.calls] == [0, 3, 3, 3, 3, 6]
    assert len(pauses) == 3 and all(p > 0 for p in pauses)


@pytest.mark.nodb
def test_g4a_page_failing_after_three_retries_fails_the_download(tmp_path, fake_api):
    """G-4.a / ADR 003: a page that still fails after three retries fails the dataset."""
    api = FakeApi(rows=7, failures={3: 4})
    fake_api(api)
    with pytest.raises(registry_download.DownloadError, match="offset 3 failed 4 times"):
        registry_download.download_dataset(
            "https://data.gov.il", "rid", tmp_path / "r.csv", page_size=3
        )
    assert [int(c["offset"]) for c in api.calls] == [0, 3, 3, 3, 3]
    assert list(tmp_path.iterdir()) == []


def test_g5_failed_page_keeps_the_old_table(engine, loaded, fake_api, monkeypatch):
    """G-5 / G-3.c with ADR 003: when a page fails for good, that dataset fails, its live
    table is untouched, and the run is partial."""
    fake_api(FakeApi(rows=7, failures={0: 4}))
    real_fetch = loaded.fetch

    def fetch(base_url, resource_id, dest):
        if resource_id == "2c33523f-87aa-44ec-a736-edbb0a82975e":  # recall_campaigns
            return registry_download.download_resource("https://data.gov.il", resource_id, dest)
        return real_fetch(base_url, resource_id, dest)

    loaded.fetch = fetch
    _run_id, status = load(engine, loaded)
    assert status.value == "partial"
    d = _datasets(engine)["recall_campaigns"]
    assert d["last_status"] == "failed"
    assert "failed 4 times" in d["last_error"]
    assert _count(engine, "recall_campaigns") == 2


@pytest.mark.nodb
def test_g4a_first_page_asks_for_an_exact_total(tmp_path, fake_api):
    """G-4.a: the first page (the only one that asks for the total) carries
    total_estimation_threshold so the API counts exactly; later pages do not need it."""
    api = FakeApi(rows=7)
    fake_api(api)
    registry_download.download_dataset(
        "https://data.gov.il", "rid", tmp_path / "r.csv", page_size=3
    )
    assert api.calls[0]["total_estimation_threshold"] == "100000000"
    assert "include_total" not in api.calls[0]
    for later in api.calls[1:]:
        assert "total_estimation_threshold" not in later
        assert later["include_total"] == "false"


def test_g4a_estimated_total_fails_the_dataset(engine, loaded, fake_api):
    """G-4.a: if the API still says total_was_estimated, the dataset fails with a clear
    error rather than compare against an estimate, and the old table stays (G-5)."""
    fake_api(FakeApi(rows=7, estimated=True))
    with pytest.raises(registry_download.DownloadError, match="is an estimate"):
        registry_download.download_dataset("https://data.gov.il", "rid", loaded.workdir / "e.csv")
    real_fetch = loaded.fetch

    def fetch(base_url, resource_id, dest):
        if resource_id == "2c33523f-87aa-44ec-a736-edbb0a82975e":  # recall_campaigns
            return registry_download.download_resource("https://data.gov.il", resource_id, dest)
        return real_fetch(base_url, resource_id, dest)

    loaded.fetch = fetch
    _run_id, status = load(engine, loaded)
    assert status.value == "partial"
    d = _datasets(engine)["recall_campaigns"]
    assert d["last_status"] == "failed"
    assert "is an estimate" in d["last_error"]
    assert _count(engine, "recall_campaigns") == 2


# ---------- reading the local CSV ----------


@pytest.mark.nodb
def test_g7e_headers_case_insensitive_and_id_dropped(tmp_path: Path):
    """G-7.e: header names match case-insensitively (the recalls dataset is uppercase);
    an `_id` column from the API is dropped."""
    (tmp_path / "r.csv").write_text(
        "_id,MISPAR_RECHEV,RECALL_ID\n1,1000001,9001\n", encoding="utf-8"
    )
    assert list(read_rows(tmp_path / "r.csv")) == [
        {"mispar_rechev": "1000001", "recall_id": "9001"}
    ]


# ---------- make_en: AC-20 (load side) ----------


def test_ac20_make_en_filled_and_unmapped_code_logged_once(engine, registry_files, db, caplog):
    """AC-20 / I-8.a: make_en comes from the map; an unmapped make code loads with null and
    one log line with its count."""
    caplog.set_level(logging.WARNING, logger="listing.registry_load")
    _run_id, status = load(engine, registry_files, ["vehicles"])
    assert status.value == "ok"
    assert db.get(Vehicle, PLATE_OK).make_en == "Toyota"
    assert db.get(Vehicle, PLATE_UNMAPPED_MAKE).make_en is None
    lines = [
        r
        for r in caplog.records
        if r.getMessage() == "registry unmapped values" and getattr(r, "field", None) == "make_code"
    ]
    assert len(lines) == 1
    assert lines[0].values == {"9999": 1}
    assert lines[0].dataset == "vehicles"


# ---------- model statistics: AC-17 ----------


def test_ac17_model_stats_rebuilt_only_for_30_cars_or_more(engine, registry_files, client):
    """AC-17 / G-13.a: model_stats is rebuilt after a load; a model with fewer than 30
    fixture cars has no row."""

    def thirty_more(rows):
        extra = []
        for i in range(30):
            plate = f"{5000000 + i}"
            extra.append({**rows[3], "mispar_rechev": plate, "misgeret": f"VIN{plate}"})
        return rows + extra

    registry_files.edit("vehicles", thirty_more)  # 31 Fiat 737/12/2011 cars in total
    _run_id, status = load(engine, registry_files)
    assert status.value == "ok"
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT make_code, model_code, year, car_count FROM registry.model_stats")
        ).all()
    assert [tuple(r) for r in rows] == [("737", "12", 2011, 31)]
    ok = client.get(
        "/internal/v1/registry/model-stats",
        params={"make_code": "737", "model_code": "12", "year": 2011},
    )
    assert ok.status_code == 200
    assert ok.json()["car_count"] == 31
    assert ok.json()["recall_campaigns"] == 0
    small = client.get(
        "/internal/v1/registry/model-stats",
        params={"make_code": "413", "model_code": "1092", "year": 2019},
    )
    assert small.status_code == 404 and small.json()["code"] == "no_stats"


def test_g13a_model_stats_values(engine, registry_files):
    """G-13.a: recall campaigns, median tested km, leasing-or-rental share, median owners."""

    def thirty_corollas(rows):
        base = rows[0]
        return rows + [
            {**base, "mispar_rechev": f"{6000000 + i}", "misgeret": f"VIN{i}"} for i in range(27)
        ]

    registry_files.edit("vehicles", thirty_corollas)  # 3 fixture Corollas + 27 = 30
    _run_id, status = load(engine, registry_files)
    assert status.value == "ok"
    with engine.connect() as conn:
        row = (
            conn.execute(text("SELECT * FROM registry.model_stats WHERE make_code = '413'"))
            .mappings()
            .one()
        )
    assert row["car_count"] == 30
    assert row["recall_campaigns"] == 2  # 9001 and 9002 on the full car
    assert row["median_last_test_km"] == 35000  # 40000 and 30000; never-tested excluded
    assert row["leasing_or_rental_share"] == pytest.approx(1 / 3)  # 1 of 3 with mileage rows
    assert row["median_owner_count"] == 1.0  # owner counts 2, 1, 1


def test_g13a_recall_campaigns_counted_once_per_model_group(engine, registry_files):
    """G-13.a / AC-17: a campaign shared by several cars of a model counts once, different
    campaigns add up, and a model with no recalls keeps its row with 0."""

    def pad_to_thirty(rows):
        corollas = [r for r in rows if r["degem_cd"] == "1092"]
        fiats = [r for r in rows if r["tozeret_cd"] == "737"]
        mazda = {**rows[2], "degem_cd": "5555"}
        extra = [
            {**base, "mispar_rechev": f"{7000000 + 100 * n + i}", "misgeret": f"VIN{n}{i}"}
            for n, (base, count) in enumerate([(corollas[0], 27), (fiats[0], 29), (mazda, 29)])
            for i in range(count)
        ]
        return rows + extra

    def shared_and_distinct_recalls(rows):
        template = rows[0]
        return [
            {**template, "MISPAR_RECHEV": plate, "RECALL_ID": recall_id}
            for plate, recall_id in [
                ("1000001", "9001"),  # Corolla: 9001 on two cars, 9002 on a third
                ("1000002", "9001"),
                ("1000006", "9002"),
                ("1000004", "9001"),  # Fiat: the same campaign id on two cars
                ("7000100", "9001"),
            ]
        ]

    registry_files.edit("vehicles", pad_to_thirty)
    registry_files.edit("recalls", shared_and_distinct_recalls)
    _run_id, status = load(engine, registry_files)
    assert status.value == "ok"
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT make_code, model_code, recall_campaigns FROM registry.model_stats")
        ).all()
    assert {tuple(r) for r in rows} == {
        ("413", "1092", 2),
        ("737", "12", 1),
        ("413", "5555", 0),
    }


def test_ac14_stale_after_three_days(engine, registry_files, client, monkeypatch):
    """AC-14 (load side) / NF-5.a: with data_date four days back, /registry/status shows
    stale: true; a fresh load is not stale."""
    load(engine, registry_files, today=_today() - timedelta(days=4))
    body = client.get("/api/v1/registry/status").json()
    assert body["stale"] is True
    by_name = {d["name"]: d for d in body["datasets"]}
    assert by_name["vehicles"]["stale"] is True
    assert by_name["vehicles"]["data_date"] == (_today() - timedelta(days=4)).isoformat()
    assert by_name["vehicles"]["row_count"] == 6
    assert by_name["vehicles"]["last_status"] == "ok"
    load(engine, registry_files)
    body = client.get("/api/v1/registry/status").json()
    assert body["stale"] is False
    assert all(not d["stale"] for d in body["datasets"])
