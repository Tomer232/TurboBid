"""The only code that talks to data.gov.il (G-4, NF-5, ADR 003).

The bulk files are refused to our client, so each dataset is fetched through the documented
`datastore_search` API in CSV pages and written to one local CSV file, which the loader then
COPYs into staging exactly as before.

Nothing reachable from a public route calls this module; the loader calls `download_resource`
and the access check script calls the probes. Tests replace `download_resource` with a copy of
a fixture file and make `urlopen` fail (AC-16).
"""

from __future__ import annotations

import csv
import io
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# Honest client name (ADR 003): never a browser User-Agent.
USER_AGENT = "registry-loader/1.0"
PAGE_SIZE = 32_000
TIMEOUT_S = 120
RETRIES = 3  # retries per page after the first failure
RETRY_PAUSE_S = 5.0
# Above every dataset's size, so the API counts exactly instead of estimating (G-4.a).
EXACT_TOTAL_THRESHOLD = 100_000_000

# Indirections so tests can replace the HTTP client and the pause in one place (AC-16).
urlopen = urllib.request.urlopen
sleep: Callable[[float], None] = time.sleep


class DownloadError(RuntimeError):
    pass


def _request(url: str) -> urllib.request.Request:
    if not url.startswith("https://"):
        raise DownloadError(f"refusing a non-https URL: {url}")
    # https only, checked above.
    return urllib.request.Request(url, headers={"User-Agent": USER_AGENT})  # noqa: S310


def search_url(base_url: str, params: dict[str, Any]) -> str:
    return f"{base_url.rstrip('/')}/api/3/action/datastore_search?{urllib.parse.urlencode(params)}"


def _get_json(url: str) -> tuple[dict[str, Any], int]:
    with urlopen(_request(url), timeout=TIMEOUT_S) as resp:
        raw = resp.read()
    body = json.loads(raw)
    if not body.get("success"):
        raise DownloadError(f"API answered success=false: {body.get('error')}")
    return body["result"], len(raw)


def _page(base_url: str, params: dict[str, Any]) -> tuple[dict[str, Any], int]:
    """One page, retried RETRIES times with a pause before the dataset is given up."""
    last: Exception | None = None
    for attempt in range(RETRIES + 1):
        if attempt:
            sleep(RETRY_PAUSE_S * attempt)
        try:
            return _get_json(search_url(base_url, params))
        except (OSError, ValueError, KeyError, DownloadError) as exc:  # URLError is an OSError
            last = exc
    raise DownloadError(f"page at offset {params.get('offset')} failed {RETRIES + 1} times: {last}")


@dataclass
class DownloadResult:
    rows: int
    total: int
    total_was_estimated: bool
    pages: int
    bytes: int
    seconds: float


def download_dataset(
    base_url: str, resource_id: str, dest: Path, page_size: int = PAGE_SIZE
) -> DownloadResult:
    """G-4.a, ADR 003: page through `datastore_search` (sort=_id, CSV records), one request at
    a time, into one local CSV with a header line built from `fields`, `_id` dropped. The file
    must hold `total` rows (from the first page), or the dataset fails."""
    started = time.monotonic()
    dest.parent.mkdir(parents=True, exist_ok=True)
    partial = dest.with_suffix(dest.suffix + ".part")
    base = {"resource_id": resource_id, "limit": page_size, "sort": "_id", "records_format": "csv"}
    rows = pages = size = 0
    total = 0
    estimated = False
    keep: list[int] = []
    try:
        with partial.open("w", encoding="utf-8", newline="") as out:
            writer = csv.writer(out)
            offset = 0
            while True:
                params = {**base, "offset": offset}
                if offset:
                    params["include_total"] = "false"
                else:
                    # Only the first page asks for the total; ask for an exact count.
                    params["total_estimation_threshold"] = EXACT_TOTAL_THRESHOLD
                result, got = _page(base_url, params)
                pages += 1
                size += got
                if offset == 0:
                    names = [f["id"] for f in result["fields"]]
                    keep = [i for i, n in enumerate(names) if n != "_id"]
                    writer.writerow([names[i] for i in keep])
                    total = int(result["total"])
                    estimated = bool(result.get("total_was_estimated"))
                    if estimated:
                        raise DownloadError(
                            f"the API's total ({total}) is an estimate; rows cannot be checked"
                        )
                n = 0
                for record in csv.reader(io.StringIO(result.get("records") or "")):
                    if not record:
                        continue
                    writer.writerow([record[i] if i < len(record) else "" for i in keep])
                    n += 1
                rows += n
                offset += n
                if n < page_size:
                    break
        if rows != total:
            raise DownloadError(f"got {rows} rows, the API's total is {total}")
        partial.replace(dest)
    finally:
        partial.unlink(missing_ok=True)
    return DownloadResult(rows, total, estimated, pages, size, time.monotonic() - started)


def download_resource(base_url: str, resource_id: str, dest: Path) -> Path:
    """The loader's fetch function: the dataset as one local CSV file."""
    download_dataset(base_url, resource_id, dest)
    return dest


@dataclass
class Probe:
    what: str
    resource_id: str
    status: int | str
    bytes: int
    seconds: float


def _probe(what: str, base_url: str, resource_id: str, params: dict[str, Any]) -> Probe:
    start = time.monotonic()
    url = search_url(base_url, {"resource_id": resource_id, **params})
    try:
        with urlopen(_request(url), timeout=TIMEOUT_S) as resp:
            got = len(resp.read())
            status: int | str = getattr(resp, "status", 200)
    except urllib.error.HTTPError as exc:
        got, status = 0, exc.code
    except OSError as exc:
        got, status = 0, type(exc).__name__
    return Probe(what, resource_id, status, got, time.monotonic() - start)


def probe_row(base_url: str, resource_id: str) -> Probe:
    """G-14.a: one row through the API."""
    return _probe("one row", base_url, resource_id, {"limit": 1})


def probe_page(base_url: str, resource_id: str) -> Probe:
    """G-14.a: one full page of 32,000 rows as CSV, as the loader asks for it."""
    params = {"limit": PAGE_SIZE, "sort": "_id", "records_format": "csv", "include_total": "false"}
    return _probe("32k-row page", base_url, resource_id, params)
