"""The access log names the route, never the request path (ADR 015, spec 056 A4, PLATE-1).

The plates below are synthetic. Each request's path or query carries one, and no log
record or emitted JSON line may contain it in any spelling.
"""

from __future__ import annotations

import io
import json
import logging
from collections.abc import Iterator

import pytest
from fastapi import APIRouter, FastAPI, Path
from fastapi.testclient import TestClient
from tb_common.errors import ProblemError, install_error_handlers
from tb_common.logs import make_handler
from tb_common.middleware import BodySizeLimitMiddleware, RequestIdMiddleware

PLATE_DIGITS = "9876543"
MISSING_DIGITS = "1112223"
LIMITED_DIGITS = "4445556"
FAILING_DIGITS = "7778889"
SYNTHETIC_DIGITS = (PLATE_DIGITS, MISSING_DIGITS, LIMITED_DIGITS, FAILING_DIGITS)
PLATE_ROUTE = "/registry/{plate}"
CHECK_ROUTE = "/registry/{plate}/check"
LOOKUP_ROUTE = "/registry/plates/{plate}"
FAILING_FORMATTED = f"{FAILING_DIGITS[:2]}-{FAILING_DIGITS[2:5]}-{FAILING_DIGITS[5:]}"


def build_app() -> FastAPI:
    app = FastAPI()
    install_error_handlers(app)
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=16)
    app.add_middleware(RequestIdMiddleware)

    @app.get(PLATE_ROUTE)
    def look_up(plate: str = Path(pattern=r"^[0-9-]{5,10}$")) -> dict:
        digits = plate.replace("-", "")
        if digits == MISSING_DIGITS:
            raise ProblemError(404, "plate_not_found")
        if digits == LIMITED_DIGITS:
            raise ProblemError(429, "rate_limited", headers={"Retry-After": "30"})
        if digits == FAILING_DIGITS:
            raise RuntimeError("registry unavailable")
        return {"plate": plate}

    @app.post(CHECK_ROUTE)
    def check(plate: str) -> dict:
        return {"plate": plate}

    return app


