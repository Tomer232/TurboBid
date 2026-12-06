"""The runner's settings, from the same environment file as the services (spec 013, section 4).

On the instance they come from deploy/settings.env and the SSM parameters under /turbobid/.
"""

from __future__ import annotations

from dataclasses import dataclass

from tb_common.settings import env_str

DEFAULT_LISTING_SERVICE_URL = "http://127.0.0.1:8001"
DEFAULT_AGENT_SERVICE_URL = "http://127.0.0.1:8002"


@dataclass(frozen=True)
class EvalSettings:
    listing_service_url: str = DEFAULT_LISTING_SERVICE_URL
    agent_service_url: str = DEFAULT_AGENT_SERVICE_URL
    eval_user_email: str | None = None
    eval_user_password: str | None = None
    # Empty until staff name the judge (NF-19): the judge step is then "not run" (EV-11).
    judge_model_id: str | None = None
    aws_region: str | None = None
    # Recorded in the report only; the services use their own copies of these settings.
    embedding_model_id: str | None = None
    product_model_id: str | None = None
    langfuse_public_key: str | None = None
    langfuse_secret_key: str | None = None
    langfuse_host: str | None = None

    @classmethod
    def from_env(cls) -> EvalSettings:
        return cls(
            listing_service_url=env_str("LISTING_SERVICE_URL", DEFAULT_LISTING_SERVICE_URL),
            agent_service_url=env_str("AGENT_SERVICE_URL", DEFAULT_AGENT_SERVICE_URL),
            eval_user_email=env_str("EVAL_USER_EMAIL"),
            eval_user_password=env_str("EVAL_USER_PASSWORD"),
            judge_model_id=env_str("JUDGE_MODEL_ID"),
            aws_region=env_str("AWS_REGION"),
            embedding_model_id=env_str("EMBEDDING_MODEL_ID"),
            # agent-service answers with ANSWER_MODEL_ID, or DOCUMENT_MODEL_ID when it is unset.
            product_model_id=env_str("ANSWER_MODEL_ID") or env_str("DOCUMENT_MODEL_ID"),
            langfuse_public_key=env_str("LANGFUSE_PUBLIC_KEY"),
            langfuse_secret_key=env_str("LANGFUSE_SECRET_KEY"),
            langfuse_host=env_str("LANGFUSE_HOST"),
        )
