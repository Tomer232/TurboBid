"""Writes the services' environment file at deploy time (spec 011, H-4, U-9).

    aws ssm get-parameters-by-path --path /turbobid/ --recursive --with-decryption \
        | python3 write_environment.py --settings deploy/settings.env --output-dir /etc/turbobid

Combines the non-secret settings committed in `deploy/settings.env` with the SSM parameters
under `/turbobid/` and writes three files:

- `turbobid.env`, mode 0600: every setting, read by `with_environment.sh` as the service user;
- `proxy.env`, mode 0644: only the site address, read by the reverse proxy.
- `backup.env`, mode 0600: only bucket and region, read by the root backup unit.

Standard library only: it runs with the instance's system Python, before the release's own
environment exists. No value is ever printed.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import quote

SSM_PREFIX = "/turbobid/"
VARIABLE_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
# The value Terraform gives a secret parameter until someone sets it (infra/parameters.tf).
NOT_SET_YET = "set-by-hand"
# Without these the services cannot start, so a placeholder stops the deploy.
REQUIRED_SECRETS = (
    "SESSION_SECRET",
    "ADDRESS_HASH_SALT",
    "LISTING_DATABASE_PASSWORD",
    "AGENT_DATABASE_PASSWORD",
)
# One Postgres role per service (H-5), all in one database on this machine.
DATABASE_ROLES = {"LISTING": "turbobid_listing", "AGENT": "turbobid_agent"}
DATABASE_ADDRESS = "127.0.0.1:5432/turbobid"
PROXY_SETTINGS = ("SITE_ADDRESS",)


class DeployEnvironmentError(ValueError):
    """A setting is missing or cannot be written safely; the deploy must stop."""


def read_settings_file(path: Path) -> dict[str, str]:
    """NAME=value lines; blank lines and # comments are skipped."""
    settings: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name, separator, value = line.partition("=")
        if not separator:
            raise DeployEnvironmentError(f"{path}: not NAME=value: {name}")
        settings[name.strip()] = value.strip()
    return settings


def parameters_by_name(ssm_response: dict) -> dict[str, str]:
    """The parameters of a get-parameters-by-path response, keyed by the path after the prefix.

    The fetch is recursive, so a parameter in a sub-path (/turbobid/demo/...) would become a
    line that is not a variable assignment and breaks every script that sources the file:
    its name is refused here, before anything is written."""
    parameters: dict[str, str] = {}
    for parameter in ssm_response.get("Parameters", []):
        full_name: str = parameter["Name"]
        if full_name.startswith(SSM_PREFIX):
            name = full_name.removeprefix(SSM_PREFIX)
            if not VARIABLE_NAME.fullmatch(name):
                raise DeployEnvironmentError(
                    f"SSM parameter {full_name} is not a variable name (letters, digits and "
                    "underscores); move it out of /turbobid/ or rename it"
                )
            parameters[name] = parameter["Value"]
    return parameters


def resolve_placeholders(parameters: dict[str, str]) -> dict[str, str]:
    """A secret still at its placeholder is unset: an error when required, empty otherwise
    (the Langfuse keys: tracing stays off until they are set)."""
    missing = [name for name in REQUIRED_SECRETS if parameters.get(name) in (None, "", NOT_SET_YET)]
    if missing:
        raise DeployEnvironmentError(
            "SSM parameters not set (infra/README.md, set the secrets): "
            + ", ".join(SSM_PREFIX + name for name in missing)
        )
    return {name: "" if value == NOT_SET_YET else value for name, value in parameters.items()}


def database_urls(settings: dict[str, str]) -> dict[str, str]:
    """<SERVICE>_DATABASE_URL for each service role, from its password."""
    return {
        f"{service}_DATABASE_URL": (
            f"postgresql+psycopg://{role}:"
            f"{quote(settings[f'{service}_DATABASE_PASSWORD'], safe='')}@{DATABASE_ADDRESS}"
        )
        for service, role in DATABASE_ROLES.items()
    }


def render(settings: dict[str, str]) -> str:
    """NAME='value' lines, which both bash and systemd read the same way."""
    lines = []
    for name in sorted(settings):
        value = settings[name]
        if "'" in value or "\n" in value:
            raise DeployEnvironmentError(f"{name} contains a quote or a line break")
        lines.append(f"{name}='{value}'")
    return "\n".join(lines) + "\n"


def write_file(path: Path, content: str, mode: int) -> None:
    """Replace `path` in one step, created with `mode` so it is never readable by others."""
    temporary = path.with_name(path.name + ".new")
    temporary.unlink(missing_ok=True)
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    with os.fdopen(descriptor, "w", encoding="utf-8") as file:
        file.write(content)
    os.chmod(temporary, mode)
    temporary.replace(path)


def build_environment(settings_file: Path, ssm_response: dict) -> dict[str, str]:
    settings = read_settings_file(settings_file)
    settings.update(resolve_placeholders(parameters_by_name(ssm_response)))
    settings.update(database_urls(settings))
    return settings


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    arguments = parser.parse_args(argv)
    try:
        settings = build_environment(arguments.settings, json.load(sys.stdin))
        # Unset, the proxy falls back to plain HTTP on port 80 (U-10).
        proxy_settings = {name: settings[name] for name in PROXY_SETTINGS if settings.get(name)}
        write_file(arguments.output_dir / "turbobid.env", render(settings), 0o600)
        write_file(arguments.output_dir / "proxy.env", render(proxy_settings), 0o644)
        backup = {key: settings[key] for key in ("FILES_BUCKET", "AWS_REGION") if key in settings}
        write_file(arguments.output_dir / "backup.env", render(backup), 0o600)
    except DeployEnvironmentError as error:
        print(f"write_environment: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
