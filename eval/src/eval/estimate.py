"""The model calls a run will make and what they cost, printed before any call (EV-7).

A large batch of Bedrock calls needs Tomer's yes (CLAUDE.md), so this is an upper estimate
from typical token counts, not a bill. Langfuse holds the real cost after the run (EV-12).
"""

from __future__ import annotations

from dataclasses import dataclass

from eval.sets import LoadedSets

# On-demand prices in US dollars per million tokens, from the Amazon Bedrock pricing page
# (aws.amazon.com/bedrock/pricing, us-east-1): Claude Sonnet's and Titan Text Embeddings V2's
# standard rates. They are assumptions of this estimate, not settings: check them there before
# a paid run.
CLAUDE_SONNET_INPUT_PER_MILLION = 3.00
CLAUDE_SONNET_OUTPUT_PER_MILLION = 15.00
TITAN_EMBED_V2_INPUT_PER_MILLION = 0.02
# The judge's model is not named yet (NF-19); this is a GPT-class price on Bedrock.
JUDGE_INPUT_PER_MILLION = 0.15
JUDGE_OUTPUT_PER_MILLION = 0.60


@dataclass(frozen=True)
class CallProfile:
    """Typical tokens of one call of a kind."""

    input_tokens: int
    output_tokens: int
    input_per_million: float
    output_per_million: float = 0.0

    @property
    def cost_usd(self) -> float:
        return (
            self.input_tokens * self.input_per_million
            + self.output_tokens * self.output_per_million
        ) / 1_000_000


# A document read is two Sonnet calls (spec 013, section 3) over a few pages.
DOCUMENT_READ_CALL = CallProfile(
    8_000, 3_000, CLAUDE_SONNET_INPUT_PER_MILLION, CLAUDE_SONNET_OUTPUT_PER_MILLION
)
DOCUMENT_READ_CALLS = 2
# One embedding per vector and fused search; a full-text search makes no model call.
EMBEDDING_CALL = CallProfile(50, 0, TITAN_EMBED_V2_INPUT_PER_MILLION)
EMBEDDED_MODES_PER_QUESTION = 2
# The assistant takes at most three model steps per question (008b) and embeds the question.
ANSWER_STEP_CALL = CallProfile(
    6_000, 800, CLAUDE_SONNET_INPUT_PER_MILLION, CLAUDE_SONNET_OUTPUT_PER_MILLION
)
ANSWER_STEP_CALLS = 3
JUDGE_CALL = CallProfile(2_000, 300, JUDGE_INPUT_PER_MILLION, JUDGE_OUTPUT_PER_MILLION)


@dataclass(frozen=True)
class Estimate:
    calls: int
    cost_usd: float
    lines: list[str]


def estimate_run(sets: LoadedSets, names: list[str], *, judge: bool) -> Estimate:
    """Calls and cost per set, assuming every answer case is answered and judged."""
    rows: list[tuple[str, int, float]] = []
    if "extraction" in names:
        reads = len(sets.extraction) * DOCUMENT_READ_CALLS
        rows.append(("extraction: document reads", reads, reads * DOCUMENT_READ_CALL.cost_usd))
    if "retrieval" in names:
        questions = sum(1 + (case.question_en is not None) for case in sets.retrieval)
        embeddings = questions * EMBEDDED_MODES_PER_QUESTION
        rows.append(("retrieval: embeddings", embeddings, embeddings * EMBEDDING_CALL.cost_usd))
    if "answers" in names:
        steps = len(sets.answers) * ANSWER_STEP_CALLS
        rows.append(("answers: assistant steps", steps, steps * ANSWER_STEP_CALL.cost_usd))
        embeddings = len(sets.answers)
        rows.append(("answers: embeddings", embeddings, embeddings * EMBEDDING_CALL.cost_usd))
        if judge:
            judged = len(sets.answers)
            rows.append(("answers: judge calls", judged, judged * JUDGE_CALL.cost_usd))
    return Estimate(
        calls=sum(calls for _, calls, _ in rows),
        cost_usd=sum(cost for _, _, cost in rows),
        lines=[f"{label}: {calls} calls, about ${cost:.2f}" for label, calls, cost in rows],
    )
