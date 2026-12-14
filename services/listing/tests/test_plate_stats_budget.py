"""Spec 060 AC5 on the public plate route: at most one indexed stats lookup per visitor, by
the full model key, and no aggregate or network work.

The registry is the CSV fixture fleet (registry_testkit) loaded through the real loader into
real Postgres. Only the statements issued while the request runs are recorded, so the load
and the publication it does are outside the budget. Other registry reads on the plate path
(the car card, its history, specs and price) are allowed; only the comparison tables are
counted. How Postgres plans these reads on fixture-sized tables is not asserted.
"""

from __future__ import annotations

import re
import socket
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta
from typing import Any

import botocore.client
import pytest
from comparison_testkit import add_cars, cars
from registry_testkit import PLATE_MOTORCYCLE, PLATE_NOWHERE, PLATE_PERSONAL_IMPORT, load
from sqlalchemy import event, text
from test_model_publication import PUNTO_KEY, TODAY, fleet

PUNTO_PLATE = "1000004"  # the fixture Punto, first registered in its manufacture year
STATS_TABLE = re.compile(r"\bregistry\.model_stats\b")  # not model_stats_publications
AGGREGATE_TABLES = ("model_cohort_history", "model_stats_publications")
AGGREGATE_SQL = re.compile(r"\b(group by|percentile_cont|percentile_disc)\b", re.IGNORECASE)
PUNTO_COHORT = {"make_code": "737", "model_code": "12", "year": 2011, "model_type": "P"}


@contextmanager
def outbound_calls() -> Iterator[list[str]]:
    """Every outbound call made inside the block: a Python socket connect (HTTP clients,
    Bedrock, Langfuse) or an AWS API call, mocked or not. Postgres runs over libpq, not
    Python sockets, so it is not counted."""
    calls: list[str] = []

    def refuse_connect(sock: socket.socket, address: Any) -> None:
        calls.append(f"socket {address}")
        raise OSError("tests make no network connections")

    original_api_call = botocore.client.BaseClient._make_api_call

    def record_api_call(client: Any, operation: str, params: dict) -> Any:
        calls.append(f"aws {operation}")
        return original_api_call(client, operation, params)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(socket.socket, "connect", refuse_connect)
        patch.setattr(botocore.client.BaseClient, "_make_api_call", record_api_call)
        yield calls


def look_up(make_client, engine, plate: str) -> tuple[Any, list[tuple[str, Any]]]:
    """One fresh visitor's plate lookup and the statements it ran, with their parameters.
    The visitor is created first: on Windows its event loop opens a loopback socket pair,
    which is not part of the request."""
    visitor = make_client()
    statements: list[tuple[str, Any]] = []

    def record(conn, cursor, statement, parameters, *args) -> None:
        statements.append((statement, parameters))

    event.listen(engine, "before_cursor_execute", record)
    try:
        with outbound_calls() as outbound:
            response = visitor.get(f"/api/v1/registry/plates/{plate}")
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert outbound == [], (plate, outbound)
    return response, statements


def stats_reads(statements: list[tuple[str, Any]]) -> list[tuple[str, Any]]:
    return [(sql, params) for sql, params in statements if STATS_TABLE.search(sql)]


def assert_no_aggregate_reads(statements: list[tuple[str, Any]]) -> None:
    for sql, _params in statements:
        assert not any(table in sql for table in AGGREGATE_TABLES), sql
        assert not AGGREGATE_SQL.search(sql), sql


def assert_one_keyed_stats_read(statements: list[tuple[str, Any]]) -> None:
    """Exactly one read of registry.model_stats, an equality on all three key columns with
    the Punto's key as parameters: an index lookup, not a scan of the table."""
    reads = stats_reads(statements)
    assert len(reads) == 1, reads
    sql, params = reads[0]
    where = sql.split("WHERE", 1)[1]
    for column in ("make_code", "model_code", "year"):
        assert f"registry.model_stats.{column} = " in where, sql
    assert sorted(map(str, params.values())) == sorted(map(str, PUNTO_KEY)), params


def test_060_ac5_plate_with_a_comparison_makes_one_keyed_stats_read(
    engine, registry_files, make_client
):
    fleet(registry_files, puntos=31)
    load(engine, registry_files)
    for _visitor in range(2):
        response, statements = look_up(make_client, engine, PUNTO_PLATE)
        body = response.json()
        assert response.status_code == 200 and body["outcome"] == "ok"
        assert body["model_stats"]["commercial_name"] == "PUNTO"
        assert body["model_stats"]["car_count"] == 31
        assert_one_keyed_stats_read(statements)
        assert_no_aggregate_reads(statements)


def remove_punto_stats(engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "DELETE FROM registry.model_stats WHERE make_code = :m AND model_code = :c "
                "AND year = :y"
            ),
            dict(zip(("m", "c", "y"), PUNTO_KEY, strict=True)),
        )


@pytest.mark.parametrize("case", ["missing", "stale"])
def test_060_ac5_eligible_plate_without_a_served_comparison_stays_in_budget(
    case, engine, registry_files, make_client
):
    """An eligible car whose key has no row, or only a stale one: still one keyed read, and
    no fallback to aggregates."""
    fleet(registry_files, puntos=31)
    if case == "stale":
        load(engine, registry_files, today=TODAY - timedelta(days=4))
    else:
        load(engine, registry_files)
        remove_punto_stats(engine)
    response, statements = look_up(make_client, engine, PUNTO_PLATE)
    body = response.json()
    assert response.status_code == 200 and body["outcome"] == "ok"
    assert body["model_stats"] is None
    assert_one_keyed_stats_read(statements)
    assert_no_aggregate_reads(statements)


def test_060_ac5_keyless_or_unsupported_lookups_skip_the_stats_query(
    engine, registry_files, make_client
):
    """No stats query when there is no key to look up: a car without a model code, a car
    first registered after its manufacture year (even though its key has a published row),
    a non-`ok` outcome, an unknown plate and an invalid one."""
    fleet(registry_files, puntos=31)
    load(engine, registry_files)
    [keyless] = add_cars(engine, cars(1, model_code=None))
    [registered_late] = add_cars(engine, cars(1, **PUNTO_COHORT, first_registration="2012-05"))
    expected = {
        keyless: (200, "ok"),
        registered_late: (200, "ok"),
        PLATE_PERSONAL_IMPORT: (200, "ok_personal_import"),
        PLATE_MOTORCYCLE: (200, "vehicle_class_not_supported"),
        PLATE_NOWHERE: (200, "plate_not_found"),
        "12": (422, None),
    }
    for plate, (status, outcome) in expected.items():
        response, statements = look_up(make_client, engine, plate)
        body = response.json()
        assert response.status_code == status, (plate, body)
        if outcome is not None:
            assert body["outcome"] == outcome and body["model_stats"] is None, (plate, body)
        assert stats_reads(statements) == [], plate
        assert_no_aggregate_reads(statements)
