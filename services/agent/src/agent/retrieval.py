"""Retrieval (R-4, Q-7): vector and full-text rankings over a candidate set, fused by
reciprocal rank fusion in one SQL statement.

The candidate set is the WHERE clause of both rankings, so a chunk outside it is never ranked
and can never be returned, whatever the query says (Q-7.a).
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Mapping, Sequence
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import (
    ColumnElement,
    Integer,
    Row,
    and_,
    case,
    cast,
    exists,
    false,
    func,
    null,
    or_,
    select,
    true,
)
from sqlalchemy.orm import Session
from tb_common.openapi import errors

from agent.bedrock import BedrockClient
from agent.corpus import check_corpus_model
from agent.db import DB
from agent.document_text import ListingGuard, listing_private_terms
from agent.models import Chunk, ChunkKind
from agent.problems import EMBEDDING_ERROR_CODES
from agent.query_cache import ExpiringCache, query_key
from agent.schemas import (
    CardSearchHit,
    CardSearchIn,
    CardSearchResults,
    DocumentRevisions,
    ListingSearchHit,
    ListingSearchIn,
    ListingSearchResults,
    ModelKey,
    SearchMode,
)

router = APIRouter(tags=["retrieval"])

RANKING_DEPTH = 30
RRF_CONSTANT = 60
MAX_QUERY_WORDS = 64


@router.post(
    "/retrieval/search",
    response_model=ListingSearchResults,
    responses=errors(*EMBEDDING_ERROR_CODES),
)
def search_listing(body: ListingSearchIn, request: Request, db: DB) -> ListingSearchResults:
    """R-4.a, Q-7.a: this listing's document chunks, plus its model's statistics chunk when a
    model key is given. Never another listing's chunks, never a listing card. Document text
    comes back guarded, as the assistant sees it (043 GD-6)."""
    rows = rank_chunks(
        db,
        request.app.state.bedrock,
        listing_candidates(
            body.listing_id, body.model, body.document_revisions, body.model_stats_revision
        ),
        body.query,
        body.top_k,
        body.mode,
        {"listing_id": str(body.listing_id)},
    )
    with db.begin():
        guard = ListingGuard(listing_private_terms(db, body.listing_id), [])
    return ListingSearchResults(
        results=[
            ListingSearchHit(
                chunk_id=row.id,
                kind=row.kind,
                document_id=row.document_id,
                page=row.page,
                text=guard.chunk_text(row.kind, row.text),
                embedded_text=guard.chunk_text(row.kind, row.embedded_text),
                score=row.score,
                vector_rank=row.vector_rank,
                text_rank=row.text_rank,
            )
            for row in rows
        ]
    )


@router.post(
    "/retrieval/listing-cards",
    response_model=CardSearchResults,
    responses=errors(*EMBEDDING_ERROR_CODES),
)
def search_listing_cards(body: CardSearchIn, request: Request, db: DB) -> CardSearchResults:
    """R-4.b: rank the cards of exactly these listings."""
    candidates = card_candidates(body.listing_ids)
    if body.revisions is None:
        candidates = and_(candidates, Chunk.card_revision.is_(None))
    else:
        # Missing or stale vectors must not demote a listing. Fall back to trust for the set.
        candidates = and_(
            candidates,
            or_(
                false(),
                *(
                    and_(Chunk.listing_id == key, Chunk.card_revision == revision)
                    for key, revision in body.revisions.items()
                    if key in body.listing_ids
                ),
            ),
        )
        current = db.scalars(select(Chunk.listing_id).where(candidates)).all()
        db.commit()
        if set(current) != set(body.listing_ids):
            return CardSearchResults(results=[])
    # 015 FB-4: a repeat query reuses its vector; candidates and rankings are read fresh.
    rows = rank_chunks(
        db,
        request.app.state.bedrock,
        candidates,
        body.query,
        body.top_k,
        body.mode,
        {},
        query_vectors=request.app.state.card_query_vectors,
    )
    return CardSearchResults(
        results=[
            CardSearchHit(
                listing_id=row.listing_id,
                score=row.score,
                vector_rank=row.vector_rank,
                text_rank=row.text_rank,
            )
            for row in rows
        ]
    )


def listing_candidates(
    listing_id: uuid.UUID,
    model: ModelKey | None,
    document_revisions: DocumentRevisions | None = None,
    model_stats_revision: uuid.UUID | None = None,
) -> ColumnElement[bool]:
    """Q-7.a: the listing's document chunks, and its model's statistics chunk when given.
    043 TC-3: a document's transcript chunks only while it is one of the accepted documents
    in `document_revisions`, or any of the listing's documents when the map is not sent.
    Spec 060: the statistics chunk only when it was rendered from the publication
    `model_stats_revision`, so a chunk not yet refreshed (even after a same-day correction),
    expired, withheld or legacy is never used."""
    revision_filter = (
        Chunk.document_revision.is_(None)
        if document_revisions is None
        else or_(
            false(),
            *(
                and_(Chunk.document_id == document_id, Chunk.document_revision == revision)
                for document_id, revision in document_revisions.items()
            ),
        )
    )
    accepted_document = (
        true() if document_revisions is None else Chunk.document_id.in_(list(document_revisions))
    )
    candidates = or_(
        and_(Chunk.kind == ChunkKind.document, Chunk.listing_id == listing_id, revision_filter),
        and_(Chunk.kind == ChunkKind.transcript, Chunk.listing_id == listing_id, accepted_document),
    )
    if model is None or model_stats_revision is None:
        return candidates
    return or_(
        candidates,
        and_(
            Chunk.kind == ChunkKind.model_stats,
            Chunk.make_code == model.make_code,
            Chunk.model_code == model.model_code,
            Chunk.year == model.year,
            Chunk.stats_revision == model_stats_revision,
        ),
    )


def card_candidates(listing_ids: list[uuid.UUID]) -> ColumnElement[bool]:
    """R-4.b: the cards of exactly these listings."""
    return and_(Chunk.kind == ChunkKind.listing_card, Chunk.listing_id.in_(listing_ids))


def rank_chunks(
    db: Session,
    bedrock: BedrockClient,
    candidates: ColumnElement[bool],
    query: str,
    top_k: int,
    mode: SearchMode,
    trace_metadata: Mapping[str, Any],
    trace_parent: Any | None = None,
    query_vectors: ExpiringCache[tuple[float, ...]] | None = None,
) -> list[Row[Any]]:
    """The top `top_k` candidates for `query`. No candidates: no embedding call (R-4.e).
    With a `trace_parent` the query's embedding is traced inside it; with `query_vectors`
    a query embedded recently is not embedded again."""
    with db.begin():
        check_corpus_model(db, bedrock.model)
        if not db.scalar(select(exists().where(candidates))):
            return []
        vector_ranking = text_ranking = None
        if mode != SearchMode.fulltext:
            query_vector = _query_vector(
                bedrock, query, trace_metadata, trace_parent, query_vectors
            )
            vector_ranking = _vector_ranking(candidates, query_vector)
        if mode != SearchMode.vector:
            text_ranking = _text_ranking(candidates, query)
        return list(db.execute(_fused(vector_ranking, text_ranking, top_k)).all())


def _query_vector(
    bedrock: BedrockClient,
    query: str,
    trace_metadata: Mapping[str, Any],
    trace_parent: Any | None,
    query_vectors: ExpiringCache[tuple[float, ...]] | None,
) -> list[float]:
    if query_vectors is None:
        return bedrock.embed(query, trace_metadata, trace_parent).vector
    # The model is part of the key, so a vector from another model is never reused.
    key = (bedrock.model.model_id, bedrock.model.dimension, query_key(query))
    vector = query_vectors.get(key)
    if vector is None:
        vector = tuple(bedrock.embed(query, trace_metadata, trace_parent).vector)
        query_vectors.put(key, vector)
    return list(vector)


def _vector_ranking(candidates: ColumnElement[bool], query_vector: list[float]) -> Any:
    distance = Chunk.embedding.cosine_distance(query_vector)
    return (
        select(
            Chunk.id.label("chunk_id"),
            func.row_number().over(order_by=[distance, Chunk.id]).label("rank"),
        )
        .where(candidates)
        .order_by(distance, Chunk.id)
        .limit(RANKING_DEPTH)
        .cte("vector_ranking")
    )


def _text_ranking(candidates: ColumnElement[bool], query: str) -> Any:
    """Postgres full-text with the `simple` configuration: exact words, no stemming, so
    Hebrew works (R-4). A chunk matches when it holds any word of the query."""
    words = list(dict.fromkeys(re.findall(r"\w+", query.lower())))[:MAX_QUERY_WORDS]
    tsquery = func.to_tsquery("simple", " | ".join(words))
    relevance = func.ts_rank(Chunk.search_vector, tsquery)
    # Repeated terms on a form can outscore a repair line matching more of the query.
    # With positions stripped each matching lexeme contributes once. Keep the original
    # frequency score for ties and the original ranking for card searches.
    coverage = case(
        (
            Chunk.kind != ChunkKind.listing_card,
            func.ts_rank(func.strip(Chunk.search_vector), tsquery),
        ),
        else_=0,
    )
    order = [coverage.desc(), relevance.desc(), Chunk.id]
    return (
        select(
            Chunk.id.label("chunk_id"),
            func.row_number().over(order_by=order).label("rank"),
        )
        .where(candidates, Chunk.search_vector.bool_op("@@")(tsquery))
        .order_by(*order)
        .limit(RANKING_DEPTH)
        .cte("text_ranking")
    )


def _fused(vector_ranking: Any, text_ranking: Any, top_k: int) -> Any:
    """R-4.c: score = sum over the rankings of 1 / (60 + rank). A single ranking (modes
    `vector` and `fulltext`) is scored the same way, with the other rank null."""
    no_rank = cast(null(), Integer)
    if text_ranking is None:
        ranks = select(
            vector_ranking.c.chunk_id,
            vector_ranking.c.rank.label("vector_rank"),
            no_rank.label("text_rank"),
        )
    elif vector_ranking is None:
        ranks = select(
            text_ranking.c.chunk_id,
            no_rank.label("vector_rank"),
            text_ranking.c.rank.label("text_rank"),
        )
    else:
        ranks = select(
            func.coalesce(vector_ranking.c.chunk_id, text_ranking.c.chunk_id).label("chunk_id"),
            vector_ranking.c.rank.label("vector_rank"),
            text_ranking.c.rank.label("text_rank"),
        ).select_from(
            vector_ranking.join(
                text_ranking, vector_ranking.c.chunk_id == text_ranking.c.chunk_id, full=True
            )
        )
    ranks = ranks.cte("ranks")
    score = _reciprocal_rank(ranks.c.vector_rank) + _reciprocal_rank(ranks.c.text_rank)
    return (
        select(
            Chunk.id,
            Chunk.kind,
            Chunk.listing_id,
            Chunk.document_id,
            Chunk.page,
            Chunk.text,
            Chunk.embedded_text,
            ranks.c.vector_rank,
            ranks.c.text_rank,
            score.label("score"),
        )
        .join(ranks, ranks.c.chunk_id == Chunk.id)
        .order_by(score.desc(), Chunk.id)
        .limit(top_k)
    )


def _reciprocal_rank(rank: Any) -> Any:
    return func.coalesce(1.0 / (RRF_CONSTANT + rank), 0.0)


def fuse_rankings(rankings: Sequence[Sequence[Any]], top_k: int) -> list[Any]:
    """Spec 008 QB-3a: merge the results of several searches, each a list of chunk rows best
    first, by the same reciprocal rank fusion as R-4.c. A chunk in several lists is kept once
    and its scores add up; ties keep the chunk id order, as in the SQL."""
    scores: dict[uuid.UUID, float] = {}
    rows: dict[uuid.UUID, Any] = {}
    for ranking in rankings:
        for rank, row in enumerate(ranking, start=1):
            scores[row.id] = scores.get(row.id, 0.0) + 1.0 / (RRF_CONSTANT + rank)
            rows.setdefault(row.id, row)
    best_first = sorted(rows, key=lambda chunk_id: (-scores[chunk_id], chunk_id))
    return [rows[chunk_id] for chunk_id in best_first[:top_k]]
