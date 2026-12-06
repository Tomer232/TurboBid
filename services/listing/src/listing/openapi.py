"""Generate contracts/openapi/listing.json from the app (NF-35).

uv run python -m listing.openapi           # write the file
uv run python -m listing.openapi --check   # exit 1 if the committed file differs
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from listing.app import create_app
from listing.settings import Settings

CONTRACT_PATH = Path(__file__).resolve().parents[4] / "contracts" / "openapi" / "listing.json"

# Placeholder values: building the schema touches no database, no AWS, and signs nothing.
_SCHEMA_ONLY = Settings(
    database_url="postgresql+psycopg://schema:only@localhost:1/none",
    session_secret="schema-generation-only-" + "x" * 32,
    files_bucket="schema-only",
    aws_region="us-east-1",
    address_hash_salt="schema-only",
)


def generate(app=None) -> dict[str, Any]:
    app = app or create_app(_SCHEMA_ONLY, configure_logs=False)
    return app.openapi()


def render(spec: dict[str, Any]) -> str:
    return json.dumps(spec, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def differs(committed: str, spec: dict[str, Any]) -> bool:
    return committed != render(spec)


def main(argv: list[str]) -> int:
    spec = generate()
    if "--check" in argv:
        committed = CONTRACT_PATH.read_text(encoding="utf-8") if CONTRACT_PATH.exists() else ""
        if differs(committed, spec):
            print(f"{CONTRACT_PATH} is out of date; run python -m listing.openapi", file=sys.stderr)
            return 1
        return 0
    CONTRACT_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONTRACT_PATH.write_text(render(spec), encoding="utf-8")
    print(f"wrote {CONTRACT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
