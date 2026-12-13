"""Helpers for the live feed tests (056 Demo F). Made-up cars only.

`LiveServer` runs a real uvicorn server on a free local port, because a Server-Sent Events
stream never ends and the in-process test client reads a whole response before returning.
`SseReader` is one browser tab: a thread that reads the stream, parses each frame and
records when it arrived.
"""

from __future__ import annotations

import json
import socket
import threading
import time
import uuid
from collections import deque
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

import httpx
import uvicorn
from fastapi import FastAPI
from listing.app import create_app
from listing.models import ModelSpec, Vehicle
from listing.settings import Settings
from listing_testkit import vehicle_row
from sqlalchemy import Engine
from sqlalchemy.orm import Session

EVENTS_PATH = "/api/v1/live/events"
PUBLICATIONS_PATH = "/api/v1/live/publications"
TEST_HEARTBEAT_SECONDS = 0.5


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class LiveServer:
    """listing-service on a real socket, with its own app, pool and live hub."""

    def __init__(self, settings: Settings, **hub_options: Any) -> None:
        self.app: FastAPI = create_app(settings, configure_logs=False)
        self.app.state.live_heartbeat_seconds = TEST_HEARTBEAT_SECONDS
        self.port = free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._hub_options = hub_options
        config = uvicorn.Config(
            self.app, host="127.0.0.1", port=self.port, log_level="warning", lifespan="on"
        )
        self._server = uvicorn.Server(config)
        self._thread = threading.Thread(target=self._server.run, daemon=True)

    def start(self) -> LiveServer:
        self._thread.start()
        deadline = time.monotonic() + 15
        while not self._server.started:
            assert time.monotonic() < deadline, "the live server did not start"
            time.sleep(0.02)
        # Before any stream opens, so no reader sees the swap.
        hub = self.app.state.live_hub
        if "ring_size" in self._hub_options:
            hub._ring = deque(maxlen=self._hub_options["ring_size"])
        for name in ("poll_seconds", "max_streams"):
            if name in self._hub_options:
                setattr(hub, f"_{name}", self._hub_options[name])
        return self

    def stop(self) -> None:
        self._server.should_exit = True
        self._thread.join(timeout=15)
        self.app.state.engine.dispose()

    @property
    def hub(self) -> Any:
        return self.app.state.live_hub


@contextmanager
def live_server(settings: Settings, **hub_options: Any) -> Iterator[LiveServer]:
    server = LiveServer(settings, **hub_options).start()
    try:
        yield server
    finally:
        server.stop()


@dataclass(frozen=True)
class Frame:
    event: str
    id: str | None
    data: dict[str, Any]
    received_at: float  # time.time(), comparable with committed_at


class SseReader:
    """One tab's stream, read on its own thread until `close`."""

    def __init__(
        self,
        base_url: str,
        *,
        after: str | None = None,
        last_event_id: str | None = None,
        name: str = "tab",
    ) -> None:
        self.name = name
        self.frames: list[Frame] = []
        self.status: int | None = None
        self.headers: httpx.Headers | None = None
        self.retry: int | None = None
        self.error: BaseException | None = None
        self._url = base_url + EVENTS_PATH
        self._params = {"after": after} if after is not None else {}
        self._headers = {"Last-Event-ID": last_event_id} if last_event_id is not None else {}
        self._stopping = threading.Event()
        self._changed = threading.Condition()
        self._thread = threading.Thread(target=self._run, daemon=True, name=name)

    def start(self) -> SseReader:
        self._thread.start()
        return self

    def close(self) -> None:
        """Drop the connection, as a closed tab or a proxy timeout would."""
        self._stopping.set()
        self._thread.join(timeout=10)

    def wait_for(self, done: Callable[[list[Frame]], bool], timeout: float = 5.0) -> bool:
        with self._changed:
            return self._changed.wait_for(lambda: done(self.frames) or self.error, timeout)

    def events(self, *types: str) -> list[Frame]:
        return [f for f in self.frames if not types or f.event in types]

    def domain_events(self) -> list[Frame]:
        return self.events("listing.live", "bid.accepted", "auction.closed")

    @property
    def last_id(self) -> str | None:
        ids = [f.id for f in self.frames if f.id is not None]
        return ids[-1] if ids else None

    def _run(self) -> None:
        timeout = httpx.Timeout(10.0, read=TEST_HEARTBEAT_SECONDS * 6)
        try:
            with (
                httpx.Client(timeout=timeout) as client,
                client.stream("GET", self._url, params=self._params, headers=self._headers) as r,
            ):
                self.status, self.headers = r.status_code, r.headers
                with self._changed:
                    self._changed.notify_all()
                if r.status_code != 200:
                    r.read()
                    return
                self._read_frames(r.iter_lines())
        except BaseException as exc:  # noqa: BLE001 - recorded for the test to assert on
            if not self._stopping.is_set():
                self.error = exc
        finally:
            with self._changed:
                self._changed.notify_all()

    def _read_frames(self, lines: Iterator[str]) -> None:
        fields: dict[str, str] = {}
        for line in lines:
            if self._stopping.is_set():
                return
            if line:
                name, _, value = line.partition(":")
                fields[name] = value.removeprefix(" ")
                continue
            if "retry" in fields:
                self.retry = int(fields["retry"])
            if "event" in fields:
                frame = Frame(
                    fields["event"], fields.get("id"), json.loads(fields["data"]), time.time()
                )
                with self._changed:
                    self.frames.append(frame)
                    self._changed.notify_all()
            fields = {}


def signed_in_client(base_url: str, display_name: str) -> httpx.Client:
    client = httpx.Client(base_url=base_url, timeout=10.0)
    resp = client.post(
        "/api/v1/users",
        json={
            "email": f"live-{uuid.uuid4().hex[:10]}@example.com",
            "display_name": display_name,
            "password": "correct horse battery",
        },
    )
    assert resp.status_code == 201, resp.text
    return client


def add_registry_car(
    engine: Engine,
    plate: str,
    *,
    make_code: str = "413",
    make_he: str = "טויוטה יפן",
    make_en: str | None = "Toyota",
    commercial_name: str | None = "COROLLA",
    year: int = 2019,
    fuel: str | None = "petrol",
    merkav: str | None = "סדאן",
    gearbox: str | None = "automatic",
    drive_technology_he: str | None = None,
    seats: str | None = "5",
    with_spec: bool = True,
) -> None:
    """A made-up registry vehicle and, unless `with_spec` is false, its model spec row."""
    model_code = f"M{plate}"
    row = vehicle_row(
        plate,
        make_code=make_code,
        make_he=make_he,
        make_en=make_en,
        model_code=model_code,
        commercial_name=commercial_name,
        year=year,
        fuel=fuel,
    )
    with Session(engine) as db:
        db.add(Vehicle(**row))
        if with_spec:
            db.add(
                ModelSpec(
                    make_code=make_code,
                    model_code=model_code,
                    year=year,
                    model_type="P",
                    gearbox=gearbox,
                    body_type_he=merkav,
                    drive_technology_he=drive_technology_he,
                    safety={},
                    extra={} if seats is None else {"mispar_moshavim": seats},
                )
            )
        db.commit()
