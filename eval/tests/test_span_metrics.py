"""050.3 / R-7, R-8, EV-9: page and span recall on offline responses."""

from datetime import date
from typing import Any

import pytest
from eval.runner import first_expected_rank
from eval.sources import DocumentIdentity
from eval.span_metrics import ExpectedSpan, SpanRanks, SpanRecall, recall_at_five, span_ranks

from eval.sets import DocumentSource

DATE = date(2026, 1, 1)
DOCS = {"invoice": DocumentIdentity("garage_invoice", DATE)}
PAGE = DocumentSource(kind="document", document_type="garage_invoice", issue_date=DATE, page=1)
FACT = ExpectedSpan(PAGE, "Brake pads replaced")


def hit(text: str, page: int = 1) -> dict[str, Any]:
    return {"kind": "transcript", "document_id": "invoice", "page": page, "text": text}


@pytest.mark.parametrize(
    ("span", "piece"),
    [("Brake pads replaced", "BRAKE  pads\nreplaced."), ("הוחלפו רפידות", "הוחלפו\nרפידות בלמים")],
)
def test_page_and_span_have_independent_first_ranks(span: str, piece: str) -> None:
    hits = [
        hit(piece, 2),
        dict(hit("terms"), embedded_text=span),
        dict(hit(piece), document_id="unknown"),
        hit("more terms"),
        dict(hit(piece), kind="document"),
    ]
    ranks = span_ranks([ExpectedSpan(PAGE, span)], hits, DOCS)
    assert ranks.page == first_expected_rank([PAGE], hits, DOCS) == 2
    assert ranks.span == 5


def test_span_must_belong_to_its_own_source_in_a_single_piece() -> None:
    other = PAGE.model_copy(update={"page": 2})
    labels = [FACT, ExpectedSpan(other, "Clutch replaced")]
    hits = [hit("Clutch replaced"), hit(FACT.text, 2), hit("Brake pads"), hit("replaced")]
    assert span_ranks(labels, hits, DOCS) == SpanRanks(1, None)


@pytest.mark.parametrize("wrong", ["130,000", "30,000.5", "30,0000", "30.000", "30,001"])
def test_exact_number(wrong: str) -> None:
    label = ExpectedSpan(PAGE, "30,000")
    assert span_ranks([label], [hit(wrong), hit("30,000 km")], DOCS) == SpanRanks(1, 2)


def test_three_modes_include_misses_and_stop_at_five() -> None:
    terms, repair = hit("terms"), hit(FACT.text)
    responses = {
        "vector": [terms] * 5 + [repair],
        "fulltext": [repair],
        "fused": [terms] * 3 + [repair],
    }
    ranks = {mode: span_ranks([FACT], hits, DOCS) for mode, hits in responses.items()}
    assert ranks == {
        "vector": SpanRanks(1, None),
        "fulltext": SpanRanks(1, 1),
        "fused": SpanRanks(1, 4),
    }
    miss = span_ranks([FACT], [], DOCS)
    assert recall_at_five([ranks["vector"], miss]) == SpanRecall(2, 0.5, 0)
    assert recall_at_five([ranks["fused"], miss]) == SpanRecall(2, 0.5, 0.5)
    assert recall_at_five([]) == SpanRecall(0, None, None)


def test_no_vacuous_span_hits() -> None:
    with pytest.raises(ValueError):
        ExpectedSpan(PAGE, "  ")
    with pytest.raises(ValueError):
        span_ranks([], [hit("terms")], DOCS)
