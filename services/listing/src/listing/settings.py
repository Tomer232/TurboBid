"""listing-service settings, all from environment variables (see .env.example)."""

from __future__ import annotations

from dataclasses import dataclass

from tb_common.session import MIN_SECRET_LENGTH
from tb_common.settings import SettingsError, env_bool, env_str


@dataclass(frozen=True)
class Settings:
    database_url: str
    session_secret: str
    cookie_secure: bool = False
    log_level: str = "INFO"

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
        )
