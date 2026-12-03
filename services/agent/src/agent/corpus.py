"""The model the corpus is embedded with (R-3.b): one row in agent.corpus_embedding."""

from __future__ import annotations

from sqlalchemy import func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from agent.bedrock import EmbeddingModel
from agent.models import CorpusEmbedding


def check_corpus_model(db: Session, configured: EmbeddingModel) -> None:
    """Refuse with 409 when the corpus was embedded with another model or dimension: its
    vectors and the configured model's vectors cannot be compared."""
    stored = db.get(CorpusEmbedding, 1)
    if stored is None:
        return
    if (stored.model_id, stored.dimension) != (configured.model_id, configured.dimension):
        raise ProblemError(
            409,
            "embedding_model_mismatch",
            f"The corpus is embedded with {stored.model_id} ({stored.dimension}); "
            f"the service is configured with {configured.model_id} ({configured.dimension}). "
            "Run the reembed command.",
        )


def record_corpus_model(db: Session, configured: EmbeddingModel) -> None:
    """Write the pair when the first chunk is stored; later calls leave it unchanged."""
    db.execute(
        insert(CorpusEmbedding)
        .values(id=1, model_id=configured.model_id, dimension=configured.dimension)
        .on_conflict_do_nothing(index_elements=["id"])
    )


def set_corpus_model(db: Session, configured: EmbeddingModel) -> None:
    """After a re-embed: the corpus now matches the configured model (R-3.c)."""
    db.execute(
        insert(CorpusEmbedding)
        .values(id=1, model_id=configured.model_id, dimension=configured.dimension)
        .on_conflict_do_update(
            index_elements=["id"],
            set_={
                "model_id": configured.model_id,
                "dimension": configured.dimension,
                "updated_at": func.now(),
            },
        )
    )
