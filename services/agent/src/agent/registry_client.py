"""listing-service's `GET /internal/v1/registry/model-stats` (G-13), the one row agent-service
reads from another service. `200` is the row, `404 no_stats` means the model has none."""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass, fields
from datetime import date
from typing import Any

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
    """Spec 060: one model key's published comparison. A withheld figure is None."""

    make_code: str
    model_code: str
    year: int
    revision: uuid.UUID
    commercial_name: str
    model_type: str
    car_count: int
    variant_car_count: int | None
    data_date: date
    previous_data_date: date | None
    car_count_change: int | None
    km_reading_count: int
    no_test_count: int
    mileage_withheld_reason: str | None
    median_last_test_km: int | None
    median_test_age_months: float | None
    timeline_count: int
    median_owner_count: float | None
    mileage_row_count: int
    leasing_or_rental_count: int | None
    leasing_or_rental_share: float | None
    open_recall_vehicles: int
    recall_campaigns: int
    colour_code: str | None
    colour_count: int | None
    colour_recognized: int

    @classmethod
    def from_json(cls, body: dict[str, Any]) -> ModelStatsRow:
        """Fields this service does not use (such as `fresh_until`) are ignored."""
        values = {f.name: body[f.name] for f in fields(cls)}
        for name in ("data_date", "previous_data_date"):
            if values[name] is not None:
                values[name] = date.fromisoformat(values[name])
        values["revision"] = uuid.UUID(values["revision"])
        return cls(**values)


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
            return ModelStatsRow.from_json(response.json())
        except (ValueError, TypeError, KeyError) as exc:
            raise RegistryUnavailable("model-stats returned an unexpected body") from exc


def _code(response: httpx.Response) -> str | None:
    try:
        body = response.json()
    except ValueError:
        return None
    return body.get("code") if isinstance(body, dict) else None
