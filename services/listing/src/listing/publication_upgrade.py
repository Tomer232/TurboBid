"""Build live shadow summaries offline. This command never releases them or indexes cards."""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing.db import make_engine
from listing.evaluation import evaluate_in_transaction
from listing.models import Listing, ListingStatus, Publication
from listing.publication import mode
from listing.settings import Settings


def rebuild(db: Session, now: datetime) -> dict[str, int]:
    """Run with writers paused. A partial rebuild rolls back on any failure."""
    if mode(db) != "shadow":
        raise ValueError("Set DISCLOSURE_PUBLICATION=shadow to compare orders")
    live = select(Listing).where(Listing.status == ListingStatus.live)
    rows = db.scalars(live.order_by(Listing.id).with_for_update()).all()
    old = [
        row.id
        for row in db.scalars(live.order_by(Listing.rank_key.desc(), Listing.ends_at, Listing.id))
    ]
    for row in rows:
        evaluate_in_transaction(db, row, now, migration=True)
    db.flush()
    new = [
        row.id
        for row in db.scalars(
            live.join(Publication).order_by(
                Publication.rank_key.desc(), Listing.ends_at, Listing.id
            )
        )
    ]
    if set(old) != set(new):
        raise RuntimeError("Incomplete shadow evaluation")
    return {
        "live": len(old),
        "evaluated": len(new),
        "moved": sum(x != y for x, y in zip(old, new, strict=True)),
    }


def main() -> None:
    settings = Settings.from_env()
    engine = make_engine(settings.database_url)
    try:
        with Session(engine, info={"settings": settings}, autoflush=False) as db, db.begin():
            counts = rebuild(db, datetime.now(UTC))
        print(counts)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
