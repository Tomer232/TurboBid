"""Day-one access check (spec 014, G-14.a).

For each core dataset: download the first megabyte of the bulk file, and one row through the
per-row API, and print HTTP status, bytes received and time taken. Run it from the machine
that will run the load:

    uv run python services/listing/scripts/check_registry_access.py

Exit code 0 when every bulk probe returned data, 1 otherwise.
"""

from __future__ import annotations

import os
import sys

from listing.registry_download import probe_bulk, probe_row
from listing.registry_sources import CORE_DATASETS, SOURCES_BY_NAME
from listing.settings import DEFAULT_REGISTRY_BASE_URL


def main() -> int:
    base_url = os.environ.get("REGISTRY_BASE_URL") or DEFAULT_REGISTRY_BASE_URL
    print(f"{'dataset':<18} {'probe':<14} {'status':>7} {'bytes':>9} {'seconds':>8}")
    ok = True
    for name in CORE_DATASETS:
        resource_id = SOURCES_BY_NAME[name].resource_ids[0]
        for probe in (probe_bulk(base_url, resource_id), probe_row(base_url, resource_id)):
            print(
                f"{name:<18} {probe.what:<14} {probe.status!s:>7} {probe.bytes:>9} "
                f"{probe.seconds:>8.2f}"
            )
            if probe.what == "bulk file" and probe.bytes == 0:
                ok = False
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