@pytest.fixture
def emitted() -> Iterator[tuple[io.StringIO, list[logging.LogRecord]]]:
    """Capture the JSON lines a service would print and the raw access records."""
    stream = io.StringIO()
    records: list[logging.LogRecord] = []

    class Collect(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            records.append(record)

    json_handler = make_handler("svc", stream)
    collector = Collect()
    root = logging.getLogger()
    old_level = root.level
    root.addHandler(json_handler)
    root.addHandler(collector)
    root.setLevel(logging.INFO)
    try:
        yield stream, records
    finally:
        root.removeHandler(json_handler)
        root.removeHandler(collector)
        root.setLevel(old_level)


def access_lines(stream: io.StringIO) -> list[dict]:
    lines = [json.loads(line) for line in stream.getvalue().splitlines()]
    return [line for line in lines if line["logger"] == "tb_common.access"]


def service_side(records: list[logging.LogRecord]) -> list[logging.LogRecord]:
    """Leave out the test client's own httpx lines, which print the URL it sent."""
    return [record for record in records if not record.name.startswith(("httpx", "httpcore"))]


def assert_no_plate(stream: io.StringIO, records: list[logging.LogRecord]) -> None:
    kept = service_side(records)
    text = "\n".join(
        line for line in stream.getvalue().splitlines() if '"logger": "httpx' not in line
    )
    record_text = " ".join(str(vars(record)) for record in kept)
    assert any(record.name == "tb_common.access" for record in kept)
    for digits in SYNTHETIC_DIGITS:
        formatted = f"{digits[:2]}-{digits[2:5]}-{digits[5:]}"
        encoded = formatted.replace("-", "%2D")
        for spelling in (digits, formatted, encoded):
            assert spelling not in text
            assert spelling not in record_text


@pytest.mark.parametrize(
    ("url", "status", "route"),
    [
        (f"/registry/{PLATE_DIGITS}", 200, PLATE_ROUTE),
        ("/registry/98-765-43", 200, PLATE_ROUTE),
        ("/registry/98%2D765%2D43", 200, PLATE_ROUTE),
        (f"/registry/{PLATE_DIGITS}?plate={PLATE_DIGITS}&lang=he", 200, PLATE_ROUTE),
        (f"/registry/{PLATE_DIGITS}x", 422, PLATE_ROUTE),
        ("/registry/11-122-23", 404, PLATE_ROUTE),
        (f"/registry/{LIMITED_DIGITS}", 429, PLATE_ROUTE),
        (f"/nowhere/{PLATE_DIGITS}?plate={PLATE_DIGITS}", 404, "unmatched"),
    ],
)
def test_access_log_keeps_plates_out(emitted, url: str, status: int, route: str):
    """PLATE-1: success, invalid, missing, rate-limited and unrouted requests log the
    route template with method, status, timing and request id, and no plate."""
    stream, records = emitted
    with TestClient(build_app()) as client:
        response = client.get(url, headers={"X-Request-Id": "rid-plate"})
    assert response.status_code == status
    if status == 200:
        assert response.json()["plate"].replace("-", "") == PLATE_DIGITS
    [access] = access_lines(stream)
    assert access["message"] == "request"
    assert access["route"] == route
    assert access["method"] == "GET"
    assert access["status"] == status
    assert access["request_id"] == "rid-plate"
    assert isinstance(access["duration_ms"], float)
    assert "path" not in access
    assert_no_plate(stream, records)


def test_unhandled_error_logs_route_not_plate(emitted):
    """PLATE-1: a failing plate request logs the 500 under its route template."""
    stream, records = emitted
    with TestClient(build_app(), raise_server_exceptions=False) as client:
        response = client.get("/registry/77-788-89", headers={"X-Request-Id": "rid-fail"})
    assert response.status_code == 500
    assert response.headers["x-request-id"] == "rid-fail"
    [failure, access] = access_lines(stream)
    assert failure["message"] == "unhandled error"
    assert access["route"] == PLATE_ROUTE
    assert access["status"] == 500
    assert access["request_id"] == "rid-fail"
    assert_no_plate(stream, records)


@pytest.mark.parametrize(
    ("method", "body", "status"),
    [("POST", b"x" * 64, 413), ("PUT", b"", 405)],
)
def test_requests_stopped_before_the_endpoint_log_the_route(
    emitted, method: str, body: bytes, status: int
):
    """PLATE-1: the body limit answers before routing and a wrong method stops at the
    router; both still log a stable route label and no plate."""
    stream, records = emitted
    with TestClient(build_app()) as client:
        response = client.request(
            method,
            f"/registry/{PLATE_DIGITS}/check?plate={PLATE_DIGITS}",
            content=body,
        )
    assert response.status_code == status
    [access] = access_lines(stream)
    assert access["route"] == CHECK_ROUTE
    assert access["method"] == method
    assert access["status"] == status
    assert_no_plate(stream, records)


class FakeDatabaseError(Exception):
    """Shaped like a SQLAlchemy error: the statement and its bound parameters ride along."""

    def __init__(self, statement: str, params: dict) -> None:
        super().__init__(f"{statement}\n[parameters: {params}]")
        self.statement = statement
        self.params = params


def build_failing_plate_app() -> FastAPI:
    """The plate route under two prefixes, failing the ways a registry read can, beside
    an unrelated route whose failure must keep its full diagnostics."""
    app = FastAPI()
    install_error_handlers(app)
    app.add_middleware(RequestIdMiddleware)
    router = APIRouter()

    @router.get(LOOKUP_ROUTE)
    def look_up(plate: str) -> dict:
        digits = plate.replace("-", "")
        if plate.startswith("formatted"):
            raise ValueError(f"no registry row for {FAILING_FORMATTED}")
        try:
            raise FakeDatabaseError(
                "SELECT * FROM vehicles WHERE plate = %(plate_1)s", {"plate_1": digits}
            )
        except FakeDatabaseError as database_error:
            if plate.startswith("context"):
                raise RuntimeError("registry read failed")  # noqa: B904 - implicit context is the case under test
            raise RuntimeError("registry read failed") from database_error

    @router.get("/reports/{report_id}")
    def report(report_id: str) -> dict:
        raise RuntimeError(f"report {report_id} broke")

    app.include_router(router, prefix="/api/v1")
    app.include_router(router, prefix="/internal")
    return app


@pytest.mark.parametrize(
    ("url", "route", "exc_type"),
    [
        ("/api/v1/registry/plates/formatted-77-788-89", LOOKUP_ROUTE, "ValueError"),
        (f"/api/v1/registry/plates/{FAILING_FORMATTED}", LOOKUP_ROUTE, "RuntimeError"),
        ("/internal/registry/plates/77%2D788%2D89", LOOKUP_ROUTE, "RuntimeError"),
        (f"/api/v1/registry/plates/context-{FAILING_DIGITS}", LOOKUP_ROUTE, "RuntimeError"),
    ],
)
def test_failed_plate_lookup_logs_no_exception_details(
    emitted, url: str, route: str, exc_type: str
):
    """PLATE-1, spec 056 A4 follow-up: a plate lookup that fails with the plate in its
    message, or in the SQL parameters of a chained cause or context, logs only the error
    type, route and request id, and still answers with the 500 problem. The route label
    has no prefix, as in the listing app, so scoping cannot rely on one."""
    stream, records = emitted
    with TestClient(build_failing_plate_app(), raise_server_exceptions=False) as client:
        response = client.get(url, headers={"X-Request-Id": "rid-db"})
    assert response.status_code == 500
    assert response.json()["code"] == "internal_error"
    assert response.headers["x-request-id"] == "rid-db"
    assert_no_plate(stream, records)
    assert "SELECT" not in stream.getvalue()
    assert "Traceback" not in stream.getvalue()
    [failure_record] = [r for r in records if r.getMessage() == "unhandled error"]
    assert failure_record.exc_info is None
    assert failure_record.exc_text is None
    assert failure_record.args == ()
    [failure, access] = access_lines(stream)
    assert failure["message"] == "unhandled error"
    assert failure["level"] == "error"
    assert "exc" not in failure
    assert failure["exc_type"] == exc_type
    assert failure["route"] == route
    assert failure["request_id"] == "rid-db"
    assert access["route"] == route
    assert access["status"] == 500
    assert access["request_id"] == "rid-db"


def test_unrelated_failure_keeps_its_traceback(emitted):
    """Routes that carry no plate keep the full exception in the unhandled error record."""
    stream, records = emitted
    with TestClient(build_failing_plate_app(), raise_server_exceptions=False) as client:
        response = client.get("/api/v1/reports/r-17", headers={"X-Request-Id": "rid-report"})
    assert response.status_code == 500
    assert response.json()["code"] == "internal_error"
    [failure, access] = access_lines(stream)
    assert failure["message"] == "unhandled error"
    assert failure["exc_type"] == "RuntimeError"
    assert "Traceback" in failure["exc"]
    assert "report r-17 broke" in failure["exc"]
    assert failure["request_id"] == "rid-report"
    assert access["route"] == "/reports/{report_id}"
    [failure_record] = [r for r in records if r.getMessage() == "unhandled error"]
    assert failure_record.exc_info is not None
