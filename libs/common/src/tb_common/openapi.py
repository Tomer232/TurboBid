"""Make the generated OpenAPI describe errors as problem+json (RFC 9457)."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi
from pydantic import BaseModel, Field

from tb_common.errors import PROBLEM_CONTENT_TYPE


class FieldError(BaseModel):
    field: str
    message: str


class Problem(BaseModel):
    type: str
    title: str
    status: int
    detail: str
    code: str = Field(description="Stable error code; part of the contract")
    request_id: str | None
    errors: list[FieldError] | None = Field(default=None, description="Present on validation_error")


def errors(*pairs: tuple[int, str]) -> dict[int | str, dict[str, Any]]:
    """`responses=` helper: status -> description listing the codes it can carry."""
    out: dict[int | str, dict[str, Any]] = {}
    for status, code in pairs:
        if status in out:
            out[status]["description"] += f", {code}"
        else:
            out[status] = {"description": code}
    return out


def install_problem_openapi(app: FastAPI) -> None:
    def custom_openapi() -> dict[str, Any]:
        if app.openapi_schema:
            return app.openapi_schema
        schema = get_openapi(
            title=app.title,
            version=app.version,
            description=app.description,
            routes=app.routes,
        )
        components = schema.setdefault("components", {}).setdefault("schemas", {})
        components["Problem"] = Problem.model_json_schema(
            ref_template="#/components/schemas/{model}"
        )
        defs = components["Problem"].pop("$defs", {})
        components.update(defs)
        components.pop("HTTPValidationError", None)
        components.pop("ValidationError", None)
        ref = {"$ref": "#/components/schemas/Problem"}
        for path_item in schema.get("paths", {}).values():
            for operation in path_item.values():
                responses = operation.get("responses", {})
                if "422" in responses and responses["422"].get("description") == (
                    "Validation Error"
                ):
                    responses["422"]["description"] = "validation_error"
                for status, response in responses.items():
                    if status[0] in {"4", "5"}:
                        response["content"] = {PROBLEM_CONTENT_TYPE: {"schema": ref}}
        app.openapi_schema = schema
        return schema

    app.openapi = custom_openapi  # type: ignore[method-assign]
