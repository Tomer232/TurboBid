"""listing-service FastAPI app."""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from importlib.metadata import version

from fastapi import FastAPI
from tb_common.errors import install_error_handlers
from tb_common.logs import configure_logging
from tb_common.middleware import BodySizeLimitMiddleware, PathBodyLimit, RequestIdMiddleware
from tb_common.openapi import install_problem_openapi
from tb_common.session import SessionCodec

from listing import (
    API_PREFIX,
    INTERNAL_PREFIX,
    SERVICE_NAME,
    auction,
    badge_action_routes,
    documents,
    draft_completion,
    draft_file_inspection,
    draft_files,
    evaluation,
    facts,
    find,
    gallery_routes,
    google_sign_in,
    health,
    listing_text,
    listings,
    live_documents,
    live_routes,
    notifications,
    photos,
    question_translation,
    questions,
    registry_routes,
    return_intents,
    sell_chat,
    seller_drafts,
    users,
    visible_facts,
)
from listing.agent_client import AgentClient
from listing.badge_catalogue_upgrade import refresh_badge_catalogue
from listing.clock import system_clock
from listing.db import make_engine, make_sessionmaker
from listing.expired_rows import ExpiredRowCleaner
from listing.file_store import FileStore, aws_client
from listing.google_identity import GoogleKeys
from listing.guest_quota import GuestTokens
from listing.live_feed import LiveHub
from listing.mcp_endpoint import mount_mcp
from listing.model_gate import ModelGate
from listing.registry_load import config_from_settings
from listing.settings import Settings, required
from listing.uploads import MULTIPART_OVERHEAD_BYTES

MAX_BODY_BYTES = 64 * 1024
MAX_READING_BODY_BYTES = 512 * 1024

# NF-28: uploads get one file plus framing. The internal reader can send the full catalogue.
PATH_BODY_LIMITS = [
    PathBodyLimit(
        re.compile(re.escape(API_PREFIX) + r"/listings/[^/]+/documents"),
        documents.MAX_DOCUMENT_BYTES + MULTIPART_OVERHEAD_BYTES,
        "file_too_large",
    ),
    PathBodyLimit(
        re.compile(re.escape(API_PREFIX) + r"/listings/[^/]+/photos"),
        photos.MAX_PHOTO_BYTES + MULTIPART_OVERHEAD_BYTES,
        "file_too_large",
    ),
    # 059G: the larger evidence limit; the route holds a gallery file to the photo limit.
    PathBodyLimit(
        re.compile(re.escape(API_PREFIX) + r"/sell/drafts/[^/]+/(files|inspect-file)"),
        documents.MAX_DOCUMENT_BYTES + MULTIPART_OVERHEAD_BYTES,
        "file_too_large",
    ),
    PathBodyLimit(
        re.compile(re.escape(API_PREFIX + sell_chat.PLATE_PHOTOS_PATH)),
        sell_chat.MAX_PLATE_PHOTO_BYTES + MULTIPART_OVERHEAD_BYTES,
        "payload_too_large",
    ),
    PathBodyLimit(
        re.compile(re.escape(INTERNAL_PREFIX) + r"/documents/[^/]+/reading"),
        MAX_READING_BODY_BYTES,
        "payload_too_large",
    ),
    PathBodyLimit(
        re.compile(
            re.escape(INTERNAL_PREFIX) + r"/listings/[^/]+/documents/[^/]+/checks/[0-9]+/result"
        ),
        MAX_READING_BODY_BYTES,
        "payload_too_large",
    ),
]


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    def upgrade_badges() -> None:
        with app.state.sessionmaker.begin() as db:
            refresh_badge_catalogue(db, app.state.clock())

    await asyncio.to_thread(upgrade_badges)
    # 056 Demo A and B: expired guest quota rows, sign-in challenges and return intents go
    # whether or not visitors arrive.
    cleaner = ExpiredRowCleaner(
        app.state.sessionmaker, lambda: app.state.clock(), file_store=app.state.file_store
    )
    cleaner.start()
    # 056 Demo F: the process's one reader of new public events, shared by every stream.
    # Retention counts wall-clock time, whatever the auction clock says.
    hub = LiveHub(app.state.sessionmaker, system_clock)
    hub.start()
    app.state.live_hub = hub
    try:
        yield
    finally:
        await hub.stop()
        await cleaner.stop()


