"""The registry load: download, stage, check, history, swap (G-3 to G-6, G-11, G-13, NF-39).

Per dataset, on one connection and in one transaction:

    fetch through the API into a local CSV (ADR 003) -> COPY normalised rows into a temp
    staging table -> check the count
    -> append history -> replace the live rows -> update registry.datasets -> commit

The live table is replaced with DELETE + INSERT inside that transaction. Readers keep seeing
yesterday's rows until the commit and are never blocked: DELETE and INSERT take only a ROW
EXCLUSIVE lock, which does not conflict with SELECT (AC-10, NF-39.a). A dataset that fails
anywhere is rolled back, so the live table is untouched, and the run moves on (G-3.c).

Only one run at a time: a run holds a Postgres advisory lock on its own connection for its
whole life. The lock disappears with the connection, so a crashed process never leaves a run
"in progress" for ever; a `running` row whose lock is gone reads as interrupted.

Command line, for the first load (G-11.a):

    uv run python -m listing.registry_load               # every dataset
    uv run python -m listing.registry_load vehicles mileage
"""

from __future__ import annotations

import csv
import json
import logging
import os
import shutil
import sys
import threading
import time
import uuid
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import Connection, Engine, text

from listing.models import DatasetStatus, RunStatus
from listing.registry_download import download_resource
from listing.registry_sources import (
    DATASET_NAMES,
    SOURCES_BY_NAME,
    LoadStats,
    Source,
)

# Every table, column and staging name put into SQL here comes from registry_sources, never
# from a request, hence the S608 suppressions below.
log = logging.getLogger("listing.registry_load")

ADVISORY_LOCK_KEY = 0x0140_0014  # "spec 014"
TOLERANCE = 0.10  # G-3.b
GB = 1024**3

csv.field_size_limit(16 * 1024 * 1024)

Fetch = Callable[[str, str, Path], Path]


class LoadInProgress(RuntimeError):
    """G-11.a: a second run while one is in progress."""


class CheckFailed(RuntimeError):
    pass


class InsufficientDisk(RuntimeError):
    pass


def utcnow() -> datetime:
    return datetime.now(UTC)


def free_disk_bytes(path: Path) -> int:
    path.mkdir(parents=True, exist_ok=True)
    return shutil.disk_usage(path).free


@dataclass
class Hooks:
    """Test seams. `before_swap(name)` runs after the check and history, before the swap;
    `before_commit(name)` runs after the swap, before its transaction commits."""

    before_swap: Callable[[str], None] | None = None
    before_commit: Callable[[str], None] | None = None


@dataclass
class LoaderConfig:
    base_url: str
    download_dir: Path
    min_free_gb: int = 5
    fetch: Fetch = download_resource
    today: Callable[[], date] = field(default=lambda: utcnow().date())
    hooks: Hooks = field(default_factory=Hooks)


# ---------- CSV reading ----------


