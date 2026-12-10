"""agent-service settings, all from environment variables (see .env.example)."""

from __future__ import annotations

from dataclasses import dataclass

from tb_common.settings import SettingsError, env_int, env_str

from agent.models import VECTOR_DIMENSION

DEFAULT_EMBEDDING_MODEL_ID = "amazon.titan-embed-text-v2:0"
DEFAULT_LISTING_SERVICE_URL = "http://127.0.0.1:8001"
# Room for five pages of transcript (EX-2) plus the fields of an inspection report.
DEFAULT_DOCUMENT_MAX_OUTPUT_TOKENS = 16_000
# How hard the document model thinks (BR-2); spec 013 measures and tunes it.
DEFAULT_DOCUMENT_EFFORT = "low"
DOCUMENT_EFFORTS = ("low", "medium", "high", "xhigh", "max")
# Output caps of the assistant's model calls, thinking included (spec 008b QB-2, NF-18).
# With transcript chunks in the context (spec 043), adaptive thinking used up an 800-token
# step before the answer was written, so a question the documents answer came back
# not_provided.
DEFAULT_ANSWER_STEP_MAX_TOKENS = 2000
DEFAULT_ANSWER_FINAL_MAX_TOKENS = 2500
DEFAULT_ANSWER_EFFORT = "low"
# Claude Haiku 5.5 (spec 008 QB-3a), as a US cross-region inference profile.
DEFAULT_QUERY_TRANSLATION_MODEL_ID = "us.anthropic.claude-haiku-5-5"


@dataclass(frozen=True)
class Settings:
    database_url: str
    # Bedrock is called with the environment's AWS credentials (the instance role), never
    # with keys from here (NF-22).
    aws_region: str | None = None
    embedding_model_id: str = DEFAULT_EMBEDDING_MODEL_ID
    embedding_dimension: int = VECTOR_DIMENSION
    listing_service_url: str = DEFAULT_LISTING_SERVICE_URL
    # The model that reads documents (BR-1). Required by the app; no default on purpose, so
    # the model in use is always the one recorded in the environment.
    document_model_id: str | None = None
    document_max_output_tokens: int = DEFAULT_DOCUMENT_MAX_OUTPUT_TOKENS
    document_effort: str = DEFAULT_DOCUMENT_EFFORT
    # The model that answers questions on a listing (spec 008b). Unset means the document
    # model: both are Claude Sonnet 5.5, and spec 013 may tune them apart.
    answer_model_id: str | None = None
    answer_step_max_tokens: int = DEFAULT_ANSWER_STEP_MAX_TOKENS
    answer_final_max_tokens: int = DEFAULT_ANSWER_FINAL_MAX_TOKENS
    answer_effort: str = DEFAULT_ANSWER_EFFORT
    # The model that turns the assistant's search for a question not in Hebrew into Hebrew
    # (spec 008 QB-3a).
    query_translation_model_id: str = DEFAULT_QUERY_TRANSLATION_MODEL_ID
    # The model that turns a visitor's words into search filters (spec 015a). Unset means
    # the answer model.
    find_model_id: str | None = None
    # The model that writes a listing's title and description (spec 021a). Unset means the
    # document model.
    listing_text_model_id: str | None = None
    # The model that translates a question or a seller's reply (spec 040b). Unset means the
    # document model.
    translation_model_id: str | None = None
    # Tracing is off unless both keys are set (NF-29).
    langfuse_public_key: str | None = None
    langfuse_secret_key: str | None = None
    langfuse_host: str | None = None
    log_level: str = "INFO"

    def __post_init__(self) -> None:
        if self.embedding_dimension != VECTOR_DIMENSION:
            raise SettingsError(
                f"EMBEDDING_DIMENSION must be {VECTOR_DIMENSION}, the size of the "
                "chunks.embedding column; another size needs a migration"
            )
        if self.document_effort not in DOCUMENT_EFFORTS:
            raise SettingsError(f"DOCUMENT_EFFORT must be one of {', '.join(DOCUMENT_EFFORTS)}")
        if self.answer_effort not in DOCUMENT_EFFORTS:
            raise SettingsError(f"ANSWER_EFFORT must be one of {', '.join(DOCUMENT_EFFORTS)}")

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            database_url=env_str(
                "DATABASE_URL",
                "postgresql+psycopg://turbobid:turbobid@localhost:5432/turbobid",
            ),
            aws_region=env_str("AWS_REGION"),
            embedding_model_id=env_str("EMBEDDING_MODEL_ID", DEFAULT_EMBEDDING_MODEL_ID),
            embedding_dimension=env_int("EMBEDDING_DIMENSION", VECTOR_DIMENSION),
            listing_service_url=env_str("LISTING_SERVICE_URL", DEFAULT_LISTING_SERVICE_URL),
            document_model_id=env_str("DOCUMENT_MODEL_ID"),
            document_max_output_tokens=env_int(
                "DOCUMENT_MAX_OUTPUT_TOKENS", DEFAULT_DOCUMENT_MAX_OUTPUT_TOKENS
            ),
            document_effort=env_str("DOCUMENT_EFFORT", DEFAULT_DOCUMENT_EFFORT),
            answer_model_id=env_str("ANSWER_MODEL_ID"),
            answer_step_max_tokens=env_int(
                "ANSWER_STEP_MAX_TOKENS", DEFAULT_ANSWER_STEP_MAX_TOKENS
            ),
            answer_final_max_tokens=env_int(
                "ANSWER_FINAL_MAX_TOKENS", DEFAULT_ANSWER_FINAL_MAX_TOKENS
            ),
            answer_effort=env_str("ANSWER_EFFORT", DEFAULT_ANSWER_EFFORT),
            query_translation_model_id=env_str(
                "QUERY_TRANSLATION_MODEL_ID", DEFAULT_QUERY_TRANSLATION_MODEL_ID
            ),
            find_model_id=env_str("FIND_MODEL_ID"),
            listing_text_model_id=env_str("LISTING_TEXT_MODEL_ID"),
            translation_model_id=env_str("TRANSLATION_MODEL_ID"),
            langfuse_public_key=env_str("LANGFUSE_PUBLIC_KEY"),
            langfuse_secret_key=env_str("LANGFUSE_SECRET_KEY"),
            langfuse_host=env_str("LANGFUSE_HOST"),
            log_level=env_str("LOG_LEVEL", "INFO"),
        )


def required(value: str | None, name: str) -> str:
    """The value of a setting that this entry point cannot run without."""
    if not value:
        raise SettingsError(f"{name} is required")
    return value
