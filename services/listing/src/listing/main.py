"""ASGI entry point: `uvicorn listing.main:app`."""

from listing.app import create_app

app = create_app()
