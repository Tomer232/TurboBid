"""listing-service's `GET /internal/v1/registry/model-stats` (G-13), the one row agent-service
reads from another service. `200` is the row, `404 no_stats` means the model has none."""

from __future__ import annotations

import logging
from dataclasses import dataclass

import httpx
from tb_common.request_id import REQUEST_ID_HEADER, get_request_id, new_request_id

from agent.schemas import ModelKey

log = logging.getLogger("agent.registry_client")

MODEL_STATS_PATH = "/internal/v1/registry/model-stats"
TIMEOUT_SECONDS = 5.0


class RegistryUnavailable(RuntimeError):
    """listing-service was unreachable or answered something the contract does not list."""


@dataclass(frozen=True)
class ModelStatsRow:
    make_code: str
    model_code: str
    year: int
    car_count: int
    recall_campaigns: int
    median_last_test_km: int | None
    leasing_or_rental_share: float | None
    median_owner_count: float | None


class RegistryClient:
    def __init__(self, base_url: str, *, transport: httpx.BaseTransport | None = None) -> None:
        self._client = httpx.Client(base_url=base_url, timeout=TIMEOUT_SECONDS, transport=transport)

    def close(self) -> None:
        self._client.close()

    def model_stats(self, key: ModelKey) -> ModelStatsRow | None:
        """The row for this model, or None when listing-service has no statistics for it."""
        try:
            response = self._client.get(
                MODEL_STATS_PATH,
                params=key.model_dump(),
                headers={REQUEST_ID_HEADER: get_request_id() or new_request_id()},
            )
        except httpx.HTTPError as exc:
            log.warning("model stats request failed", extra={"error": type(exc).__name__})
            raise RegistryUnavailable(type(exc).__name__) from exc
        if response.status_code == 404 and _code(response) == "no_stats":
            return None
        if response.status_code != 200:
            log.warning("model stats request failed", extra={"status": response.status_code})
            raise RegistryUnavailable(f"model-stats returned {response.status_code}")
        try:
            return ModelStatsRow(**response.json())
        except (ValueError, TypeError) as exc:
            raise RegistryUnavailable("model-stats returned an unexpected body") from exc


def _code(response: httpx.Response) -> str | None:
    try:
        body = response.json()
    except ValueError:
        return None
    return body.get("code") if isinstance(body, dict) else None
