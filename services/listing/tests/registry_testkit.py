"""Registry test helpers: load the CSV fixtures through the real loader (NF-34).

The fixtures in tests/fixtures/registry are small made-up rows with the source files' column
names. `RegistryFiles` maps each resource id to a fixture file and stands in for the
loader's download function; a test can replace one dataset's file for a later load.
"""

from __future__ import annotations

import csv
import shutil
from collections.abc import Callable, Iterable
from datetime import date
from pathlib import Path
from typing import Any

from listing.registry_load import Hooks, LoaderConfig, RunStatus, run_in_foreground
from listing.registry_sources import SOURCES_BY_NAME
from sqlalchemy import Engine

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "registry"

# Dataset -> fixture files, in the order of the dataset's resource ids.
FIXTURE_FILES: dict[str, tuple[str, ...]] = {
    "vehicles": ("vehicles.csv",),
    "mileage": ("mileage.csv",),
    "ownership": ("ownership.csv",),
    "recalls": ("recalls.csv",),
    "recall_campaigns": ("recall_campaigns.csv",),
    "model_specs": ("model_specs.csv",),
    "list_prices": ("list_prices.csv",),
    "personal_imports": ("personal_imports.csv",),
    "motorcycles": ("motorcycles.csv",),
    "trucks": ("trucks.csv",),
    "public_vehicles": ("public_vehicles.csv",),
    "inactive": ("inactive_with_model.csv", "inactive_without_model.csv"),
    "cancelled": ("cancelled.csv",),
    "licensed_garages": ("licensed_garages.csv",),
}

# One made-up plate per outcome (AC-2).
PLATE_OK = "1000001"  # full car; also on the cancelled list, still ok
PLATE_NEVER_TESTED = "1000002"
PLATE_NO_SPEC = "1000003"
PLATE_NO_HISTORY = "1000004"
PLATE_UNMAPPED_MAKE = "1000005"
PLATE_DRIVING_SCHOOL = "1000006"
PLATE_PERSONAL_IMPORT = "2000001"
PLATE_MOTORCYCLE = "2000002"
PLATE_TRUCK = "2000003"
PLATE_PUBLIC = "2000004"
PLATE_INACTIVE = "2000005"
PLATE_INACTIVE_NO_MODEL = "2000006"
PLATE_CANCELLED = "2000007"
PLATE_INACTIVE_AND_CANCELLED = "2000008"
PLATE_NOWHERE = "3000001"


def read_fixture(name: str) -> tuple[list[str], list[dict[str, str]]]:
    with (FIXTURES / name).open(encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        return list(reader.fieldnames or []), list(reader)


class RegistryFiles:
    """Resource id -> local file, plus a download function that copies instead (AC-16)."""

    def __init__(self, workdir: Path) -> None:
        self.workdir = workdir
        self.files: dict[str, Path] = {}
        self.fetched: list[str] = []
        for dataset, names in FIXTURE_FILES.items():
            for rid, name in zip(SOURCES_BY_NAME[dataset].resource_ids, names, strict=True):
                self.files[rid] = FIXTURES / name

    def replace(
        self,
        dataset: str,
        rows: Iterable[dict[str, Any]],
        header: list[str] | None = None,
        index: int = 0,
    ) -> None:
        """Use these rows for `dataset` from the next load on."""
        name = FIXTURE_FILES[dataset][index]
        header = header or read_fixture(name)[0]
        path = self.workdir / "src" / f"{len(self.fetched)}-{id(rows)}-{name}"
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=header, extrasaction="ignore")
            writer.writeheader()
            for row in rows:
                writer.writerow(row)
        self.files[SOURCES_BY_NAME[dataset].resource_ids[index]] = path

    def edit(self, dataset: str, change: Callable[[list[dict[str, str]]], list[dict]]) -> None:
        header, rows = read_fixture(FIXTURE_FILES[dataset][0])
        self.replace(dataset, change(rows), header)

    def fetch(self, base_url: str, resource_id: str, dest: Path) -> Path:
        self.fetched.append(resource_id)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(self.files[resource_id], dest)
        return dest

    def config(self, today: date | None = None, hooks: Hooks | None = None) -> LoaderConfig:
        cfg = LoaderConfig(
            base_url="https://registry.invalid",
            download_dir=self.workdir / "downloads",
            min_free_gb=5,
            fetch=self.fetch,
            hooks=hooks or Hooks(),
        )
        if today is not None:
            cfg.today = lambda: today
        return cfg


def load(
    engine: Engine,
    files: RegistryFiles,
    names: Iterable[str] | None = None,
    *,
    today: date | None = None,
    hooks: Hooks | None = None,
) -> tuple[Any, RunStatus]:
    return run_in_foreground(engine, files.config(today, hooks), names)
