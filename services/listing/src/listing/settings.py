"""listing-service settings, all from environment variables (see .env.example)."""

from __future__ import annotations

import math
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from tb_common.session import MIN_SECRET_LENGTH
from tb_common.settings import SettingsError, env_bool, env_int, env_str

DEFAULT_REGISTRY_BASE_URL = "https://data.gov.il"
DEFAULT_REGISTRY_DOWNLOAD_DIR = str(Path(tempfile.gettempdir()) / "turbobid-registry")
DEFAULT_AGENT_SERVICE_URL = "http://127.0.0.1:8002"
DEFAULT_SITE_BASE_URL = "http://localhost:3000"
DEFAULT_GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GUEST_HOURLY_LIMITS = (
    "guest_searches_per_hour",
    "guest_questions_per_hour",
    "guest_plate_lookups_per_hour",
    "address_guest_model_requests_per_hour",
    "address_plate_lookups_per_hour",
    "all_guest_model_requests_per_hour",
)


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
    # Spec 003: the private bucket for photos and documents, and the events queue the relay
    # sends to. AWS credentials are never settings: boto3 takes them from the environment
    # or the instance role (NF-22).
    files_bucket: str | None = None
    events_queue_url: str | None = None
    aws_region: str | None = None
    # Local and test use only, for example a moto server.
    aws_endpoint_url: str | None = None
    # Spec 008a: agent-service answers questions (QA-11: the call gives up after this long).
    agent_service_url: str = DEFAULT_AGENT_SERVICE_URL
    answer_timeout_seconds: int = 25
    # Spec 009 I-9.d: links in emails point to the web site at this address.
    site_base_url: str = DEFAULT_SITE_BASE_URL
    # Spec 015 FB-1: a signed-out visitor's address is stored only as SHA-256 with this salt,
    # and a signed-in user may ask "find me a car" this many times in a rolling hour.
    address_hash_salt: str | None = None
    find_rate_limit_per_hour: int = 20
    # 056 Demo A: rolling-hour guest limits, per guest (or per address without a guest
    # cookie), per address across guests, and across all guests. Upper bounds, not budget.
    guest_searches_per_hour: int = 20
    guest_questions_per_hour: int = 10
    guest_plate_lookups_per_hour: int = 30
    address_guest_model_requests_per_hour: int = 180
    address_plate_lookups_per_hour: int = 600
    all_guest_model_requests_per_hour: int = 300
    # 056 Demo A: searches running model calls at once, how many may wait, and for how long.
    model_concurrency: int = 30
    model_queue_limit: int = 30
    model_queue_wait_seconds: float = 2.0
    # Spec 016 NF-8: a listing in `checking` this long after its last status change is stuck.
    check_timeout_minutes: int = 10
    # Spec 024 SL-1: listings one seller may have in checking or live at once.
    seller_listing_limit: int = 3
    # Spec 024 SL-7: sell chat turns and plate photos per user per rolling hour.
    sell_rate_limit_per_hour: int = 30
    # 059F: starting and changing private seller drafts. Off until the draft files (059G)
    # and the seller chat (059I) can use them; reading and deleting saved drafts stays on.
    seller_drafts_enabled: bool = False
    # 056 J2: review every gallery photo before it can be public. Off until real-image
    # approval; a listing already under review stays protected while it is off.
    gallery_review_enabled: bool = False
    # 056 J2: the review of a multi-select starts this long after the last file settles.
    gallery_review_settle_ms: int = 1500
    # Spec 008 QA-2: questions per user per rolling hour, on one listing and across all.
    questions_per_listing_per_hour: int = 30
    questions_per_user_per_hour: int = 100
    # Spec 051c: a checking listing with an unacknowledged contradiction stops for the
    # seller's review. Off until the 051 flow passes end to end (051 §1).
    seller_review_before_publish: bool = False
    disclosure_publication: str = "legacy"
    history_origin: str | None = None
    history_key_v1: str | None = field(default=None, repr=False)
    # 056 Demo B: the OAuth client ID Google issues credentials for. Unset turns Google
    # sign-in off; email sign-in works either way. The keys come from this address.
    google_client_id: str | None = None
    google_jwks_url: str = DEFAULT_GOOGLE_JWKS_URL

    def __post_init__(self) -> None:
        if self.disclosure_publication not in ("legacy", "shadow", "live"):
            raise SettingsError("DISCLOSURE_PUBLICATION must be legacy, shadow or live")
        if self.disclosure_publication != "legacy" and not self.history_origin:
            raise SettingsError("Set HISTORY_ORIGIN before computing disclosure")
        if self.history_origin not in (None, "genuine", "presentation"):
            raise SettingsError("HISTORY_ORIGIN must be genuine or presentation")
        if self.history_origin == "genuine" and len(self.history_key_v1 or "") < 32:
            raise SettingsError("Genuine history needs HISTORY_KEY_V1 of at least 32 characters")
        if not self.session_secret or len(self.session_secret) < MIN_SECRET_LENGTH:
            raise SettingsError(
                f"SESSION_SECRET is required and must be at least {MIN_SECRET_LENGTH} characters"
            )
        self._check_guest_capacity()
        if not 0 <= self.gallery_review_settle_ms <= 2000:
            raise SettingsError("GALLERY_REVIEW_SETTLE_MS must be 0 to 2000 (056 J2: within 2 s)")

    def _check_guest_capacity(self) -> None:
        """056 Demo A: refuse to start with a limit that would block every guest, or a
        waiting line that could never admit anyone."""
        for name in (*GUEST_HOURLY_LIMITS, "model_concurrency"):
            if getattr(self, name) < 1:
                raise SettingsError(f"{name.upper()} must be at least 1")
        if self.model_queue_limit < 0:
            raise SettingsError("MODEL_QUEUE_LIMIT must be 0 (nobody waits) or more")
        wait = self.model_queue_wait_seconds
        if not math.isfinite(wait) or wait < 0 or (self.model_queue_limit > 0 and wait == 0):
            raise SettingsError(
                "MODEL_QUEUE_WAIT_SECONDS must be a finite number of seconds, above 0 "
                "when MODEL_QUEUE_LIMIT lets searches wait"
            )

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            disclosure_publication=env_str("DISCLOSURE_PUBLICATION", "legacy"),
            history_origin=env_str("HISTORY_ORIGIN"),
            history_key_v1=env_str("HISTORY_KEY_V1"),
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
            files_bucket=env_str("FILES_BUCKET"),
            events_queue_url=env_str("EVENTS_QUEUE_URL"),
            aws_region=env_str("AWS_REGION"),
            aws_endpoint_url=env_str("AWS_ENDPOINT_URL"),
            agent_service_url=env_str("AGENT_SERVICE_URL", DEFAULT_AGENT_SERVICE_URL)
            or DEFAULT_AGENT_SERVICE_URL,
            answer_timeout_seconds=env_int("ANSWER_TIMEOUT_SECONDS", 25),
            site_base_url=env_str("SITE_BASE_URL", DEFAULT_SITE_BASE_URL) or DEFAULT_SITE_BASE_URL,
            address_hash_salt=env_str("ADDRESS_HASH_SALT"),
            find_rate_limit_per_hour=env_int("FIND_RATE_LIMIT_PER_HOUR", 20),
            guest_searches_per_hour=env_int("GUEST_SEARCHES_PER_HOUR", 20),
            guest_questions_per_hour=env_int("GUEST_QUESTIONS_PER_HOUR", 10),
            guest_plate_lookups_per_hour=env_int("GUEST_PLATE_LOOKUPS_PER_HOUR", 30),
            address_guest_model_requests_per_hour=env_int(
                "ADDRESS_GUEST_MODEL_REQUESTS_PER_HOUR", 180
            ),
            address_plate_lookups_per_hour=env_int("ADDRESS_PLATE_LOOKUPS_PER_HOUR", 600),
            all_guest_model_requests_per_hour=env_int("ALL_GUEST_MODEL_REQUESTS_PER_HOUR", 300),
            model_concurrency=env_int("MODEL_CONCURRENCY", 30),
            model_queue_limit=env_int("MODEL_QUEUE_LIMIT", 30),
            model_queue_wait_seconds=env_int("MODEL_QUEUE_WAIT_SECONDS", 2),
            check_timeout_minutes=env_int("CHECK_TIMEOUT_MINUTES", 10),
            seller_listing_limit=env_int("SELLER_LISTING_LIMIT", 3),
            sell_rate_limit_per_hour=env_int("SELL_RATE_LIMIT_PER_HOUR", 30),
            seller_drafts_enabled=env_bool("SELLER_DRAFTS_ENABLED", False),
            gallery_review_enabled=env_bool("GALLERY_REVIEW_ENABLED", False),
            gallery_review_settle_ms=env_int("GALLERY_REVIEW_SETTLE_MS", 1500),
            questions_per_listing_per_hour=env_int("QUESTIONS_PER_LISTING_PER_HOUR", 30),
            questions_per_user_per_hour=env_int("QUESTIONS_PER_USER_PER_HOUR", 100),
            seller_review_before_publish=env_bool("SELLER_REVIEW_BEFORE_PUBLISH", False),
            google_client_id=env_str("GOOGLE_CLIENT_ID"),
            google_jwks_url=env_str("GOOGLE_JWKS_URL", DEFAULT_GOOGLE_JWKS_URL)
            or DEFAULT_GOOGLE_JWKS_URL,
        )


def required(value: str | None, name: str) -> str:
    """The value of a setting that this entry point cannot run without."""
    if not value:
        raise SettingsError(f"{name} is required")
    return value
