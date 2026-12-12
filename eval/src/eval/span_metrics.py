"""050.3 / EV-9: score guarded retrieval responses offline, without storing their text."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from eval.metrics import recall
from eval.sets import ExpectedSource
from eval.sources import DocumentsById, source_matches, source_of_hit


@dataclass(frozen=True)
class ExpectedSpan:
    source: ExpectedSource
    text: str

    def __post_init__(self) -> None:
        if not self.text.strip():
            raise ValueError("An expected span cannot be empty")


@dataclass(frozen=True)
class SpanRanks:
    page: int | None
    span: int | None


def _contains_span(text: str, span: str) -> bool:
    """Literal words, ignoring case and whitespace. Keep punctuation and numeric boundaries."""
    needle = " ".join(span.casefold().split())
    haystack = " ".join(text.casefold().split())
    left = r"(?<!\w)" if needle[0].isalnum() else ""
    right = r"(?!\w)" if needle[-1].isalnum() else ""
    if needle[0].isdigit():
        left += r"(?<!\d[.,])"
    if needle[-1].isdigit():
        right += r"(?![.,]\d)"
    return re.search(left + re.escape(needle) + right, haystack) is not None


def span_ranks(
    expected: Sequence[ExpectedSpan],
    hits: Sequence[dict[str, Any]],
    documents: DocumentsById,
) -> SpanRanks:
    """First matching page and first matching source/span pair in one mode's top five.

    Only the returned piece can support a quote. Its embedding prefix and other chunks
    from the same page supply no evidence for the span.
    """
    if not expected:
        raise ValueError("At least one labelled span is required")
    page = None
    for rank, hit in enumerate(hits[:5], 1):
        source = source_of_hit(hit, documents)
        for label in expected:
            if source_matches(label.source, source):
                page = page or rank
                if _contains_span(hit["text"], label.text):
                    return SpanRanks(page, rank)
    return SpanRanks(page, None)


@dataclass(frozen=True)
class SpanRecall:
    cases: int
    page_recall: float | None
    span_recall: float | None


def recall_at_five(rows: Sequence[SpanRanks]) -> SpanRecall:
    """Summarize one mode and language, including empty responses as misses."""
    return SpanRecall(
        len(rows),
        recall([row.page is not None for row in rows]),
        recall([row.span is not None for row in rows]),
    )
