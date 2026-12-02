"""The only code that talks to data.gov.il (G-4, NF-5).

Nothing reachable from a public route imports this module's functions; the loader calls
`download_resource` and the access check script calls the probes. Tests replace
`download_resource` with a copy of a fixture file and make `urlopen` fail (AC-16).
"""

from __future__ import annotations

import json
import shutil
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

USER_AGENT = "registry-loader/1.0"
CHUNK = 1024 * 1024
TIMEOUT_S = 120
RETRIES = 3

# Indirection so tests can replace the HTTP client in one place (AC-16).
urlopen = urllib.request.urlopen


class DownloadError(RuntimeError):
    pass


def _request(url: str, headers: dict[str, str] | None = None) -> urllib.request.Request:
    if not url.startswith("https://"):
        raise DownloadError(f"refusing a non-https URL: {url}")
    # https only, checked above.
    return urllib.request.Request(  # noqa: S310
        url, headers={"User-Agent": USER_AGENT, **(headers or {})}
    )


def api_get(base_url: str, action: str, params: dict[str, Any]) -> dict[str, Any]:
    url = f"{base_url.rstrip('/')}/api/3/action/{action}?{urllib.parse.urlencode(params)}"
    with urlopen(_request(url), timeout=TIMEOUT_S) as resp:
        body = json.load(resp)
    if not body.get("success"):
        raise DownloadError(f"{action} failed for {params}")
    return body["result"]


def resource_url(base_url: str, resource_id: str) -> str:
    """The bulk file's URL, as data.gov.il publishes it for the resource."""
    return api_get(base_url, "resource_show", {"id": resource_id})["url"]


def download_resource(base_url: str, resource_id: str, dest: Path) -> Path:
    """G-4.a: download a resource's bulk CSV to local disk, resuming after a dropped
    connection. Returns the path written."""
    url = resource_url(base_url, resource_id)
    dest.parent.mkdir(parents=True, exist_ok=True)
    partial = dest.with_suffix(dest.suffix + ".part")
    partial.unlink(missing_ok=True)
    last_error: Exception | None = None
    for attempt in range(RETRIES):
        have = partial.stat().st_size if partial.exists() else 0
        headers = {"Range": f"bytes={have}-"} if have else {}
        try:
            with urlopen(_request(url, headers), timeout=TIMEOUT_S) as resp:
                resumed = have and getattr(resp, "status", 200) == 206
                with partial.open("ab" if resumed else "wb") as out:
                    shutil.copyfileobj(resp, out, CHUNK)
            partial.replace(dest)
            return dest
        except OSError as exc:  # URLError and connection resets are OSErrors
            last_error = exc
            time.sleep(2**attempt)
    raise DownloadError(f"download of {resource_id} failed: {last_error}")


@dataclass
class Probe:
    what: str
    resource_id: str
    status: int | str
    bytes: int
    seconds: float


def probe_bulk(base_url: str, resource_id: str, limit: int = CHUNK) -> Probe:
    """G-14.a: the first megabyte of a resource's bulk file."""
    start = time.monotonic()
    try:
        url = resource_url(base_url, resource_id)
        req = _request(url, {"Range": f"bytes=0-{limit - 1}"})
        with urlopen(req, timeout=TIMEOUT_S) as resp:
            got = len(resp.read(limit))
            status: int | str = getattr(resp, "status", 200)
    except urllib.error.HTTPError as exc:
        got, status = 0, exc.code
    except (OSError, DownloadError) as exc:
        got, status = 0, type(exc).__name__
    return Probe("bulk file", resource_id, status, got, time.monotonic() - start)


def probe_row(base_url: str, resource_id: str) -> Probe:
    """G-14.a: one row through the per-row API."""
    start = time.monotonic()
    url = (
        f"{base_url.rstrip('/')}/api/3/action/datastore_search?"
        f"{urllib.parse.urlencode({'resource_id': resource_id, 'limit': 1})}"
    )
    try:
        with urlopen(_request(url), timeout=TIMEOUT_S) as resp:
            got = len(resp.read())
            status: int | str = getattr(resp, "status", 200)
    except urllib.error.HTTPError as exc:
        got, status = 0, exc.code
    except OSError as exc:
        got, status = 0, type(exc).__name__
    return Probe("one row (API)", resource_id, status, got, time.monotonic() - start)
