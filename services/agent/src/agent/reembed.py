"""Re-embed the corpus with the configured model (R-3.c): `python -m agent.reembed`.

Every chunk not yet embedded with EMBEDDING_MODEL_ID is embedded and committed one at a
time, so a run that stops can be started again and skips the chunks already done. When none
is left, the stored model pair is updated and writes and searches work again (R-3.b).
"""

from __future__ import annotations

import logging
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker
from tb_common.logs import configure_logging

from agent import SERVICE_NAME
from agent.bedrock import BedrockClient, EmbeddingModel, bedrock_runtime_client
from agent.corpus import set_corpus_model
from agent.db import make_engine, make_sessionmaker
from agent.models import Chunk
from agent.settings import Settings, required
from agent.tracing import Tracer, tracer_from_settings

log = logging.getLogger("agent.reembed")


def reembed(sessions: sessionmaker[Session], bedrock: BedrockClient, tracer: Tracer) -> int:
    """Returns the number of chunks embedded by this run. `bedrock` should not trace each
    call: the run is traced once, as a summary (NF-29)."""
    model_id = bedrock.model.model_id
    observation = tracer.start("reembed", model_id=model_id, metadata={})
    embedded = input_tokens = 0
    while True:
        with sessions.begin() as db:
            chunk = db.scalar(
                select(Chunk)
                .where(Chunk.embedding_model_id != model_id)
                .order_by(Chunk.id)
                .limit(1)
            )
            if chunk is None:
                break
            embedding = bedrock.embed(chunk.embedded_text, {"chunk_id": str(chunk.id)})
            chunk.embedding = embedding.vector
            chunk.embedding_model_id = model_id
        embedded += 1
        input_tokens += embedding.input_tokens
    with sessions.begin() as db:
        set_corpus_model(db, bedrock.model)
    tracer.end(observation, input_tokens=input_tokens, metadata={"chunks": embedded})
    return embedded


def main() -> int:
    settings = Settings.from_env()
    configure_logging(SERVICE_NAME, settings.log_level)
    tracer = tracer_from_settings(settings)
    bedrock = BedrockClient(
        bedrock_runtime_client(required(settings.aws_region, "AWS_REGION")),
        Tracer(None),
        EmbeddingModel(settings.embedding_model_id, settings.embedding_dimension),
    )
    engine = make_engine(settings.database_url)
    try:
        embedded = reembed(make_sessionmaker(engine), bedrock, tracer)
    finally:
        tracer.flush()
        engine.dispose()
    log.info(
        "reembed finished", extra={"chunks": embedded, "model_id": settings.embedding_model_id}
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
