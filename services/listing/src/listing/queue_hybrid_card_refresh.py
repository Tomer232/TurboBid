"""Spec 036 HD-7: queue the existing card refresh once, after the new APIs are healthy."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import Engine, exists, select
from sqlalchemy.dialects.postgresql import insert

from listing.db import make_engine
from listing.listing_filters import drive_technology_code
from listing.models import HYBRID_DRIVE_TECHNOLOGIES, Listing, ListingStatus, Outbox
from listing.settings import Settings

EVENT_ID = uuid5(NAMESPACE_URL, "turbobid/spec-036/listing-card-refresh")


def queue_refresh(engine: Engine) -> None:
    legacy_hybrids = exists().where(
        Listing.status == ListingStatus.live,
        Listing.car[("specs", "drive_technology")].astext.is_(None),
        drive_technology_code().in_(HYBRID_DRIVE_TECHNOLOGIES),
    )
    with engine.begin() as conn:
        if conn.scalar(select(legacy_hybrids)):
            conn.execute(
                insert(Outbox)
                .values(
                    id=EVENT_ID,
                    event_type="badges.reevaluate",
                    payload={
                        "event_id": str(EVENT_ID),
                        "occurred_at": datetime.now(UTC).isoformat(),
                    },
                )
                .on_conflict_do_nothing(index_elements=[Outbox.id])
            )


def main() -> None:
    engine = make_engine(Settings.from_env().database_url)
    try:
        queue_refresh(engine)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
