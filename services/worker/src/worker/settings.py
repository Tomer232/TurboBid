"""Worker settings, all from environment variables (NF-22). Credentials come from the
environment through boto3's default chain (the instance role on EC2), never from here."""

from __future__ import annotations

from dataclasses import dataclass

from tb_common.settings import SettingsError, env_bool, env_int, env_str


@dataclass(frozen=True)
class Settings:
    events_queue_url: str
    aws_region: str
    scheduler_group: str
    scheduler_role_arn: str
    listing_service_url: str = "http://127.0.0.1:8001"
    agent_service_url: str = "http://127.0.0.1:8002"
    # Optional: derived from the queue URL when empty (saves a GetQueueAttributes call).
    events_queue_arn: str | None = None
    # Spec 009 NS-1: the SNS topic emails go out through. Until it is set, every
    # notification handler raises and its message goes to the dead-letter queue.
    notifications_topic_arn: str | None = None
    max_in_flight: int = 5
    poll_wait_seconds: int = 10
    http_timeout_seconds: float = 5.0
    http_retries: int = 2
    sweeper_enabled: bool = True
    sweep_interval_seconds: int = 30
    shutdown_grace_seconds: int = 30
    health_host: str = "127.0.0.1"
    health_port: int = 8004
    health_max_age_seconds: int = 60
    log_level: str = "INFO"

    def __post_init__(self) -> None:
        if not 1 <= self.max_in_flight <= 10:
            raise SettingsError("WORKER_MAX_IN_FLIGHT must be between 1 and 10")
        if not 0 <= self.poll_wait_seconds <= 20:
            raise SettingsError("WORKER_POLL_WAIT_SECONDS must be between 0 and 20")

    @classmethod
    def from_env(cls) -> Settings:
        def required(name: str) -> str:
            value = env_str(name, required=True)
            assert value is not None
            return value

        return cls(
            events_queue_url=required("EVENTS_QUEUE_URL"),
            aws_region=required("AWS_REGION"),
            scheduler_group=required("SCHEDULER_GROUP_NAME"),
            scheduler_role_arn=required("SCHEDULER_ROLE_ARN"),
            listing_service_url=env_str("LISTING_SERVICE_URL", "http://127.0.0.1:8001") or "",
            agent_service_url=env_str("AGENT_SERVICE_URL", "http://127.0.0.1:8002") or "",
            events_queue_arn=env_str("EVENTS_QUEUE_ARN"),
            notifications_topic_arn=env_str("NOTIFICATIONS_TOPIC_ARN"),
            max_in_flight=env_int("WORKER_MAX_IN_FLIGHT", 5),
            poll_wait_seconds=env_int("WORKER_POLL_WAIT_SECONDS", 10),
            http_timeout_seconds=float(env_int("HTTP_TIMEOUT_SECONDS", 5)),
            http_retries=env_int("HTTP_RETRIES", 2),
            sweeper_enabled=env_bool("SWEEPER_ENABLED", True),
            sweep_interval_seconds=env_int("SWEEP_INTERVAL_SECONDS", 30),
            shutdown_grace_seconds=env_int("SHUTDOWN_GRACE_SECONDS", 30),
            health_host=env_str("WORKER_HEALTH_HOST", "127.0.0.1") or "127.0.0.1",
            health_port=env_int("WORKER_HEALTH_PORT", 8004),
            log_level=env_str("LOG_LEVEL", "INFO") or "INFO",
        )


def queue_arn_from_url(queue_url: str) -> str:
    """Map https://sqs.<region>.amazonaws.com/<account>/<name>
    to arn:aws:sqs:<region>:<account>:<name>."""
    try:
        host, account, name = queue_url.split("://", 1)[1].split("/")[:3]
        region = host.split(".")[1]
    except (IndexError, ValueError) as exc:
        raise SettingsError(
            "EVENTS_QUEUE_ARN is required when EVENTS_QUEUE_URL is not a standard SQS URL"
        ) from exc
    if not (account and name and region):
        raise SettingsError(
            "EVENTS_QUEUE_ARN is required when EVENTS_QUEUE_URL is not a standard SQS URL"
        )
    return f"arn:aws:sqs:{region}:{account}:{name}"
