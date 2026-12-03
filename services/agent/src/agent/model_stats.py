"""Per-model statistics chunks (G-13): one chunk per model key, rendered by a fixed template
from listing-service's row, with no model call."""

from __future__ import annotations

from fastapi import APIRouter, Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.openapi import errors

from agent.bedrock import BedrockClient
from agent.corpus import check_corpus_model, record_corpus_model
from agent.db import DB, lock_for_transaction
from agent.models import Chunk, ChunkKind
from agent.problems import EMBEDDING_ERROR_CODES
from agent.registry_client import ModelStatsRow, RegistryClient
from agent.schemas import ModelKey, ModelStatsRefreshed, ModelStatsStored

router = APIRouter(tags=["chunks"])

UNKNOWN = {"en": "unknown", "he": "לא ידוע"}


@router.put(
    "/chunks/model-stats",
    response_model=ModelStatsStored,
    responses=errors(*EMBEDDING_ERROR_CODES, (503, "registry_unavailable")),
)
def put_model_stats(body: ModelKey, request: Request, db: DB) -> ModelStatsStored:
    """G-13.b, G-13.c: store this model's statistics chunk, or remove it when listing-service
    has no statistics for the model. Safe to repeat (NF-6)."""
    return store_model_stats(db, request.app.state.bedrock, request.app.state.registry, body)


@router.post(
    "/chunks/model-stats/refresh",
    response_model=ModelStatsRefreshed,
    responses=errors(
        (409, "embedding_model_mismatch"),
        (503, "embedding_unavailable"),
        (503, "registry_unavailable"),
    ),
)
def refresh_all_model_stats(request: Request, db: DB) -> ModelStatsRefreshed:
    """G-13.d: do the same for every model key that has a chunk."""
    with db.begin():
        keys = db.execute(
            select(Chunk.make_code, Chunk.model_code, Chunk.year)
            .where(Chunk.kind == ChunkKind.model_stats)
            .order_by(Chunk.make_code, Chunk.model_code, Chunk.year)
        ).all()
    refreshed = removed = 0
    for make_code, model_code, year in keys:
        result = store_model_stats(
            db,
            request.app.state.bedrock,
            request.app.state.registry,
            ModelKey(make_code=make_code, model_code=model_code, year=year),
        )
        if result.stored:
            refreshed += 1
        else:
            removed += 1
    return ModelStatsRefreshed(refreshed=refreshed, removed=removed)


def store_model_stats(
    db: Session, bedrock: BedrockClient, registry: RegistryClient, key: ModelKey
) -> ModelStatsStored:
    # Read before the transaction: when listing-service is down, nothing changes.
    row = registry.model_stats(key)
    with db.begin():
        lock_for_transaction(db, f"model_stats:{key.make_code}:{key.model_code}:{key.year}")
        check_corpus_model(db, bedrock.model)
        chunk = db.scalar(
            select(Chunk).where(
                Chunk.kind == ChunkKind.model_stats,
                Chunk.make_code == key.make_code,
                Chunk.model_code == key.model_code,
                Chunk.year == key.year,
            )
        )
        if row is None:
            if chunk is not None:
                db.delete(chunk)
            return ModelStatsStored(stored=False, embedded=False)
        text = render_model_stats(row)
        if chunk is not None and chunk.embedded_text == text:
            return ModelStatsStored(stored=True, embedded=False)
        vector = bedrock.embed(text, key.model_dump()).vector
        if chunk is None:
            chunk = Chunk(
                kind=ChunkKind.model_stats,
                make_code=key.make_code,
                model_code=key.model_code,
                year=key.year,
            )
            db.add(chunk)
        chunk.text = chunk.embedded_text = text
        chunk.embedding = vector
        chunk.embedding_model_id = bedrock.model.model_id
        record_corpus_model(db, bedrock.model)
    return ModelStatsStored(stored=True, embedded=True)


def render_model_stats(row: ModelStatsRow) -> str:
    """G-13.b: every number of the row, once in English and once in Hebrew."""
    english = (
        f"Model statistics for make {row.make_code}, model {row.model_code}, year {row.year}: "
        f"{row.car_count} cars registered; {row.recall_campaigns} recall campaigns; "
        f"median mileage at the last annual test: {_km(row.median_last_test_km, 'en')}; "
        f"share that started as leasing or rental: "
        f"{_percent(row.leasing_or_rental_share, 'en')}; "
        f"median number of owners: {_number(row.median_owner_count, 'en')}."
    )
    hebrew = (
        f"נתונים סטטיסטיים לדגם: יצרן {row.make_code}, דגם {row.model_code}, "
        f"שנת ייצור {row.year}: {row.car_count} רכבים רשומים; "
        f"{row.recall_campaigns} קריאות ריקול; "
        f"קילומטראז' חציוני בטסט השנתי האחרון: {_km(row.median_last_test_km, 'he')}; "
        f"שיעור הרכבים שהתחילו כליסינג או השכרה: "
        f"{_percent(row.leasing_or_rental_share, 'he')}; "
        f"מספר בעלים חציוני: {_number(row.median_owner_count, 'he')}."
    )
    return f"{english}\n{hebrew}"


def _km(value: int | None, language: str) -> str:
    if value is None:
        return UNKNOWN[language]
    return f"{value} km" if language == "en" else f'{value} ק"מ'


def _percent(share: float | None, language: str) -> str:
    if share is None:
        return UNKNOWN[language]
    return f"{round(share * 100, 1):g}%"


def _number(value: float | None, language: str) -> str:
    if value is None:
        return UNKNOWN[language]
    return f"{value:g}"
