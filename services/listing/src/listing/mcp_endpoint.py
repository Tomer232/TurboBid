"""The two read-only listing operations over Streamable HTTP (spec 012, ADR 002)."""

from __future__ import annotations

import logging
import math
import time
import uuid
from collections import Counter, deque
from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi_mcp import FastApiMCP
from tb_common.request_id import reset_request_id, set_request_id

from listing.guest_quota import client_address
from listing.mcp_results import listing_detail, listing_summary
from listing.schemas import FindFilters, ListingDetailOut, ListingPage

log = logging.getLogger("listing.mcp")

SEARCH = "search_listings"
DETAIL = "get_listing"
TOOL_INPUTS = {SEARCH: set(FindFilters.model_fields), DETAIL: {"listing_id"}}
MAX_RESULTS = 20
CALL_LIMIT = 60
WINDOW_SECONDS = 60


class ToolError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class CallLimit:
    """A rolling window per client, owned by the single listing server process."""

    def __init__(self) -> None:
        self.calls: deque[tuple[float, str]] = deque()
        self.counts: Counter[str] = Counter()

    def check(self, address: str, now: float) -> None:
        cutoff = now - WINDOW_SECONDS
        while self.calls and self.calls[0][0] <= cutoff:
            _, expired = self.calls.popleft()
            self.counts[expired] -= 1
            if not self.counts[expired]:
                del self.counts[expired]
        if self.counts[address] >= CALL_LIMIT:
            oldest = next(started for started, caller in self.calls if caller == address)
            retry = math.ceil(oldest - cutoff)
            raise ToolError("rate_limited", f"Rate limit reached. Retry in {retry} seconds.")
        self.calls.append((now, address))
        self.counts[address] += 1


class ListingMCP(FastApiMCP):
    def __init__(self, app: FastAPI) -> None:
        self.call_limit = CallLimit()
        super().__init__(app, name="TurboBid", include_operations=list(TOOL_INPUTS), headers=[])
        # fastapi-mcp 0.4 passes the description into the SDK's version argument.
        self.server.version = app.version

        for tool in self.tools:
            # The REST examples include fields outside the MCP projection.
            tool.description = (tool.description or "").partition("\n\n### Responses:")[0]
            schema = tool.inputSchema
            properties = {
                name: schema["properties"][name] for name in sorted(TOOL_INPUTS[tool.name])
            }
            properties["lang"] = {
                "type": "string",
                "enum": ["he", "en"],
                "default": "en",
                "description": "Language for titles, labels and badge reasons",
            }
            if tool.name == SEARCH:
                properties["limit"] = {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_RESULTS,
                    "default": MAX_RESULTS,
                    "description": "Maximum number of live auctions to return",
                }
            schema.update(properties=properties, additionalProperties=False)

    async def _execute_api_tool(
        self,
        client: httpx.AsyncClient,
        tool_name: str,
        arguments: dict[str, Any],
        operation_map: dict[str, dict[str, Any]],
        http_request_info: object = None,
    ) -> dict[str, Any]:
        """Adapt the library's REST dispatch to the MCP inputs and public result shape."""
        request = self.server.request_context.request
        if not isinstance(request, Request):
            raise ToolError("invalid_transport", "Use the Streamable HTTP endpoint.")
        request_id = request.state.request_id
        token = set_request_id(request_id)
        started = time.monotonic()
        outcome = "error"
        try:
            self.call_limit.check(client_address(request), started)
            if tool_name not in TOOL_INPUTS:
                raise ToolError("unknown_tool", "Unknown tool.")
            result = await self.read_listing_operation(
                client, tool_name, operation_map[tool_name]["path"], arguments, request_id
            )
            outcome = "ok"
            return result
        except ToolError as exc:
            outcome = exc.code
            raise
        finally:
            log.info(
                "MCP tool call",
                extra={
                    "tool": tool_name,
                    "arguments": {
                        key: arguments[key]
                        for key in TOOL_INPUTS.get(tool_name, ())
                        if key in arguments
                    }
                    | {key: arguments[key] for key in ("lang", "limit") if key in arguments},
                    "duration_ms": round((time.monotonic() - started) * 1000, 1),
                    "outcome": outcome,
                },
            )
            reset_request_id(token)

    async def read_listing_operation(
        self,
        client: httpx.AsyncClient,
        tool_name: str,
        path: str,
        arguments: dict[str, Any],
        request_id: str,
    ) -> dict[str, Any]:
        params = arguments.copy()
        lang = params.pop("lang", "en")
        site_url = self.fastapi.state.settings.site_base_url
        if tool_name == SEARCH:
            params["page_size"] = params.pop("limit", MAX_RESULTS)
        else:
            try:
                listing_id = uuid.UUID(params.pop("listing_id"))
            except ValueError as exc:
                raise ToolError("invalid_listing_id", "listing_id must be a UUID") from exc
            path = path.format(listing_id=listing_id)
        response = await client.get(path, params=params, headers={"X-Request-Id": request_id})
        if tool_name == DETAIL and response.status_code == 404:
            raise ToolError("listing_not_found", "listing not found")
        if not response.is_success:
            raise ToolError("listing_unavailable", "Unable to read listings. Retry the request.")
        if tool_name == SEARCH:
            items = ListingPage.model_validate(response.json()).items
            return {"items": [listing_summary(item, lang, site_url) for item in items]}
        return listing_detail(ListingDetailOut.model_validate(response.json()), lang, site_url)


def mount_mcp(app: FastAPI) -> None:
    ListingMCP(app).mount_http()