def read_rows(path: Path) -> Iterator[dict[str, str]]:
    """Rows of the local CSV the downloader wrote (UTF-8, comma-separated, ADR 003) as dicts.
    Header names are lowercased, so the recalls dataset's uppercase names match (G-7.e);
    the API's `_id` column is dropped if present."""
    with path.open(encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        header = next(reader, None)
        if not header:
            return
        names = [h.strip().lower() for h in header]
        keep = [i for i, n in enumerate(names) if n != "_id"]
        for values in reader:
            if not values:
                continue
            yield {names[i]: values[i] for i in keep if i < len(values)}


# ---------- one dataset ----------


def _stage_name(source: Source) -> str:
    return f"stage_{source.name}"


def _create_stage(conn: Connection, source: Source) -> str:
    stage = _stage_name(source)
    if source.stage_ddl:
        conn.execute(text(f"CREATE TEMP TABLE {stage} ({source.stage_ddl}) ON COMMIT DROP"))
    else:
        cols = ", ".join(source.columns)
        ddl = f"CREATE TEMP TABLE {stage} ON COMMIT DROP AS SELECT {cols} "
        conn.execute(text(ddl + f"FROM registry.{source.table} WITH NO DATA"))
    return stage


def _copy_into_stage(
    conn: Connection, stage: str, columns: Iterable[str], rows: Iterable[tuple]
) -> None:
    raw = conn.connection.driver_connection
    with raw.cursor() as cur, cur.copy(f"COPY {stage} ({', '.join(columns)}) FROM STDIN") as cp:
        for row in rows:
            cp.write_row(row)


def _transformed(
    source: Source, paths: list[Path], stats: LoadStats, today: date
) -> Iterator[tuple]:
    for path in paths:
        for row in read_rows(path):
            stats.rows_read += 1
            out = source.transform(row, stats, today)
            if out is not None:
                yield out


def check_count(rows: int, previous: int | None) -> None:
    """G-3.b: above zero, and within 10% of the last good load when there was one."""
    if rows <= 0:
        raise CheckFailed("staging is empty")
    if previous and abs(rows - previous) > TOLERANCE * previous:
        raise CheckFailed(f"{rows} rows is not within 10% of the last load ({previous})")


# G-6.a: previous readings of plates present in both live and staging, before the swap.
HISTORY_SQL: dict[str, list[str]] = {
    "vehicles": [
        """
        INSERT INTO registry.history (plate, field, old_value, seen_until)
        SELECT l.plate, :field, l.{col}::text, :today
        FROM registry.vehicles l JOIN {stage} s ON s.plate = l.plate
        WHERE l.{col} IS DISTINCT FROM s.{col}
        """.replace("{col}", col).replace(":field", f"'{col}'")
        for col in ("last_test_date", "test_valid_until")
    ],
    "mileage": [
        """
        INSERT INTO registry.history (plate, field, old_value, seen_until)
        SELECT l.plate, 'last_test_km', l.last_test_km::text, :today
        FROM registry.mileage l JOIN {stage} s ON s.plate = l.plate
        WHERE l.last_test_km IS DISTINCT FROM s.last_test_km
        """
    ],
    "ownership": [
        """
        INSERT INTO registry.history (plate, field, old_value, seen_until)
        SELECT l.plate, 'owner_period', l.start_month || ' ' || l.owner_type, :today
        FROM registry.ownership l
        WHERE EXISTS (SELECT 1 FROM {stage} s WHERE s.plate = l.plate)
          AND NOT EXISTS (
            SELECT 1 FROM {stage} s
            WHERE s.plate = l.plate AND s.start_month = l.start_month
          )
        """
    ],
}


def _swap(conn: Connection, source: Source, stage: str) -> None:
    live = f"registry.{source.table}"
    if source.status is not None:
        conn.execute(
            text(f"DELETE FROM {live} WHERE status = :s"),  # noqa: S608
            {"s": source.status.value},
        )
    else:
        conn.execute(text(f"DELETE FROM {live}"))  # noqa: S608
    if source.insert_sql:
        conn.execute(text(source.insert_sql.replace("{stage}", stage)))
        return
    cols = ", ".join(source.columns)
    key = ", ".join(source.key)
    # Duplicate keys in a source file keep one row (DISTINCT ON).
    conn.execute(
        text(
            f"INSERT INTO {live} ({cols}) SELECT DISTINCT ON ({key}) {cols} FROM {stage} "  # noqa: S608
            f"ORDER BY {key}"
        )
    )


def _record_dataset(
    conn: Connection,
    source: Source,
    *,
    status: DatasetStatus,
    now: datetime,
    today: date | None = None,
    rows: int | None = None,
    error: str | None = None,
) -> None:
    good = status is DatasetStatus.ok
    conn.execute(
        text(
            """
            INSERT INTO registry.datasets
                (name, resource_id, data_date, row_count, last_run_at, last_status, last_error)
            VALUES (:name, :rid, :data_date, :rows, :now, :status, :error)
            ON CONFLICT (name) DO UPDATE SET
                resource_id = EXCLUDED.resource_id,
                data_date = CASE WHEN :good THEN EXCLUDED.data_date
                                 ELSE registry.datasets.data_date END,
                row_count = CASE WHEN :good THEN EXCLUDED.row_count
                                 ELSE registry.datasets.row_count END,
                last_run_at = EXCLUDED.last_run_at,
                last_status = EXCLUDED.last_status,
                last_error = EXCLUDED.last_error
            """
        ),
        {
            "name": source.name,
            "rid": ",".join(source.resource_ids),
            "data_date": today if good else None,
            "rows": rows if good else None,
            "now": now,
            "status": status.value,
            "error": error,
            "good": good,
        },
    )


def _vacuum(engine: Engine, source: Source) -> None:
    """The swap deletes and re-inserts every row; reclaim the space and refresh planner
    statistics now rather than waiting for autovacuum. Outside any transaction; best effort."""
    try:
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text(f"VACUUM (ANALYZE) registry.{source.table}"))
    except Exception:
        log.warning("registry vacuum failed", extra={"dataset": source.name}, exc_info=True)


