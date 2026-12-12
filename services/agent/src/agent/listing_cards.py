"""Listing cards (R-5, storage only): one chunk per listing, text rendered by listing-service."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Request
from sqlalchemy import select
from tb_common.openapi import errors

from agent.corpus import check_corpus_model, record_corpus_model
from agent.db import DB, lock_for_transaction
from agent.models import Chunk, ChunkKind
from agent.problems import EMBEDDING_ERROR_CODES
from agent.schemas import ListingCardIn, ListingCardStored

router = APIRouter(tags=["chunks"])


@router.put(
    "/chunks/listing-cards/{listing_id}",
    response_model=ListingCardStored,
    responses=errors(*EMBEDDING_ERROR_CODES),
)
def put_listing_card(
    listing_id: uuid.UUID, body: ListingCardIn, request: Request, db: DB
) -> ListingCardStored:
    """R-5.a: replace this listing's card. The same text again makes no embedding call."""
    bedrock = request.app.state.bedrock
    with db.begin():
        lock_for_transaction(db, f"listing_card:{listing_id}")
        check_corpus_model(db, bedrock.model)
        card = db.scalar(
            select(Chunk).where(
                Chunk.kind == ChunkKind.listing_card, Chunk.listing_id == listing_id
            )
        )
        if (
            card is not None
            and card.card_revision is not None
            and (body.evaluation_revision is None or body.evaluation_revision <= card.card_revision)
        ):
            return ListingCardStored(embedded=False)
        if card is not None and card.embedded_text == body.text:
            card.card_revision = body.evaluation_revision
            return ListingCardStored(embedded=False)
        vector = bedrock.embed(body.text, {"listing_id": str(listing_id)}).vector
        if card is None:
            card = Chunk(kind=ChunkKind.listing_card, listing_id=listing_id)
            db.add(card)
        card.card_revision = body.evaluation_revision
        card.text = card.embedded_text = body.text
        card.embedding = vector
        card.embedding_model_id = bedrock.model.model_id
        record_corpus_model(db, bedrock.model)
    return ListingCardStored(embedded=True)
