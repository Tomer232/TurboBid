"""agent-service FastAPI app."""

from __future__ import annotations

import logging
import re
from importlib.metadata import version

from fastapi import FastAPI
from tb_common.errors import install_error_handlers
from tb_common.logs import configure_logging
from tb_common.middleware import BodySizeLimitMiddleware, PathBodyLimit, RequestIdMiddleware
from tb_common.openapi import install_problem_openapi

from agent import (
    INTERNAL_PREFIX,
    SERVICE_NAME,
    answers,
    document_reading,
    document_text,
    documents,
    file_inspection,
    find_filters,
    health,
    listing_cards,
    listing_removal,
    listing_text,
    model_stats,
    photo_review,
    retrieval,
    sell,
    transcription,
    translation,
)
from agent.assistant import AnswerModel
from agent.bedrock import BedrockClient, EmbeddingModel, bedrock_runtime_client
from agent.db import make_engine, make_sessionmaker
from agent.file_store import FileStore, s3_client
from agent.problems import install_agent_error_handlers
from agent.query_cache import ExpiringCache
from agent.registry_client import RegistryClient
from agent.schemas import MAX_LISTING_FACTS
from agent.settings import Settings, required
from agent.tracing import tracer_from_settings

MAX_BODY_BYTES = 64 * 1024

# A question carries every verified fact of the listing and every published seller reply
# (spec 008b, 037 QA-6). A verified fact quotes at most 300 characters (037a VA-2) and holds a
# value of at most 200 (a note or work line); in Hebrew each takes two UTF-8 bytes, so with its
# ids, name and JSON keys one fact stays within 2 KiB.
MAX_FACT_JSON_BYTES = 2 * 1024
# The question, the listing, two badges and up to 200 seller replies of 1,500 characters.
MAX_ANSWER_CONTEXT_BYTES = 1024 * 1024
MAX_ANSWER_BODY_BYTES = MAX_LISTING_FACTS * MAX_FACT_JSON_BYTES + MAX_ANSWER_CONTEXT_BYTES

ANSWER_BODY_LIMIT = PathBodyLimit(
    re.compile(re.escape(INTERNAL_PREFIX) + r"/answers"),
    MAX_ANSWER_BODY_BYTES,
    "payload_too_large",
)

# Spec 024 SA-5 and 065C: a plate photo or a file to inspect arrives as the image itself.
MAX_SELL_IMAGE_BYTES = 10 * 1024 * 1024
SELL_IMAGE_BODY_LIMIT = PathBodyLimit(
    re.compile(re.escape(INTERNAL_PREFIX) + r"/sell/(plate-photo|inspect-file)"),
    MAX_SELL_IMAGE_BYTES,
    "payload_too_large",
)


def create_app(settings: Settings | None = None, *, configure_logs: bool = True) -> FastAPI:
    """Build the app. Without AWS_REGION or DOCUMENT_MODEL_ID this raises and the service
    does not start."""
    settings = settings or Settings.from_env()
    if configure_logs:
        configure_logging(SERVICE_NAME, settings.log_level)
    # Botocore's debug logs can include request and response bodies.
    logging.getLogger("botocore").setLevel(logging.INFO)

    app = FastAPI(
        title="TurboBid agent-service",
        version=version("turbobid-agent"),
        description=(
            "Document chunks, listing cards, model statistics and retrieval (spec 004); "
            "reading uploaded documents (spec 037a); answering questions on a listing "
            "(spec 008b); turning a visitor's words into search filters (spec 015a); "
            "writing a listing's title and description (spec 021a); reading a seller's chat "
            "message and plate photo (spec 024a); saying what a seller's image is (065C); "
            "transcribing read documents behind the buyer guard (spec 043)."
        ),
    )
    app.state.settings = settings
    region = required(settings.aws_region, "AWS_REGION")
    app.state.document_model_id = required(settings.document_model_id, "DOCUMENT_MODEL_ID")
    app.state.answer_model = AnswerModel(
        model_id=settings.answer_model_id or app.state.document_model_id,
        step_max_tokens=settings.answer_step_max_tokens,
        final_max_tokens=settings.answer_final_max_tokens,
        effort=settings.answer_effort,
        query_translation_model_id=settings.query_translation_model_id,
    )
    app.state.find_model_id = settings.find_model_id or app.state.answer_model.model_id
    # Spec 015: a repeat find search reuses its filter parse and its card query vector.
    app.state.find_filters_cache = ExpiringCache()
    app.state.card_query_vectors = ExpiringCache()
    app.state.listing_text_model_id = settings.listing_text_model_id or app.state.document_model_id
    app.state.translation_model_id = settings.translation_model_id or app.state.document_model_id
    app.state.bedrock = BedrockClient(
        bedrock_runtime_client(region),
        tracer_from_settings(settings),
        EmbeddingModel(settings.embedding_model_id, settings.embedding_dimension),
    )
    app.state.registry = RegistryClient(settings.listing_service_url)
    app.state.file_store = FileStore(s3_client(region))
    engine = make_engine(settings.database_url)
    app.state.engine = engine
    app.state.sessionmaker = make_sessionmaker(engine)

    install_error_handlers(app)
    install_agent_error_handlers(app)
    install_problem_openapi(app)
    app.add_middleware(
        BodySizeLimitMiddleware,
        max_bytes=MAX_BODY_BYTES,
        path_limits=[ANSWER_BODY_LIMIT, SELL_IMAGE_BODY_LIMIT],
    )
    app.add_middleware(RequestIdMiddleware)  # added last, so it runs first

    app.include_router(health.router)
    app.include_router(documents.router, prefix=INTERNAL_PREFIX)
    app.include_router(document_reading.router, prefix=INTERNAL_PREFIX)
    app.include_router(transcription.router, prefix=INTERNAL_PREFIX)
    app.include_router(document_text.router, prefix=INTERNAL_PREFIX)
    app.include_router(listing_removal.router, prefix=INTERNAL_PREFIX)
    app.include_router(listing_cards.router, prefix=INTERNAL_PREFIX)
    app.include_router(model_stats.router, prefix=INTERNAL_PREFIX)
    app.include_router(retrieval.router, prefix=INTERNAL_PREFIX)
    app.include_router(answers.router, prefix=INTERNAL_PREFIX)
    app.include_router(find_filters.router, prefix=INTERNAL_PREFIX)
    app.include_router(listing_text.router, prefix=INTERNAL_PREFIX)
    app.include_router(sell.router, prefix=INTERNAL_PREFIX)
    app.include_router(file_inspection.router, prefix=INTERNAL_PREFIX)
    app.include_router(photo_review.router, prefix=INTERNAL_PREFIX)
    app.include_router(translation.router, prefix=INTERNAL_PREFIX)

    logging.getLogger("agent").info("app created")
    return app
