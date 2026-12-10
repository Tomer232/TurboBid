"""`python -m listing.request_transcripts <listing_id> ...` (spec 043 TX-6): ask for the
transcription of every read document of these listings, with no fact read again.

Each document gets one `document.transcription_requested` event in the outbox; the relay
sends them and the worker transcribes them like any other. Prints the number of jobs.
"""

from __future__ import annotations

import os
import sys
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing.facts import request_transcription
from listing.models import Document, DocumentStatus


def request_transcripts(db: Session, listing_ids: list[uuid.UUID], now: datetime) -> int:
    """One event per read document of the listings, in one transaction."""
    documents = db.scalars(
        select(Document)
        .where(Document.listing_id.in_(listing_ids), Document.status == DocumentStatus.read)
        .order_by(Document.listing_id, Document.created_at, Document.id)
    ).all()
    for document in documents:
        request_transcription(db, document, now)
    db.commit()
    return len(documents)


def main(argv: list[str]) -> int:
    from listing.db import make_engine
    from listing.settings import Settings

    try:
        listing_ids = [uuid.UUID(value) for value in argv]
    except ValueError:
        listing_ids = []
    if not listing_ids:
        print("usage: python -m listing.request_transcripts <listing_id> ...", file=sys.stderr)
        return 2
    # The command needs DATABASE_URL only; it signs no session.
    os.environ.setdefault("SESSION_SECRET", "request-transcripts-cli-" + "x" * 32)
    engine = make_engine(Settings.from_env().database_url)
    try:
        with Session(engine) as db:
            jobs = request_transcripts(db, listing_ids, datetime.now(UTC))
    finally:
        engine.dispose()
    print(jobs)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
