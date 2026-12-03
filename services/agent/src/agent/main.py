"""ASGI entry point: `uvicorn agent.main:app`."""

from agent.app import create_app

app = create_app()
