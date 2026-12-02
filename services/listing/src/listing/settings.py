"""listing-service settings, all from environment variables (see .env.example)."""

from __future__ import annotations

import tempfile
from dataclasses import dataclass
from pathlib import Path

from tb_common.session import MIN_SECRET_LENGTH
from tb_common.settings import SettingsError, env_bool, env_int, env_str

DEFAULT_REGISTRY_BASE_URL = "https://data.gov.il"
DEFAULT_REGISTRY_DOWNLOAD_DIR = str(Path(tempfile.gettempdir()) / "turbobid-registry")


@dataclass(frozen=True)
class Settings:
    database_url: str
    session_secret: str
    cookie_secure: bool = False
    log_level: str = "INFO"
    # Spec 014: the registry copy.
    registry_base_url: str = DEFAULT_REGISTRY_BASE_URL
    registry_download_dir: str = DEFAULT_REGISTRY_DOWNLOAD_DIR
    registry_min_free_gb: int = 5
    registry_stale_days: int = 3

    def __post_init__(self) -> None:
        if not self.session_secret or len(self.session_secret) < MIN_SECRET_LENGTH:
            raise SettingsError(
                f"SESSION_SECRET is required and must be at least {MIN_SECRET_LENGTH} characters"
            )

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            database_url=env_str(
                "DATABASE_URL",
                "postgresql+psycopg://turbobid:turbobid@localhost:5432/turbobid",
            ),
            session_secret=env_str("SESSION_SECRET", required=True),
            cookie_secure=env_bool("COOKIE_SECURE", False),
            log_level=env_str("LOG_LEVEL", "INFO"),
            registry_base_url=env_str("REGISTRY_BASE_URL", DEFAULT_REGISTRY_BASE_URL),
            registry_download_dir=env_str("REGISTRY_DOWNLOAD_DIR", DEFAULT_REGISTRY_DOWNLOAD_DIR),
            registry_min_free_gb=env_int("REGISTRY_MIN_FREE_GB", 5),
            registry_stale_days=env_int("REGISTRY_STALE_DAYS", 3),
        )