def _log_unmapped(source: Source, stats: LoadStats) -> None:
    """I-8.a, G-7.b: each unmapped value set is logged once per load, with its counts."""
    for name, counts in stats.unmapped.items():
        log.warning(
            "registry unmapped values",
            extra={
                "dataset": source.name,
                "field": name,
                "values": dict(counts.most_common(50)),
                "count": sum(counts.values()),
            },
        )


def load_dataset(engine: Engine, cfg: LoaderConfig, source: Source) -> dict[str, Any]:
    started = time.monotonic()
    today = cfg.today()
    stats = LoadStats()
    paths: list[Path] = []
    result: dict[str, Any]
    try:
        for rid in source.resource_ids:
            paths.append(cfg.fetch(cfg.base_url, rid, cfg.download_dir / f"{rid}.csv"))
        with engine.connect() as conn, conn.begin():
            previous = conn.execute(
                text("SELECT row_count FROM registry.datasets WHERE name = :n"),
                {"n": source.name},
            ).scalar()
            stage = _create_stage(conn, source)
            stage_columns = (
                tuple(c.split()[0] for c in source.stage_ddl.split(", "))
                if source.stage_ddl
                else source.columns
            )
            _copy_into_stage(conn, stage, stage_columns, _transformed(source, paths, stats, today))
            rows = conn.execute(text(f"SELECT count(*) FROM {stage}")).scalar_one()  # noqa: S608
            check_count(rows, previous)
            history = 0
            for sql in HISTORY_SQL.get(source.name, []):
                history += conn.execute(
                    text(sql.replace("{stage}", stage)), {"today": today}
                ).rowcount
            if cfg.hooks.before_swap:
                cfg.hooks.before_swap(source.name)
            _swap(conn, source, stage)
            _record_dataset(
                conn, source, status=DatasetStatus.ok, now=utcnow(), today=today, rows=rows
            )
            if cfg.hooks.before_commit:
                cfg.hooks.before_commit(source.name)
        for path in paths:  # NF-39.b: delete the files after a good load
            path.unlink(missing_ok=True)
        _vacuum(engine, source)
        result = {"status": "ok", "rows": rows, "history_rows": history}
    except Exception as exc:  # noqa: BLE001 - G-3.c: one dataset never sinks the run
        error = f"{type(exc).__name__}: {exc}"[:2000]
        try:
            with engine.begin() as conn:
                _record_dataset(
                    conn, source, status=DatasetStatus.failed, now=utcnow(), error=error
                )
        except Exception:
            log.exception("could not record the failed dataset", extra={"dataset": source.name})
        result = {"status": "failed", "error": error}
    result["duration_s"] = round(time.monotonic() - started, 2)
    result.update(stats.summary())
    _log_unmapped(source, stats)
    log.info(  # NF-30: one line per dataset per run
        "registry dataset load",
        extra={"dataset": source.name, **result},
    )
    return result


# ---------- model statistics (G-13) ----------

MODEL_STATS_MIN_CARS = 30

