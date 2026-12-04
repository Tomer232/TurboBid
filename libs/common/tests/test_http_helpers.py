"""Errors, request id, body limit and JSON logs in libs/common (F-2, NF-1, NF-28, NF-30)."""

from __future__ import annotations

import io
import json
import logging
import re

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict
from tb_common.errors import ProblemError, install_error_handlers
from tb_common.logs import make_handler
from tb_common.middleware import BodySizeLimitMiddleware, PathBodyLimit, RequestIdMiddleware
from tb_common.request_id import accept_or_create, get_request_id


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str


def build_app(max_bytes: int = 1024) -> FastAPI:
    app = FastAPI()
    install_error_handlers(app)
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=max_bytes)
    app.add_middleware(RequestIdMiddleware)

    @app.get("/teapot")
    def teapot() -> dict:
        raise ProblemError(418, "teapot", "short and stout")

    @app.get("/busy")
    def busy() -> dict:
        raise ProblemError(503, "busy", headers={"Retry-After": "10"})

    @app.get("/boom")
    def boom() -> dict:
        raise RuntimeError("secret internals")

    @app.post("/echo")
    def echo(body: Body) -> dict:
        logging.getLogger("test").info("echo", extra={"password": "hunter2"})
        return {"name": body.name, "rid": get_request_id()}

    return app


def test_problem_json_shape():
    """NF-1: a ProblemError becomes problem+json with code and request_id."""
    with TestClient(build_app()) as c:
        resp = c.get("/teapot", headers={"X-Request-Id": "rid-1"})
    assert resp.status_code == 418
    assert resp.headers["content-type"] == "application/problem+json"
    body = resp.json()
    assert body["code"] == "teapot"
    assert body["request_id"] == "rid-1" == resp.headers["x-request-id"]
    assert body["type"] == "urn:turbobid:problem:teapot"


def test_problem_error_headers_reach_the_response():
    """Spec 008 QA-2 and QA-11: a ProblemError can carry headers such as Retry-After."""
    with TestClient(build_app()) as c:
        resp = c.get("/busy")
    assert resp.status_code == 503
    assert resp.headers["retry-after"] == "10"
    assert resp.json()["code"] == "busy"


def test_unhandled_error_is_500_problem_without_internals():
    """NF-1: unhandled exceptions are 500 internal_error, no stack trace in the body."""
    with TestClient(build_app(), raise_server_exceptions=False) as c:
        resp = c.get("/boom", headers={"X-Request-Id": "rid-2"})
    assert resp.status_code == 500
    assert resp.json()["code"] == "internal_error"
    assert resp.headers["x-request-id"] == "rid-2"
    assert "secret internals" not in resp.text
    assert "Traceback" not in resp.text


def test_validation_error_lists_fields():
    """NF-28: unknown fields rejected; validation_error carries errors[{field, message}]."""
    with TestClient(build_app()) as c:
        resp = c.post("/echo", json={"name": "a", "extra": 1})
    assert resp.status_code == 422
    body = resp.json()
    assert body["code"] == "validation_error"
    assert body["errors"] == [{"field": "extra", "message": "extra_forbidden"}]


def test_body_size_limit():
    """NF-28: bodies over the limit get 413 payload_too_large; the limit itself passes."""
    with TestClient(build_app(max_bytes=100)) as c:
        hdrs = {"content-type": "application/json"}
        ok = c.post("/echo", content=json.dumps({"name": "x" * 50}), headers=hdrs)
        big = c.post("/echo", content=json.dumps({"name": "x" * 200}), headers=hdrs)
    assert ok.status_code == 200
    assert big.status_code == 413
    assert big.json()["code"] == "payload_too_large"


def test_body_size_limit_per_path():
    """NF-28 (spec 003): a matching path gets its own limit and 413 code; others keep the
    default. A streamed body is refused as soon as it passes the limit."""
    app = FastAPI()
    install_error_handlers(app)
    upload_limit = PathBodyLimit(re.compile(r"/upload"), max_bytes=300, code="file_too_large")
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=100, path_limits=[upload_limit])

    @app.post("/upload")
    def upload(body: Body) -> dict:
        return {"size": len(body.name)}

    @app.post("/echo")
    def echo(body: Body) -> dict:
        return {"name": body.name}

    def streamed(size: int):
        yield json.dumps({"name": "x" * size}).encode()

    hdrs = {"content-type": "application/json"}
    with TestClient(app) as c:
        upload_ok = c.post("/upload", content=json.dumps({"name": "x" * 250}), headers=hdrs)
        upload_big = c.post("/upload", content=streamed(400), headers=hdrs)
        echo_big = c.post("/echo", content=json.dumps({"name": "x" * 250}), headers=hdrs)
    assert upload_ok.status_code == 200
    assert upload_big.status_code == 413
    assert upload_big.json()["code"] == "file_too_large"
    assert echo_big.status_code == 413
    assert echo_big.json()["code"] == "payload_too_large"


def test_request_id_accept_or_create():
    """Caller ids that are short and plain are kept; others are replaced."""
    assert accept_or_create("abc") == "abc"
    assert accept_or_create("a" * 129) != "a" * 129
    assert accept_or_create("bad id\n") != "bad id\n"
    assert len(accept_or_create(None)) == 32


def test_json_logs_carry_request_id_and_redact():
    """AC-21 / NF-30: log lines are JSON with service and request_id; secrets redacted."""
    stream = io.StringIO()
    handler = make_handler("svc", stream)
    root = logging.getLogger()
    root.addHandler(handler)
    old = root.level
    root.setLevel(logging.INFO)
    try:
        with TestClient(build_app()) as c:
            resp = c.post("/echo", json={"name": "n"}, headers={"X-Request-Id": "abc"})
    finally:
        root.removeHandler(handler)
        root.setLevel(old)
    assert resp.json()["rid"] == "abc"
    lines = [json.loads(line) for line in stream.getvalue().splitlines()]
    echo = next(line for line in lines if line["message"] == "echo")
    assert echo["service"] == "svc"
    assert echo["request_id"] == "abc"
    assert echo["level"] == "info"
    assert echo["password"] == "[redacted]"
    assert "hunter2" not in stream.getvalue()
    access = next(line for line in lines if line["message"] == "request")
    assert access["request_id"] == "abc"
    assert access["status"] == 200
