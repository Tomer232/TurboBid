"""051b B2–B4 / C-21. Real transactions against an empty ledger."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, date, datetime
from threading import Barrier
from uuid import uuid4

import pytest
from listing.history_store import (
    Event,
    Evidence,
    Snapshot,
    advance,
    lock_vehicle,
    retain,
    snapshot,
    vehicle_digest,
)
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

VIN = "X" * 17
KEY = "k" * 32
NOW = datetime(2026, 12, 12, tzinfo=UTC)
VISIT = Event(date(2025, 1, 1), "service", "routine")


@pytest.mark.nodb
def test_b2_keyed_full_vin_only() -> None:
    digest = vehicle_digest(VIN, KEY)
    assert digest and len(digest) == 32
    assert vehicle_digest("x-" + VIN[1:], KEY) == digest
    assert vehicle_digest(VIN, "y" * 32) != digest
    assert vehicle_digest("Y" + VIN[1:], KEY) != digest
    for invalid in (None, "", VIN[-6:], "I" * 17, VIN + "X"):
        assert vehicle_digest(invalid, KEY) is None


def test_b3_race_duplicate_source_and_independent_support(engine: Engine) -> None:
    barrier = Barrier(2)
    listing = uuid4()
    fact = Evidence(uuid4(), uuid4(), "visit.1.kind", VISIT)
    digest = vehicle_digest(VIN, KEY)

    def publish() -> bool:
        with Session(engine) as db, db.begin():
            barrier.wait(timeout=10)
            vehicle = lock_vehicle(db, digest)
            created = retain(db, vehicle, listing, fact, NOW)
            if created:
                advance(db, vehicle, NOW, publisher=listing)
            return created

    with ThreadPoolExecutor(2) as executor:
        tasks = [executor.submit(publish) for _ in range(2)]
        assert sorted(t.result() for t in tasks) == [False, True]
    with Session(engine) as db:
        vehicle = lock_vehicle(db, digest)
        assert not retain(db, vehicle, listing, replace(fact, source_id=uuid4()), NOW)
        assert snapshot(db, vehicle) == Snapshot(1, (VISIT,))
        assert db.scalar(text("SELECT count(*) FROM listing.history_support")) == 2


def test_b4_rollback_and_d13_restricted_payload(db: Session) -> None:
    vehicle = lock_vehicle(db, vehicle_digest(VIN, KEY))
    fact = Evidence(uuid4(), uuid4(), "visit.1.kind", VISIT)
    with pytest.raises(IntegrityError), db.begin_nested():
        assert retain(db, vehicle, uuid4(), fact, NOW)
        advance(db, vehicle, NOW)
        invalid = replace(fact, revision=uuid4(), event=replace(VISIT, value="private text"))
        retain(db, vehicle, uuid4(), invalid, NOW)
    assert snapshot(db, vehicle) == Snapshot(0, ())
    assert not db.scalar(text("SELECT count(*) FROM listing.history_support"))