MODEL_STATS_SQL = """
INSERT INTO registry.model_stats (
    make_code, model_code, year, car_count, recall_campaigns, median_last_test_km,
    leasing_or_rental_share, median_owner_count, built_at)
WITH cars AS (
    SELECT v.plate, v.make_code, v.model_code, v.year
    FROM registry.vehicles v
    WHERE v.make_code IS NOT NULL AND v.model_code IS NOT NULL AND v.year IS NOT NULL
),
owners AS (
    SELECT plate, count(*) AS n FROM registry.ownership GROUP BY plate
),
campaigns AS (
    SELECT c.make_code, c.model_code, c.year, count(DISTINCT r.recall_id) AS n
    FROM registry.recalls r
    JOIN cars c ON c.plate = r.plate
    GROUP BY c.make_code, c.model_code, c.year
),
grouped AS (
    SELECT
        c.make_code, c.model_code, c.year,
        count(*) AS car_count,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY m.last_test_km)
            FILTER (WHERE m.last_test_km IS NOT NULL) AS median_last_test_km,
        avg(CASE WHEN m.original_use IN ('leasing', 'rental') THEN 1.0 ELSE 0.0 END)
            FILTER (WHERE m.plate IS NOT NULL) AS leasing_or_rental_share,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY o.n)
            FILTER (WHERE o.n IS NOT NULL) AS median_owner_count
    FROM cars c
    LEFT JOIN registry.mileage m ON m.plate = c.plate
    LEFT JOIN owners o ON o.plate = c.plate
    GROUP BY c.make_code, c.model_code, c.year
    HAVING count(*) >= :min_cars
)
SELECT
    g.make_code, g.model_code, g.year, g.car_count,
    coalesce(k.n, 0) AS recall_campaigns,
    g.median_last_test_km, g.leasing_or_rental_share, g.median_owner_count,
    :now
FROM grouped g
LEFT JOIN campaigns k
    ON k.make_code = g.make_code AND k.model_code = g.model_code AND k.year = g.year
"""


def rebuild_model_stats(engine: Engine) -> int:
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM registry.model_stats"))
        return conn.execute(
            text(MODEL_STATS_SQL), {"now": utcnow(), "min_cars": MODEL_STATS_MIN_CARS}
        ).rowcount


# ---------- runs ----------


def _set_run(engine: Engine, run_id: uuid.UUID, **values: Any) -> None:
    sets = ", ".join(f"{k} = :{k}" for k in values)
    params = {k: json.dumps(v) if k in {"results", "datasets"} else v for k, v in values.items()}
    with engine.begin() as conn:
        conn.execute(
            text(f"UPDATE registry.load_runs SET {sets} WHERE id = :id"),  # noqa: S608
            {"id": run_id, **params},
        )


def run_status(results: dict[str, dict[str, Any]]) -> RunStatus:
    statuses = {r["status"] for r in results.values()}
    if statuses == {"ok"}:
        return RunStatus.ok
    if "ok" in statuses:
        return RunStatus.partial
    return RunStatus.failed


def execute_run(
    engine: Engine, cfg: LoaderConfig, run_id: uuid.UUID, names: list[str]
) -> RunStatus:
    """Run every dataset in `names`. Never raises (G-3.c); the outcome is on the run row."""
    results: dict[str, dict[str, Any]] = {}
    status = RunStatus.failed
    error: str | None = None
    try:
        needed = cfg.min_free_gb * GB
        if free_disk_bytes(cfg.download_dir) < needed:  # NF-39.b, before any download
            raise InsufficientDisk(f"less than {cfg.min_free_gb} GB free")
        for name in names:
            results[name] = load_dataset(engine, cfg, SOURCES_BY_NAME[name])
            _set_run(engine, run_id, results=results)
        status = run_status(results)
        if status is not RunStatus.failed:
            try:
                stats_rows = rebuild_model_stats(engine)
                log.info("registry model stats rebuilt", extra={"rows": stats_rows})
            except Exception:
                log.exception("registry model stats rebuild failed")
    except InsufficientDisk:
        error = "insufficient_disk"
    except Exception as exc:
        error = f"{type(exc).__name__}: {exc}"[:2000]
        log.exception("registry load run failed")
    _set_run(
        engine, run_id, status=status.value, results=results, error=error, finished_at=utcnow()
    )
    log.info(
        "registry load run finished",
        extra={"run_id": str(run_id), "status": status.value, "error": error},
    )
    return status


def _try_lock(engine: Engine) -> Connection:
    conn = engine.connect()
    try:
        got = conn.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": ADVISORY_LOCK_KEY})
        locked = got.scalar_one()
        conn.commit()
    except Exception:
        conn.close()
        raise
    if not locked:
        conn.close()
        raise LoadInProgress("a registry load is already running")
    return conn


def _unlock(conn: Connection) -> None:
    try:
        conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": ADVISORY_LOCK_KEY})
        conn.commit()
    finally:
        conn.close()


