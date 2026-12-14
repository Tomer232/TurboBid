"""Spec 060 RI-3 and RI-4: publishing dated comparisons through the real loader (AC3, AC4).

Each run loads the CSV fixtures (registry_testkit) into an empty migrated database. Supersedes
spec 014's G-13.a value tests: model statistics are now per cohort, published only after an OK
run of the four inputs on one data date, and dated.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from comparison_testkit import cohort_rows, current_rows
from listing.registry_load import Hooks, run_in_foreground
from registry_testkit import RegistryFiles, load
from sqlalchemy import text

TODAY = datetime.now(UTC).date()
PUNTO_KEY = ("737", "12", 2011)
PUNTO = ("737", "P", "PUNTO", 2011)
COROLLA = ("413", "P", "COROLLA", 2019)


FLEET_ROWS = 100


def fleet(files: RegistryFiles, puntos: int, corollas: int = 0) -> None:
    """The fixture vehicles plus copies of the fixture Punto (registered 2011-11) and of the
    fixture Corolla (registered 2019-04), padded to 100 rows with cars registered after their
    manufacture year, which no cohort counts. The fixed size keeps every load within the 10%
    row check (G-3.b). The copies have no history rows."""

    def change(rows: list[dict]) -> list[dict]:
        punto, corolla, late = rows[3], rows[0], {**rows[4], "moed_aliya_lakvish": "2021-1"}
        copies = [(punto, "P", i) for i in range(puntos - 1)]
        copies += [(corolla, "C", i) for i in range(corollas - 1)]
        copies += [(late, "L", i) for i in range(FLEET_ROWS - len(rows) - len(copies))]
        return rows + [
            {**base, "mispar_rechev": str(5_000_000 + n), "misgeret": f"VIN{tag}{i}"}
            for n, (base, tag, i) in enumerate(copies)
        ]

    files.edit("vehicles", change)


def publications(engine) -> list[dict]:
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT * FROM registry.model_stats_publications ORDER BY data_date")
        ).mappings()
        return [dict(r) for r in rows]


def run_row(engine, run_id) -> dict:
    with engine.connect() as conn:
        return dict(
            conn.execute(text("SELECT * FROM registry.load_runs WHERE id = :id"), {"id": run_id})
            .mappings()
            .one()
        )


def internal_stats(client, key=PUNTO_KEY):
    make_code, model_code, year = key
    return client.get(
        "/internal/v1/registry/model-stats",
        params={"make_code": make_code, "model_code": model_code, "year": year},
    )


def test_ac3_first_publication_from_an_empty_database(engine, registry_files, client):
    """RI-3: the first OK run publishes; a cohort under 30 has no row; the run says so."""
    fleet(registry_files, puntos=31)
    run_id, status = load(engine, registry_files)
    assert status.value == "ok"
    [publication] = publications(engine)
    assert publication["data_date"] == TODAY and publication["run_id"] == run_id
    assert publication["cohort_count"] == 1
    assert set(cohort_rows(engine, TODAY)) == {PUNTO}
    assert set(current_rows(engine)) == {PUNTO_KEY}  # the 2 eligible Corollas are too few
    model_stats = run_row(engine, run_id)["model_stats"]
    assert model_stats["status"] == "published" and model_stats["cohorts"] == 1
    body = internal_stats(client).json()
    assert body["car_count"] == 31 and body["data_date"] == TODAY.isoformat()
    assert body["previous_data_date"] is None and body["car_count_change"] is None
    assert body["fresh_until"] == (TODAY + timedelta(days=3)).isoformat()
    assert client.get(f"/internal/v1/registry/load/{run_id}").json()["model_stats"] == {
        **model_stats,
        "data_date": TODAY.isoformat(),
    }
    assert internal_stats(client, ("413", "1092", 2019)).json()["code"] == "no_stats"


def test_ac3_same_date_retry_replaces_without_duplicates_or_phantom_change(
    engine, registry_files, client
):
    """RI-3, Decided in review: a same-day retry is a new publication revision, so text
    rendered from the first one no longer counts as the served comparison."""
    fleet(registry_files, puntos=31)
    first_run, _ = load(engine, registry_files)
    assert internal_stats(client).json()["revision"] == str(first_run)
    second_run, status = load(engine, registry_files)
    assert status.value == "ok"
    assert internal_stats(client).json()["revision"] == str(second_run)
    [publication] = publications(engine)
    assert publication["run_id"] == second_run
    assert len(cohort_rows(engine, TODAY)) == 1
    row = current_rows(engine)[PUNTO_KEY]
    assert (row["previous_data_date"], row["car_count_change"]) == (None, None)


def test_ac3_changed_day_after_a_gap_and_groups_that_come_and_go(engine, registry_files):
    """RI-3: the comparison is with the immediately preceding published date, after a gap;
    a new cohort has no comparison and a vanished one is not carried forward."""
    first, later = TODAY - timedelta(days=4), TODAY
    fleet(registry_files, puntos=31)
    load(engine, registry_files, today=first)
    fleet(registry_files, puntos=33, corollas=30)
    load(engine, registry_files, today=later)

    current = current_rows(engine)
    punto = current[PUNTO_KEY]
    assert (punto["previous_data_date"], punto["car_count_change"]) == (first, 2)
    corolla = current[("413", "1092", 2019)]
    assert corolla["car_count"] == 31  # 29 copies and the 2 fixture Corollas with a valid month
    assert (corolla["previous_data_date"], corolla["car_count_change"]) == (None, None)

    fleet(registry_files, puntos=29, corollas=30)  # the Punto cohort drops under 30
    load(engine, registry_files, today=later + timedelta(days=1))
    assert PUNTO_KEY not in current_rows(engine)
    assert PUNTO in cohort_rows(engine, first)  # its history stays
    assert [p["data_date"] for p in publications(engine)] == [
        first,
        later,
        later + timedelta(days=1),
    ]


def test_ac3_a_subset_run_publishes_nothing(engine, registry_files):
    """RI-3: a run without all four inputs leaves the previous publication untouched."""
    fleet(registry_files, puntos=31)
    load(engine, registry_files)
    before = (publications(engine), current_rows(engine))
    fleet(registry_files, puntos=35)
    run_id, status = load(engine, registry_files, ["vehicles", "mileage"])
    assert status.value == "ok"
    assert run_row(engine, run_id)["model_stats"]["reason"] == "inputs_not_loaded"
    assert (publications(engine), current_rows(engine)) == before


def test_ac3_a_partial_run_publishes_nothing(engine, registry_files):
    fleet(registry_files, puntos=31)
    load(engine, registry_files)
    before = (publications(engine), current_rows(engine))
    registry_files.replace("licensed_garages", [])  # empty: this dataset fails
    run_id, status = load(engine, registry_files)
    assert status.value == "partial"
    assert run_row(engine, run_id)["model_stats"]["reason"] == "run_not_ok"
    assert (publications(engine), current_rows(engine)) == before


def test_ac3_mixed_data_dates_publish_nothing(engine, registry_files):
    """RI-3: a run that crosses midnight between inputs has no common data date."""
    fleet(registry_files, puntos=31)
    days = iter([TODAY - timedelta(days=1)])
    cfg = registry_files.config()
    cfg.today = lambda: next(days, TODAY)
    run_id, status = run_in_foreground(engine, cfg, None)
    assert status.value == "ok"
    assert run_row(engine, run_id)["model_stats"]["reason"] == "mixed_data_dates"
    assert publications(engine) == []


def test_ac3_an_older_date_is_refused(engine, registry_files):
    fleet(registry_files, puntos=31)
    load(engine, registry_files)
    before = (publications(engine), current_rows(engine))
    run_id, _status = load(engine, registry_files, today=TODAY - timedelta(days=1))
    assert run_row(engine, run_id)["model_stats"]["status"] == "refused"
    assert (publications(engine), current_rows(engine)) == before


def test_ac3_injected_failure_rolls_back_then_a_retry_recovers(engine, registry_files, client):
    """RI-3: a build failure keeps the previous publication, marks the run partial with a
    sanitized error, and the next normal run publishes."""
    fleet(registry_files, puntos=31)
    load(engine, registry_files, today=TODAY - timedelta(days=1))
    before = (publications(engine), current_rows(engine))
    fleet(registry_files, puntos=34)

    def explode() -> None:
        raise RuntimeError("plate 5000001 is in this message")

    run_id, status = load(engine, registry_files, hooks=Hooks(before_model_stats_commit=explode))
    run = run_row(engine, run_id)
    assert status.value == "partial" and run["error"] == "model_stats_failed"
    assert run["model_stats"]["status"] == "failed"
    assert run["model_stats"]["reason"] == "build_failed"
    assert "5000001" not in str(run)
    assert (publications(engine), current_rows(engine)) == before
    assert {d["last_status"] for d in _datasets(engine)} == {"ok"}  # raw commits kept

    _run_id, status = load(engine, registry_files)
    assert status.value == "ok"
    body = internal_stats(client).json()
    assert body["car_count"] == 34 and body["car_count_change"] == 3


def _datasets(engine) -> list[dict]:
    with engine.connect() as conn:
        return [dict(r) for r in conn.execute(text("SELECT * FROM registry.datasets")).mappings()]


def test_ac3_stale_publication_is_withheld_everywhere(engine, registry_files, client):
    """RI-4: a publication older than the stale-days policy is not served, not relabelled."""
    fleet(registry_files, puntos=31)
    load(engine, registry_files, today=TODAY - timedelta(days=4))
    assert current_rows(engine)[PUNTO_KEY]["data_date"] == TODAY - timedelta(days=4)
    assert internal_stats(client).json()["code"] == "no_stats"
    plate = client.get("/api/v1/registry/plates/1000004").json()
    assert plate["outcome"] == "ok" and plate["model_stats"] is None


def test_ac4_plate_lookup_carries_the_comparison(engine, registry_files, client):
    fleet(registry_files, puntos=31)
    load(engine, registry_files)
    plate = client.get("/api/v1/registry/plates/1000004").json()
    stats = plate["model_stats"]
    assert stats["commercial_name"] == "PUNTO" and stats["car_count"] == 31
    assert stats["variant_car_count"] == 31
    assert date.fromisoformat(stats["data_date"]) == TODAY
    assert "make_code" not in stats and "fresh_until" not in stats
    personal = client.get("/api/v1/registry/plates/2000001").json()
    assert personal["outcome"] == "ok_personal_import" and personal["model_stats"] is None


def test_ac3_legacy_rows_are_never_served(engine, registry_files, client):
    """RI-4: a row built before spec 060 (no data date) reads as no statistics."""
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO registry.model_stats (make_code, model_code, year, car_count, "
                "recall_campaigns, built_at) VALUES ('737', '12', 2011, 500, 1, now())"
            )
        )
    assert internal_stats(client).json()["code"] == "no_stats"
    registry_files.edit("vehicles", lambda rows: rows)
    load(engine, registry_files, ["vehicles"])
    plate = client.get("/api/v1/registry/plates/1000004").json()
    assert plate["model_stats"] is None
