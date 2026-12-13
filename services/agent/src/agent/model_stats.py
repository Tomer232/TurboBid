"""Per-model statistics chunks (G-13, spec 060): one chunk per model key, rendered by a fixed
template from listing-service's published comparison, with no model call.

The text names its scope (the model's Israeli registration cohort, not this car), the registry
load date, and every figure with its denominator. A withheld figure is said to be withheld,
never estimated. The chunk carries the publication revision, so a question uses it only while
listing-service still serves that same publication (retrieval.listing_candidates).
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.openapi import errors

from agent.answer_sources import MODEL_STATS_TEXT_LIMIT
from agent.bedrock import BedrockClient
from agent.corpus import check_corpus_model, record_corpus_model
from agent.db import DB, lock_for_transaction
from agent.models import Chunk, ChunkKind
from agent.problems import EMBEDDING_ERROR_CODES
from agent.registry_client import ModelStatsRow, RegistryClient
from agent.schemas import ModelKey, ModelStatsRefreshed, ModelStatsRefreshIn, ModelStatsStored

log = logging.getLogger("agent.model_stats")

router = APIRouter(tags=["chunks"])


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
def refresh_all_model_stats(
    request: Request, db: DB, body: ModelStatsRefreshIn | None = None
) -> ModelStatsRefreshed:
    """G-13.d: do the same for every model key that has a chunk, and (spec 060) for every
    live listing's model key, so a model that lost its figures and qualifies again gets its
    chunk back without another listing going live."""
    with db.begin():
        stored = set(
            db.execute(
                select(Chunk.make_code, Chunk.model_code, Chunk.year).where(
                    Chunk.kind == ChunkKind.model_stats
                )
            ).tuples()
        )
    live = {(key.make_code, key.model_code, key.year) for key in body.live_keys} if body else set()
    refreshed = removed = 0
    for make_code, model_code, year in sorted(stored | live):
        result = store_model_stats(
            db,
            request.app.state.bedrock,
            request.app.state.registry,
            ModelKey(make_code=make_code, model_code=model_code, year=year),
        )
        if result.stored:
            refreshed += 1
        elif (make_code, model_code, year) in stored:
            removed += 1
    return ModelStatsRefreshed(refreshed=refreshed, removed=removed)


def store_model_stats(
    db: Session, bedrock: BedrockClient, registry: RegistryClient, key: ModelKey
) -> ModelStatsStored:
    # Read before the transaction: when listing-service is down, nothing changes.
    row = registry.model_stats(key)
    text = render_model_stats(row) if row is not None else None
    if text is not None and len(text) > MODEL_STATS_TEXT_LIMIT:
        log.warning("model statistics text over the source limit; withheld", extra=key.model_dump())
        text = None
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
        if row is None or text is None:
            if chunk is not None:
                db.delete(chunk)
            return ModelStatsStored(stored=False, embedded=False)
        if chunk is not None and chunk.embedded_text == text:
            # A same-day retry with the same figures: a new revision, no new embedding.
            chunk.stats_revision = row.revision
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
        chunk.stats_revision = row.revision
        chunk.embedding = vector
        chunk.embedding_model_id = bedrock.model.model_id
        record_corpus_model(db, bedrock.model)
    return ModelStatsStored(stored=True, embedded=True)


COLOUR_NAMES = {
    "white": ("white", "לבן"),
    "black": ("black", "שחור"),
    "grey": ("grey", "אפור"),
    "silver": ("silver", "כסוף"),
    "blue": ("blue", "כחול"),
    "red": ("red", "אדום"),
    "green": ("green", "ירוק"),
    "brown": ("brown", "חום"),
    "beige": ("beige", "בז'"),
    "yellow": ("yellow", "צהוב"),
    "orange": ("orange", "כתום"),
    "gold": ("gold", "זהב"),
    "purple": ("purple", "סגול"),
}


def render_model_stats(row: ModelStatsRow) -> str:
    """G-13.b, spec 060 RI-5: every figure with its denominator, in English then Hebrew."""
    return f"{_english(row)}\n{_hebrew(row)}"


def _english(row: ModelStatsRow) -> str:
    variant = (
        f" ({row.variant_car_count} of model code {row.model_code})"
        if row.variant_car_count is not None
        else ""
    )
    parts = [
        f"Israeli registry comparison for the model {row.commercial_name} (make {row.make_code}, "
        f"type {row.model_type}), manufactured and first registered in {row.year}; registry "
        f"load date {row.data_date.isoformat()}. About the model, not this car",
        f"{row.car_count} active cars in Israel{variant}",
        _english_mileage(row),
        _english_periods(row),
        _english_leasing(row),
        f"open recall records on the load date: {row.open_recall_vehicles} of {row.car_count} "
        f"cars, {row.recall_campaigns} distinct open campaigns including service campaigns",
        _english_colour(row),
    ]
    if row.car_count_change is not None and row.previous_data_date is not None:
        parts.append(
            f"change since {row.previous_data_date.isoformat()}: {row.car_count_change:+d} cars"
        )
    return "; ".join(parts) + "."


def _english_mileage(row: ModelStatsRow) -> str:
    counts = (
        f"last annual test mileage: {row.km_reading_count} of {row.car_count} cars have a valid "
        f"reading, {row.no_test_count} not yet tested"
    )
    if row.mileage_withheld_reason == "insufficient_comparable_readings":
        return f"{counts}; median withheld: too few comparable readings"
    if row.median_last_test_km is None or row.median_test_age_months is None:
        return f"{counts}; median withheld: too few valid readings"
    return (
        f"{counts}; median {row.median_last_test_km} km at a median "
        f"{row.median_test_age_months:g} months after first registration"
    )


def _english_periods(row: ModelStatsRow) -> str:
    base = f"{row.timeline_count} cars have an ownership timeline"
    if row.median_owner_count is None:
        return f"{base}; median recorded ownership periods withheld"
    return (
        f"{base}; median recorded ownership periods {row.median_owner_count:g} "
        "(start months, dealers included; not the number of owners)"
    )


def _english_leasing(row: ModelStatsRow) -> str:
    if row.leasing_or_rental_count is None or row.leasing_or_rental_share is None:
        return (
            f"originally leasing or rental: withheld ({row.mileage_row_count} cars "
            "with a mileage row)"
        )
    return (
        f"originally leasing or rental: {row.leasing_or_rental_count} of "
        f"{row.mileage_row_count} cars with a mileage row "
        f"({_percent(row.leasing_or_rental_share)})"
    )


def _english_colour(row: ModelStatsRow) -> str:
    if row.colour_code is None:
        return f"most common colour not stated ({row.colour_recognized} recognised colours)"
    return (
        f"most common colour {COLOUR_NAMES[row.colour_code][0]}: {row.colour_count} of "
        f"{row.colour_recognized} cars with a recognised colour"
    )


def _hebrew(row: ModelStatsRow) -> str:
    variant = (
        f" (מתוכם {row.variant_car_count} בקוד דגם {row.model_code})"
        if row.variant_car_count is not None
        else ""
    )
    parts = [
        f"השוואה ממאגר הרכב הישראלי לדגם {row.commercial_name} (יצרן {row.make_code}, "
        f"סוג {row.model_type}), שנת ייצור ועלייה לכביש {row.year}; תאריך טעינת המאגר "
        f"{row.data_date.isoformat()}. על הדגם, לא על הרכב הזה",
        f"{row.car_count} רכבים פעילים בישראל{variant}",
        _hebrew_mileage(row),
        _hebrew_periods(row),
        _hebrew_leasing(row),
        f"רשומות ריקול פתוחות בתאריך הטעינה: {row.open_recall_vehicles} מתוך {row.car_count} "
        f"רכבים, {row.recall_campaigns} קמפיינים פתוחים שונים כולל קמפייני שירות",
        _hebrew_colour(row),
    ]
    if row.car_count_change is not None and row.previous_data_date is not None:
        parts.append(
            f"שינוי מאז {row.previous_data_date.isoformat()}: {row.car_count_change:+d} רכבים"
        )
    return "; ".join(parts) + "."


def _hebrew_mileage(row: ModelStatsRow) -> str:
    counts = (
        f"קילומטראז' בטסט השנתי האחרון: ל-{row.km_reading_count} מתוך {row.car_count} רכבים "
        f"יש קריאה תקפה, {row.no_test_count} טרם עברו טסט"
    )
    if row.mileage_withheld_reason == "insufficient_comparable_readings":
        return f"{counts}; החציון לא מוצג: אין מספיק קריאות ברות השוואה"
    if row.median_last_test_km is None or row.median_test_age_months is None:
        return f"{counts}; החציון לא מוצג: מעט מדי קריאות תקפות"
    return (
        f'{counts}; חציון {row.median_last_test_km} ק"מ, בגיל חציוני של '
        f"{row.median_test_age_months:g} חודשים מהעלייה לכביש"
    )


def _hebrew_periods(row: ModelStatsRow) -> str:
    base = f"ל-{row.timeline_count} רכבים יש היסטוריית בעלות"
    if row.median_owner_count is None:
        return f"{base}; חציון תקופות הבעלות הרשומות לא מוצג"
    return (
        f"{base}; חציון תקופות בעלות רשומות {row.median_owner_count:g} "
        "(חודשי התחלה, כולל סוחרים; לא מספר הבעלים)"
    )


def _hebrew_leasing(row: ModelStatsRow) -> str:
    if row.leasing_or_rental_count is None or row.leasing_or_rental_share is None:
        return f"מקור ליסינג או השכרה: לא מוצג ({row.mileage_row_count} רכבים עם רשומת קילומטראז')"
    return (
        f"מקור ליסינג או השכרה: {row.leasing_or_rental_count} מתוך {row.mileage_row_count} "
        f"רכבים עם רשומת קילומטראז' ({_percent(row.leasing_or_rental_share)})"
    )


def _hebrew_colour(row: ModelStatsRow) -> str:
    if row.colour_code is None:
        return f"הצבע הנפוץ לא מוצג ({row.colour_recognized} צבעים מזוהים)"
    return (
        f"הצבע הנפוץ {COLOUR_NAMES[row.colour_code][1]}: {row.colour_count} מתוך "
        f"{row.colour_recognized} רכבים עם צבע מזוהה"
    )


def _percent(share: float) -> str:
    return f"{round(share * 100, 1):g}%"
