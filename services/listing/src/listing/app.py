"""listing-service FastAPI app."""

from __future__ import annotations

import logging

from fastapi import FastAPI
from tb_common.errors import install_error_handlers
from tb_common.logs import configure_logging
from tb_common.middleware import BodySizeLimitMiddleware, RequestIdMiddleware
from tb_common.openapi import install_problem_openapi
from tb_common.session import SessionCodec

from listing import SERVICE_NAME, auction, health, listings, registry_routes, users
from listing.clock import system_clock
from listing.db import make_engine, make_sessionmaker
from listing.registry_load import config_from_settings
from listing.settings import Settings

API_PREFIX = "/api/v1"
INTERNAL_PREFIX = "/internal/v1"
MAX_BODY_BYTES = 64 * 1024


def create_app(settings: Settings | None = None, *, configure_logs: bool = True) -> FastAPI:
    """Build the app. Without SESSION_SECRET this raises and the service does not start."""
    settings = settings or Settings.from_env()
    if configure_logs:
        configure_logging(SERVICE_NAME, settings.log_level)

    app = FastAPI(
        title="TurboBid listing-service",
        version="0.1.0",
        description=(
            "Users, sessions, listings (spec 001), the registry copy (spec 014), "
            "bids and auction close (spec 002)."
        ),
    )
    app.state.settings = settings
    app.state.clock = system_clock  # NF-11: the one clock for the auction rules
    app.state.session_codec = SessionCodec(settings.session_secret)
    engine = make_engine(settings.database_url)
    app.state.engine = engine
    app.state.sessionmaker = make_sessionmaker(engine)
    app.state.registry_loader = config_from_settings(settings)

    install_error_handlers(app)
    install_problem_openapi(app)
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=MAX_BODY_BYTES)
    app.add_middleware(RequestIdMiddleware)  # added last, so it runs first

    app.include_router(health.router)
    app.include_router(users.router, prefix=API_PREFIX)
    app.include_router(registry_routes.router, prefix=API_PREFIX)
    app.include_router(listings.router, prefix=API_PREFIX)
    app.include_router(auction.router, prefix=API_PREFIX)
    app.include_router(auction.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(listings.internal_router, prefix=INTERNAL_PREFIX)
    app.include_router(registry_routes.internal_router, prefix=INTERNAL_PREFIX)

    logging.getLogger("listing").info("app created")
    return app
