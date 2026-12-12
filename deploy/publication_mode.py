"""Choose the 051d deployment path without sourcing a service-owned file as root."""

from __future__ import annotations

import os
import re
import shutil
import stat
import sys
from pathlib import Path

LIVE = ("presentation", "live", "true")
PROTECTED = (
    "SESSION_SECRET",
    "ADDRESS_HASH_SALT",
    "LISTING_DATABASE_URL",
    "AGENT_DATABASE_URL",
    "FILES_BUCKET",
    "EVENTS_QUEUE_URL",
)


def read_environment(path: Path) -> dict[str, str]:
    settings = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.fullmatch(r"([A-Za-z_][A-Za-z_0-9]*)='([^']*)'", line)
        if not match or match[1] in settings:
            raise SystemExit("Invalid deployment environment file")
        settings[match[1]] = match[2]
    return settings


def publication(settings: dict[str, str]) -> tuple[str, str, str]:
    if settings.get("HISTORY_KEY_V1"):
        raise SystemExit("History key present. Refusing presentation deployment")
    return (
        settings.get("HISTORY_ORIGIN", ""),
        settings.get("DISCLOSURE_PUBLICATION", "legacy"),
        settings.get("SELLER_REVIEW_BEFORE_PUBLISH", "false"),
    )


def marker_exists(path: Path) -> bool:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if (
        not stat.S_ISREG(info.st_mode)
        or info.st_uid != os.geteuid()
        or stat.S_IMODE(info.st_mode) != 0o600
        or info.st_size
    ):
        raise SystemExit(f"Expected empty private operator marker at {path}")
    return True


def deploy_mode(config: Path, candidate: Path) -> str:
    requested = marker_exists(config / "presentation.request")
    complete = marker_exists(config / "presentation.live")
    path = config / "turbobid.env"
    old = read_environment(path) if path.exists() else {}
    new = read_environment(candidate / "turbobid.env")
    previous, target = publication(old), publication(new)
    legacy = ("", "legacy", "false")
    first = requested and not complete and target == LIVE and previous in (legacy, LIVE)
    repeat = not requested and complete and previous == target == LIVE
    interrupted = (config / "presentation.activating").exists() or any(config.glob("hold-*"))
    if first or repeat:
        for name in PROTECTED:
            if not old.get(name) or old[name] != new.get(name):
                raise SystemExit(f"Missing or changed protected setting: {name}")
        if (config / "proxy.env").read_bytes() != (candidate / "proxy.env").read_bytes():
            raise SystemExit("Keep the proxy configuration unchanged during cutover")
        return "cutover" if first or interrupted else "normal"
    started = (config / "presentation-backups").exists()
    if not requested and not complete and not started and previous == target == legacy:
        # A pre-upgrade release has no trusted unit copy. Its first rollback
        # installs the new backup unit, which needs its own root-owned settings.
        if old and not (config / "backup.env").exists():
            for name in ("FILES_BUCKET", "AWS_REGION"):
                if not old.get(name) or old[name] != new.get(name):
                    raise SystemExit(f"Cannot preserve legacy backup setting: {name}")
            shutil.copy(candidate / "backup.env", candidate / "backup.env.previous")
        return "normal"
    raise SystemExit("Unsafe publication transition. Check host markers and flat SSM overrides")


if __name__ == "__main__":
    print(deploy_mode(Path(sys.argv[1]), Path(sys.argv[2])))
