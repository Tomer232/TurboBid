"""The runner's settings, from the same environment file as the services (spec 013, section 4).

On the instance they come from deploy/settings.env and the SSM parameters under /turbobid/.
"""

from __future__ import annotations

from dataclasses import dataclass

from tb_common.settings import SettingsError, env_str

from eval.judge import is_judge_family

DEFAULT_LISTING_SERVICE_URL = "http://127.0.0.1:8001"
DEFAULT_AGENT_SERVICE_URL = "http://127.0.0.1:8002"


@dataclass(frozen=True)
class EvalSettings:
    listing_service_url: str = DEFAULT_LISTING_SERVICE_URL
    agent_service_url: str = DEFAULT_AGENT_SERVICE_URL
    eval_user_email: str | None = None
    eval_user_password: str | None = None
    # Empty: the judge step is "not run" (EV-11), whatever the backups say (D-9).
    judge_model_id: str | None = None
    # Tried in order when the main judge gives no verdict (D-10).
    judge_backup_model_ids: tuple[str, ...] = ()
    aws_region: str | None = None
    # Recorded in the report only; the services use their own copies of these settings.
    embedding_model_id: str | None = None
    product_model_id: str | None = None
    langfuse_public_key: str | None = None
    langfuse_secret_key: str | None = None
    langfuse_host: str | None = None

    @property
    def judge_chain(self) -> list[str]:
        """The judges in the order a case tries them; empty when the judge does not run."""
        if not self.judge_model_id:
            return []
        return [self.judge_model_id, *self.judge_backup_model_ids]

    @classmethod
    def from_env(cls, *, validate_judge: bool = True) -> EvalSettings:
        """SettingsError, naming the id, for a judge model of a family the runner cannot ask
        (D-11): refused here, before any call."""
        settings = cls(
            listing_service_url=env_str("LISTING_SERVICE_URL", DEFAULT_LISTING_SERVICE_URL),
            agent_service_url=env_str("AGENT_SERVICE_URL", DEFAULT_AGENT_SERVICE_URL),
            eval_user_email=env_str("EVAL_USER_EMAIL"),
            eval_user_password=env_str("EVAL_USER_PASSWORD"),
            judge_model_id=env_str("JUDGE_MODEL_ID"),
            judge_backup_model_ids=comma_separated(env_str("JUDGE_BACKUP_MODEL_IDS")),
            aws_region=env_str("AWS_REGION"),
            embedding_model_id=env_str("EMBEDDING_MODEL_ID"),
            # agent-service answers with ANSWER_MODEL_ID, or DOCUMENT_MODEL_ID when it is unset.
            product_model_id=env_str("ANSWER_MODEL_ID") or env_str("DOCUMENT_MODEL_ID"),
            langfuse_public_key=env_str("LANGFUSE_PUBLIC_KEY"),
            langfuse_secret_key=env_str("LANGFUSE_SECRET_KEY"),
            langfuse_host=env_str("LANGFUSE_HOST"),
        )
        if validate_judge:
            refuse_other_judge_families(settings)
        return settings


def comma_separated(value: str | None) -> tuple[str, ...]:
    return tuple(part.strip() for part in (value or "").split(",") if part.strip())


def refuse_other_judge_families(settings: EvalSettings) -> None:
    named = [("JUDGE_MODEL_ID", settings.judge_model_id)] + [
        ("JUDGE_BACKUP_MODEL_IDS", model_id) for model_id in settings.judge_backup_model_ids
    ]
    for setting, model_id in named:
        if model_id and not is_judge_family(model_id):
            raise SettingsError(
                f"{setting} names {model_id}: the judge must be a Claude (anthropic.) or "
                "Amazon Nova (amazon.nova) model"
            )
