"""059G DF-3: deleting draft file objects that nothing owns, durably and never twice-owned.

Before an upload puts its object, the key is recorded as owed here in its own committed
transaction. The upload's own transaction removes that record together with writing the
file row, so either the row owns the object or the record does. A deleted file or draft
records its keys in the transaction that removes the rows. After the commit the object is
deleted at once; if storage fails, the record stays and the periodic pass retries it.

An object is deleted only while no draft file, photo, staged photo or document names its
key, so a record left over after a transfer to a listing can never remove a surviving file.
Logs carry counts and error types only, never a key.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from datetime import datetime, timedelta

from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy import delete, exists, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from listing.file_store import FileStore
from listing.models import Document, Photo, SellerDraftFile, SellerDraftFileCleanup, StagedPhoto

log = logging.getLogger("listing.draft_file_cleanup")

# Far longer than any upload request, so the pass never takes an object whose upload is
# still between putting it and committing its row.
SETTLE_TIME = timedelta(hours=1)
CLEANUP_BATCH = 100


def owe_cleanup(db: Session, keys: Iterable[str], now: datetime) -> None:
    for key in keys:
        db.execute(
            insert(SellerDraftFileCleanup)
            .values(s3_key=key, created_at=now)
            .on_conflict_do_nothing(index_elements=["s3_key"])
        )


def settle_cleanup(db: Session, key: str) -> bool:
    """Take the record back for an object a new row is about to own. False when the
    periodic pass already took it, so the object may be gone and the upload must fail."""
    taken = db.execute(
        delete(SellerDraftFileCleanup)
        .where(SellerDraftFileCleanup.s3_key == key)
        .returning(SellerDraftFileCleanup.s3_key)
    ).first()
    return taken is not None


def key_in_use(db: Session, key: str) -> bool:
    return bool(
        db.scalar(
            select(
                or_(
                    exists().where(SellerDraftFile.s3_key == key),
                    exists().where(Photo.s3_key == key),
                    exists().where(StagedPhoto.s3_key == key),
                    exists().where(Document.s3_key == key),
                )
            )
        )
    )


def retire_one(db: Session, store: FileStore, key: str) -> bool:
    """Delete one owed object in the caller's open transaction and drop its record; the
    caller commits. False when another pass holds it or storage failed: it stays owed."""
    record = db.scalar(
        select(SellerDraftFileCleanup)
        .where(SellerDraftFileCleanup.s3_key == key)
        .with_for_update(skip_locked=True)
    )
    if record is None:
        return False
    if not key_in_use(db, key):
        try:
            store.delete(key)
        except (BotoCoreError, ClientError) as exc:
            log.warning("draft file object not deleted yet", extra={"error": type(exc).__name__})
            return False
    db.delete(record)
    return True


def retire_now(db: Session, store: FileStore, keys: Iterable[str]) -> None:
    """After a commit or a rollback: try the objects at once, each in its own transaction."""
    for key in keys:
        try:
            retire_one(db, store, key)
            db.commit()
        except Exception as exc:  # noqa: BLE001 - the record stays and the pass retries
            db.rollback()
            log.warning("draft file cleanup deferred", extra={"error": type(exc).__name__})


def retire_owed_objects(
    sessions: sessionmaker[Session],
    store: FileStore,
    clock: Callable[[], datetime],
    stopping: Callable[[], bool] = lambda: False,
) -> int:
    """The periodic pass: every record older than SETTLE_TIME, one short transaction per
    object. Returns how many records went."""
    retired = 0
    while not stopping():
        with sessions() as db:
            keys = db.scalars(
                select(SellerDraftFileCleanup.s3_key)
                .where(SellerDraftFileCleanup.created_at <= clock() - SETTLE_TIME)
                .order_by(SellerDraftFileCleanup.created_at)
                .limit(CLEANUP_BATCH)
            ).all()
            db.rollback()
            done = 0
            for key in keys:
                if stopping():
                    return retired + done
                done += retire_one(db, store, key)
                db.commit()
        retired += done
        if len(keys) < CLEANUP_BATCH or done == 0:
            return retired
    return retired
