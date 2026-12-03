"""Errors this service adds to the shared problem+json handling."""

from __future__ import annotations

from fastapi import FastAPI, Request
from tb_common.errors import ProblemResponse, problem_response

from agent.bedrock import EmbeddingUnavailable, ModelUnavailable
from agent.file_store import ObjectNotFound, StorageUnavailable
from agent.registry_client import RegistryUnavailable

RETRY_AFTER_SECONDS = 10

# Every route that embeds can answer these; pass them to tb_common.openapi.errors.
EMBEDDING_ERROR_CODES = (
    (409, "embedding_model_mismatch"),
    (422, "validation_error"),
    (503, "embedding_unavailable"),
)


def install_agent_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(EmbeddingUnavailable)
    async def _embedding_unavailable(_: Request, exc: EmbeddingUnavailable) -> ProblemResponse:
        return problem_response(
            503,
            "embedding_unavailable",
            "Bedrock is throttling or unavailable; nothing was changed. Try again later.",
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        )

    @app.exception_handler(ModelUnavailable)
    async def _model_unavailable(_: Request, exc: ModelUnavailable) -> ProblemResponse:
        return problem_response(
            503,
            "ai_unavailable",
            "Bedrock is throttling or unavailable; the document was not read. Try again later.",
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        )

    @app.exception_handler(StorageUnavailable)
    async def _storage_unavailable(_: Request, exc: StorageUnavailable) -> ProblemResponse:
        return problem_response(
            503,
            "storage_unavailable",
            "The file could not be read from storage. Try again later.",
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        )

    @app.exception_handler(ObjectNotFound)
    async def _object_not_found(_: Request, exc: ObjectNotFound) -> ProblemResponse:
        return problem_response(404, "object_not_found", "No file is stored at this location.")

    @app.exception_handler(RegistryUnavailable)
    async def _registry_unavailable(_: Request, exc: RegistryUnavailable) -> ProblemResponse:
        return problem_response(
            503,
            "registry_unavailable",
            "listing-service did not answer the model statistics request.",
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        )