def create_app(settings: Settings | None = None, *, configure_logs: bool = True) -> FastAPI:
    """Build the app. Without SESSION_SECRET, FILES_BUCKET, AWS_REGION or ADDRESS_HASH_SALT
    this raises and the service does not start."""
    settings = settings or Settings.from_env()
    if configure_logs:
        configure_logging(SERVICE_NAME, settings.log_level)

    app = FastAPI(
        title="TurboBid listing-service",
        version=version("turbobid-listing"),
        lifespan=lifespan,
        description=(
            "Users, sessions, Google sign-in and the return to a protected action (056 Demo B), "
            "listings (spec 001), the registry copy (spec 014), "
            "bids and auction close (spec 002), photos and documents (spec 003), "
            "facts, badges and the trust rank (spec 006a), questions answered with quotes "
            "(spec 008a), email notification records (spec 009a), find me a car (spec 015b), "
            "the generated listing text (spec 021b), sell in chat (spec 024b), "
            "the committed public change feed (056 Demo F)."
        ),
    )
    app.state.settings = settings
    app.state.clock = system_clock  # NF-11: the one clock for the auction rules
    app.state.live_heartbeat_seconds = live_routes.HEARTBEAT_SECONDS
    app.state.session_codec = SessionCodec(settings.session_secret)
    app.state.guest_tokens = GuestTokens(settings.session_secret)
    app.state.google_keys = GoogleKeys(settings.google_jwks_url)
    app.state.model_gate = ModelGate(
        settings.model_concurrency, settings.model_queue_limit, settings.model_queue_wait_seconds
    )
    app.state.file_store = FileStore(
        aws_client("s3", settings), required(settings.files_bucket, "FILES_BUCKET")
    )
    engine = make_engine(settings.database_url)
    app.state.engine = engine
    app.state.sessionmaker = make_sessionmaker(engine)
    app.state.registry_loader = config_from_settings(settings)
    app.state.agent_client = AgentClient(
        settings.agent_service_url, settings.answer_timeout_seconds
    )
    # Spec 015 FB-1: without it a visitor's address could not be stored safely.
    required(settings.address_hash_salt, "ADDRESS_HASH_SALT")

    install_error_handlers(app)
    install_problem_openapi(app)
    app.add_middleware(
        BodySizeLimitMiddleware, max_bytes=MAX_BODY_BYTES, path_limits=PATH_BODY_LIMITS
    )
    app.add_middleware(RequestIdMiddleware)  # added last, so it runs first

    app.include_router(health.router)
    app.include_router(users.router, prefix=API_PREFIX)
    app.include_router(google_sign_in.router, prefix=API_PREFIX)
    app.include_router(return_intents.router, prefix=API_PREFIX)
    app.include_router(registry_routes.router, prefix=API_PREFIX)
    app.include_router(find.router, prefix=API_PREFIX)
    app.include_router(listing_text.router, prefix=API_PREFIX)
    app.include_router(sell_chat.router, prefix=API_PREFIX)
    app.include_router(seller_drafts.router, prefix=API_PREFIX)
    app.include_router(draft_files.router, prefix=API_PREFIX)
    app.include_router(draft_file_inspection.router, prefix=API_PREFIX)
    app.include_router(draft_completion.router, prefix=API_PREFIX)
    app.include_router(listings.router, prefix=API_PREFIX)
    app.include_router(visible_facts.router, prefix=API_PREFIX)
    app.include_router(badge_action_routes.router, prefix=API_PREFIX)
    app.include_router(auction.router, prefix=API_PREFIX)
    app.include_router(documents.router, prefix=API_PREFIX)
    app.include_router(photos.router, prefix=API_PREFIX)
    app.include_router(gallery_routes.router, prefix=API_PREFIX)
    app.include_router(questions.router, prefix=API_PREFIX)
    app.include_router(question_translation.router, prefix=API_PREFIX)
    app.include_router(notifications.router, prefix=API_PREFIX)
    app.include_router(live_routes.router, prefix=API_PREFIX)
    app.include_router(auction.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(listings.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(documents.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(live_documents.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(registry_routes.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(facts.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(evaluation.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(gallery_routes.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(users.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(notifications.internal_router, prefix=INTERNAL_PREFIX)

    mount_mcp(app)
    logging.getLogger("listing").info("app created")
    return app