def lock_held(engine: Engine) -> bool:
    with engine.connect() as conn:
        return bool(
            conn.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' "
                    "AND granted AND ((classid::bigint << 32) | objid::bigint) = :k)"
                ),
                {"k": ADVISORY_LOCK_KEY},
            ).scalar_one()
        )


def _create_run(engine: Engine, names: list[str]) -> uuid.UUID:
    run_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO registry.load_runs (id, status, datasets, results, started_at) "
                "VALUES (:id, 'running', :datasets, '{}', :now)"
            ),
            {"id": run_id, "datasets": json.dumps(names), "now": utcnow()},
        )
    return run_id


def resolve_names(names: Iterable[str] | None) -> list[str]:
    wanted = set(names or DATASET_NAMES)
    unknown = wanted - set(DATASET_NAMES)
    if unknown:
        raise ValueError(f"unknown datasets: {sorted(unknown)}")
    return [n for n in DATASET_NAMES if n in wanted]  # always in the documented order


def start_background_run(
    engine: Engine, cfg: LoaderConfig, names: Iterable[str] | None = None
) -> tuple[uuid.UUID, threading.Thread]:
    """POST /internal/v1/registry/load: take the lock here, so a second request gets 409
    (G-11.a), then load in a background thread that holds the lock until it finishes."""
    selected = resolve_names(names)
    lock_conn = _try_lock(engine)
    try:
        run_id = _create_run(engine, selected)
    except Exception:
        _unlock(lock_conn)
        raise

    def work() -> None:
        try:
            execute_run(engine, cfg, run_id, selected)
        finally:
            _unlock(lock_conn)

    thread = threading.Thread(target=work, name=f"registry-load-{run_id}", daemon=True)
    thread.start()
    return run_id, thread


def run_in_foreground(
    engine: Engine, cfg: LoaderConfig, names: Iterable[str] | None = None
) -> tuple[uuid.UUID, RunStatus]:
    selected = resolve_names(names)
    lock_conn = _try_lock(engine)
    try:
        run_id = _create_run(engine, selected)
        return run_id, execute_run(engine, cfg, run_id, selected)
    finally:
        _unlock(lock_conn)


def get_run(engine: Engine, run_id: uuid.UUID) -> dict[str, Any] | None:
    # Check the lock before reading the row. A run commits its outcome and only then drops
    # its lock, so a row still `running` after a lock check that found no lock was truly
    # abandoned. In the other order, a run finishing between the two reads looks interrupted.
    run_lock_held = lock_held(engine)
    with engine.connect() as conn:
        row = (
            conn.execute(text("SELECT * FROM registry.load_runs WHERE id = :id"), {"id": run_id})
            .mappings()
            .first()
        )
    if row is None:
        return None
    run = dict(row)
    if run["status"] == RunStatus.running.value and not run_lock_held:
        # The process that ran it is gone (restart or crash).
        run["status"] = RunStatus.failed.value
        run["error"] = run["error"] or "interrupted"
    return run


def config_from_settings(settings: Any) -> LoaderConfig:
    return LoaderConfig(
        base_url=settings.registry_base_url,
        download_dir=Path(settings.registry_download_dir),
        min_free_gb=settings.registry_min_free_gb,
    )


def main(argv: list[str]) -> int:
    """`python -m listing.registry_load [dataset ...]`: the documented first load (G-11)."""
    from tb_common.logs import configure_logging

    from listing import SERVICE_NAME
    from listing.db import make_engine
    from listing.settings import Settings

    names = argv or None
    try:
        resolve_names(names)
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 2
    # The command line needs DATABASE_URL and the REGISTRY_* settings; it signs no session,
    # so it does not ask for SESSION_SECRET.
    os.environ.setdefault("SESSION_SECRET", "registry-load-cli-" + "x" * 32)
    settings = Settings.from_env()
    configure_logging(SERVICE_NAME, settings.log_level)
    engine = make_engine(settings.database_url)
    try:
        run_id, status = run_in_foreground(engine, config_from_settings(settings), names)
    except LoadInProgress as exc:
        print(exc, file=sys.stderr)
        return 3
    finally:
        engine.dispose()
    print(json.dumps({"run_id": str(run_id), "status": status.value}))
    return 0 if status is RunStatus.ok else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
