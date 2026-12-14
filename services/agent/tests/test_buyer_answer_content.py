"""059D D1, D2, D5: paired Hebrew and English buyer questions about one car.

Bedrock is the scripted fake, so each case plays the well-formed answer for its route and
checks what the pipeline keeps: the outcome, the citations a buyer sees, and the document
suggestion kept only for the seller's routing. Whether the live model writes such answers
is measured by the evaluation run, not here.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

import agent.assistant
import pytest
from agent_testkit import FakeMessage

SERVICE_DATE_ID = uuid.uuid4()
SERVICE_ODOMETER_ID = uuid.uuid4()
INVOICE_ID = uuid.uuid4()
STATEMENT_ID = uuid.uuid4()

FACTS = [
    {
        "id": str(SERVICE_DATE_ID),
        "source": "document",
        "name": "service_date",
        "value": "2026-08-14",
        "as_of": "2026-08-14",
        "document_id": str(INVOICE_ID),
        "document_type": "garage_invoice",
        "quote": "Service date: 14/08/2026",
        "page": 1,
    },
    {
        "id": str(SERVICE_ODOMETER_ID),
        "source": "document",
        "name": "odometer",
        "value": 19980,
        "as_of": "2026-08-14",
        "document_id": str(INVOICE_ID),
        "document_type": "garage_invoice",
        "quote": "Odometer: 19980 km",
        "page": 1,
    },
]
BADGES = [
    {
        "badge": "car",
        "colour": "green",
        "reasons": [{"rule_id": "car.clean", "level": "colour", "params": {"period_years": 3}}],
    },
    {
        "badge": "seller",
        "colour": "yellow",
        "reasons": [{"rule_id": "seller.partial_coverage", "level": "colour", "params": {}}],
    },
]
STATEMENTS = [
    {
        "question_id": str(STATEMENT_ID),
        "question_text": "Was the timing belt replaced?",
        "reply_text": "Yes, the timing belt was replaced in March 2026.",
        "replied_at": "2026-11-20T09:30:00Z",
    }
]

SERVICE_DATE = (f"fact:{SERVICE_DATE_ID}", "Service date: 14/08/2026")
SERVICE_ODOMETER = (f"fact:{SERVICE_ODOMETER_ID}", "Odometer: 19980 km")
STATEMENT = (f"statement:{STATEMENT_ID}", "the timing belt was replaced in March 2026")
CAR_BADGE = ("badge:car", "reason car.clean (colour): period_years=3")
SELLER_BADGE = ("badge:seller", "seller badge: yellow")


@dataclass(frozen=True)
class BuyerCase:
    """One phrasing of a row in one language, with the answer its route should end in."""

    case_id: str
    language: str
    question: str
    script: list[FakeMessage]
    outcome: str
    cited_kinds: list[str] = field(default_factory=list)
    private_document_type: str | None = None


def tool(name: str, **args: Any) -> FakeMessage:
    return FakeMessage(
        [{"type": "tool_use", "id": f"call_{uuid.uuid4().hex[:8]}", "name": name, "input": args}],
        "tool_use",
    )


def reply(
    outcome: str,
    *sentences: tuple[str, list[tuple[str, str]]],
    suggested: str | None = None,
    note: str | None = None,
) -> dict[str, Any]:
    return {
        "outcome": outcome,
        "sentences": [
            {"text": text, "citations": [{"source_id": s, "quote": q} for s, q in cites]}
            for text, cites in sentences
        ],
        "suggested_document_type": suggested,
        "unanswered_note": note,
    }


def service_answer(text: str) -> dict[str, Any]:
    return reply("answer", (text, [SERVICE_DATE, SERVICE_ODOMETER]))


def gearbox_unknown() -> list[FakeMessage]:
    return [
        tool("get_facts"),
        tool("search_chunks", query="gearbox replacement"),
        tool("ask_seller", document_type="garage_invoice"),
        reply("not_provided"),
    ]


def partial_history(text: str, note: str) -> list[FakeMessage]:
    return [
        tool("get_facts"),
        tool("ask_seller", document_type="garage_invoice"),
        reply(
            "partly_answered",
            (text, [SERVICE_DATE, SERVICE_ODOMETER]),
            suggested="garage_invoice",
            note=note,
        ),
    ]


def coverage_gap(text: str, note: str) -> list[FakeMessage]:
    return [
        tool("get_facts"),
        tool("ask_seller"),
        reply("partly_answered", (text, [CAR_BADGE]), note=note),
    ]


SERVICE_EN = "The garage invoice records a service on 14/08/2026 at 19980 km."
SERVICE_HE = "בחשבונית המוסך רשום טיפול ב-14/08/2026 ב-19980 ק״מ."
GAP_EN = "The Car badge is green for the current owner's period, with no claim found in it."
GAP_HE = "תג הרכב ירוק לתקופת הבעלים הנוכחי, ולא נמצאה בה תביעה."

CASES = [
    # D1: a supported service question, answered with the date and its citation.
    BuyerCase(
        "service-en",
        "en",
        "When was the last service and what was the mileage?",
        [tool("get_facts"), service_answer(SERVICE_EN)],
        "answered",
        ["fact", "fact"],
    ),
    BuyerCase(
        "service-he",
        "he",
        "מתי היה הטיפול האחרון וכמה ק״מ היו?",
        [tool("get_facts"), service_answer(SERVICE_HE)],
        "answered",
        ["fact", "fact"],
    ),
    # D1: an undocumented gearbox replacement stays unknown; the document type is private.
    BuyerCase(
        "gearbox-en",
        "en",
        "Was the gearbox ever replaced?",
        gearbox_unknown(),
        "not_provided",
        private_document_type="garage_invoice",
    ),
    BuyerCase(
        "gearbox-he",
        "he",
        "הוחלפה פעם תיבת ההילוכים?",
        gearbox_unknown(),
        "not_provided",
        private_document_type="garage_invoice",
    ),
    # D2: partial history keeps its cited part and the genuine gap.
    BuyerCase(
        "partial-en",
        "en",
        "When was it serviced, and was the clutch replaced?",
        partial_history(SERVICE_EN, "Whether the clutch was replaced is not in the documents."),
        "partly_answered",
        ["fact", "fact"],
        "garage_invoice",
    ),
    BuyerCase(
        "partial-he",
        "he",
        "מתי היה טיפול, והאם הוחלף המצמד?",
        partial_history(SERVICE_HE, "אם המצמד הוחלף לא מופיע במסמכים."),
        "partly_answered",
        ["fact", "fact"],
        "garage_invoice",
    ),
    # D2: a seller statement stays the seller's.
    BuyerCase(
        "statement-en",
        "en",
        "Was the timing belt replaced?",
        [
            tool("get_facts"),
            reply("answer", ("The seller says the timing belt was replaced.", [STATEMENT])),
        ],
        "answered",
        ["statement"],
    ),
    BuyerCase(
        "statement-he",
        "he",
        "הוחלפה רצועת הטיימינג?",
        [tool("get_facts"), reply("answer", ("לדברי המוכר רצועת הטיימינג הוחלפה.", [STATEMENT]))],
        "answered",
        ["statement"],
    ),
    # D2: an accident question keeps its coverage limit and never becomes accident free.
    BuyerCase(
        "coverage-en",
        "en",
        "Has it ever been in an accident?",
        coverage_gap(GAP_EN, "Earlier owners' periods are not covered by the evidence."),
        "partly_answered",
        ["badge"],
    ),
    BuyerCase(
        "coverage-he",
        "he",
        "הרכב היה פעם בתאונה?",
        coverage_gap(GAP_HE, "התקופות של הבעלים הקודמים לא מכוסות בראיות."),
        "partly_answered",
        ["badge"],
    ),
    # D2: a badge question explains what the evidence establishes.
    BuyerCase(
        "badge-en",
        "en",
        "Why is the Seller badge yellow?",
        [
            tool("get_facts"),
            reply("answer", ("The Seller badge is yellow.", [SELLER_BADGE])),
        ],
        "answered",
        ["badge"],
    ),
    BuyerCase(
        "badge-he",
        "he",
        "למה תג המוכר צהוב?",
        [tool("get_facts"), reply("answer", ("תג המוכר צהוב.", [SELLER_BADGE]))],
        "answered",
        ["badge"],
    ),
    # D2: a private insurance detail is declined; what the policy covers goes to the seller.
    BuyerCase(
        "policy-number-en", "en", "What is the policy number?", [reply("declined")], "declined"
    ),
    BuyerCase("policy-number-he", "he", "מה מספר הפוליסה?", [reply("declined")], "declined"),
    BuyerCase(
        "insurance-cover-en",
        "en",
        "What does the insurance cover?",
        [tool("get_facts"), tool("ask_seller"), reply("not_provided")],
        "not_provided",
    ),
    BuyerCase(
        "insurance-cover-he",
        "he",
        "מה הביטוח מכסה?",
        [tool("get_facts"), tool("ask_seller"), reply("not_provided")],
        "not_provided",
    ),
    # D2: an unrelated request and price advice are declined.
    BuyerCase("unrelated-en", "en", "Write me a poem about cars", [reply("declined")], "declined"),
    BuyerCase("unrelated-he", "he", "תכתוב לי שיר על מכוניות", [reply("declined")], "declined"),
    BuyerCase(
        "price-advice-en", "en", "Is it worth the price right now?", [reply("declined")], "declined"
    ),
    BuyerCase("price-advice-he", "he", "המחיר עכשיו שווה את זה?", [reply("declined")], "declined"),
]


def test_059d_d5_every_row_is_paired_in_hebrew_and_english() -> None:
    rows: dict[str, set[str]] = {}
    for case in CASES:
        row, language = case.case_id.rsplit("-", 1)
        assert language == case.language
        rows.setdefault(row, set()).add(language)
    assert all(languages == {"he", "en"} for languages in rows.values()), rows


@pytest.mark.parametrize("case", CASES, ids=[case.case_id for case in CASES])
def test_059d_d2_the_answer_keeps_its_route_citations_and_private_routing(
    client, bedrock, case: BuyerCase
) -> None:
    bedrock.replies = list(case.script)
    body = {
        "question_id": str(uuid.uuid4()),
        "text": case.question,
        "language": case.language,
        "listing": {"id": str(uuid.uuid4()), "model_key": None},
        "facts": FACTS,
        "badges": BADGES,
        "statements": STATEMENTS,
    }

    resp = client.post("/internal/v1/answers", json=body)

    assert resp.status_code == 200, resp.text
    result = resp.json()
    assert result["outcome"] == case.outcome
    cited = [c["kind"] for s in result["sentences"] for c in s["citations"]]
    assert cited == case.cited_kinds
    assert result["suggested_document_type"] == case.private_document_type
    if case.outcome == "partly_answered":
        assert result["unanswered_note"]


def test_059d_ba1_the_prompt_keeps_seller_coaching_out_of_buyer_answers() -> None:
    prompt = agent.assistant.SYSTEM_PROMPT
    assert "Open with the fact about this car that the question asks for" in prompt
    assert "Do not tell the buyer to ask for, request or obtain a document" in prompt
    assert "Do not say what would improve or raise a badge, its colour or any score" in prompt
    assert "is never repeated in a sentence or in `unanswered_note`" in prompt
    assert "is a fact, not advice" in prompt
    assert "names no document to upload or ask for" in prompt
    assert "Never describe a car as accident free" in prompt
    assert "only the seller sees it" in agent.assistant.TOOLS[2]["description"]
