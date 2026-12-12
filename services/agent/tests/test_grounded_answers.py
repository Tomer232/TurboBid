"""Grounded answers: spec 050 package 4, through `POST /internal/v1/answers`.

The listings are the two live Kias as their registry facts describe them: the 2018 Niro EX
(fuel `petrol`, drive technology `hybrid`) and the Niro PHEV (fuel `hybrid_petrol`, drive
technology `plug_in_hybrid`). Bedrock is a scripted fake (NF-34); no test calls a model.
"""

from __future__ import annotations

import uuid
from typing import Any

import agent.assistant
import pytest
from test_answers import ask, call, partly, question_body, sentence, tool_results_sent

AS_OF = "2026-12-01"
REGULAR_HYBRID = "a regular hybrid, not a plug-in, and not charged from a socket"
PLUG_IN = "a plug-in hybrid charged from a socket"


def registry_fact(name: str, value: str | int) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "source": "registry",
        "name": name,
        "value": value,
        "as_of": AS_OF,
    }


def kia(drive_technology: str, fuel: str) -> dict[str, dict[str, Any]]:
    return {
        "make": registry_fact("make", "קיה"),
        "commercial_name": registry_fact("commercial_name", "NIRO"),
        "year": registry_fact("year", 2018),
        "fuel": registry_fact("fuel", fuel),
        "drive": registry_fact("drive_technology", drive_technology),
    }


NIRO_EX = kia("hybrid", "petrol")
NIRO_PHEV = kia("plug_in_hybrid", "hybrid_petrol")


def source_id(fact: dict[str, Any]) -> str:
    return f"fact:{fact['id']}"


def answer(*sentences: dict[str, Any]) -> dict[str, Any]:
    return {
        "outcome": "answer",
        "sentences": list(sentences),
        "suggested_document_type": None,
        "unanswered_note": None,
    }


def body(car: dict[str, dict[str, Any]], text: str, language: str, **overrides: Any):
    return question_body(
        uuid.uuid4(),
        text=text,
        language=language,
        facts=list(car.values()),
        statements=[],
        **overrides,
    )


# ---------- plug-in hybrid against a regular hybrid ----------


@pytest.mark.parametrize(
    ("language", "question", "reply"),
    [
        ("en", "Is it a plug-in hybrid?", "No. It is a regular hybrid, not a plug-in."),
        (
            "he",
            "האם זה היברידי נטען (פלאג-אין)?",
            "לא. זה היברידי רגיל, לא פלאג-אין, והוא לא נטען משקע.",
        ),
    ],
)
def test_050_regular_hybrid_is_answered_as_not_plug_in(
    client, bedrock, language: str, question: str, reply: str
) -> None:
    """Positive control on the Niro EX: the meaning of `hybrid` is quotable in the fact, so the
    answer that it does not plug in stands, in either language, quoting the English source."""
    bedrock.replies = [
        call("get_facts"),
        answer(sentence(reply, (source_id(NIRO_EX["drive"]), REGULAR_HYBRID))),
    ]

    result = ask(client, body(NIRO_EX, question, language))

    assert result["outcome"] == "answered"
    (only,) = result["sentences"]
    assert only["text"] == reply
    assert [c["quote"] for c in only["citations"]] == [REGULAR_HYBRID]
    assert PLUG_IN not in tool_results_sent(bedrock, 1)
    assert len(bedrock.message_calls) == 2  # no judge or second-opinion call


@pytest.mark.parametrize(
    ("language", "question", "reply"),
    [
        (
            "en",
            "Does it charge from a socket?",
            "Yes. It is a plug-in hybrid charged from a socket.",
        ),
        ("he", "האם הרכב נטען משקע?", "כן. זה היברידי נטען (פלאג-אין) שנטען משקע."),
    ],
)
def test_050_plug_in_hybrid_is_answered_as_charging(
    client, bedrock, language: str, question: str, reply: str
) -> None:
    """Positive control on the Niro PHEV, cited to `drive_technology`, not to the fuel."""
    bedrock.replies = [
        call("get_facts"),
        answer(sentence(reply, (source_id(NIRO_PHEV["drive"]), PLUG_IN))),
    ]

    result = ask(client, body(NIRO_PHEV, question, language))

    assert result["outcome"] == "answered"
    (only,) = result["sentences"]
    assert [c["source_id"] for c in only["citations"]] == [source_id(NIRO_PHEV["drive"])]


@pytest.mark.parametrize("language", ["en", "he"])
def test_050_a_regular_hybrid_cannot_be_called_a_plug_in(client, bedrock, language: str) -> None:
    """Negative control on the Niro EX: the plug-in meaning is not in its sources, so a
    sentence quoting it is backed by nothing and the outcome is `not_provided`."""
    bedrock.replies = [
        call("get_facts"),
        answer(sentence("It is a plug-in hybrid.", (source_id(NIRO_EX["drive"]), PLUG_IN))),
    ]

    result = ask(client, body(NIRO_EX, "Is it a plug-in?", language))

    assert result["outcome"] == "not_provided"
    assert result["sentences"] == []


def test_050_prompt_answers_plugging_in_from_drive_technology_only() -> None:
    prompt = agent.assistant.SYSTEM_PROMPT
    assert "Whether the car plugs in is answered only from the `drive_technology` fact" in prompt
    assert "A fuel such as `hybrid_petrol` alone does not say whether the car plugs in." in prompt


# ---------- conflicting numbers and dates ----------

SELLER_MILEAGE = {
    "id": str(uuid.uuid4()),
    "source": "seller",
    "name": "mileage",
    "value": 98000,
    "as_of": AS_OF,
}
INSPECTION_ID = str(uuid.uuid4())
ODOMETER = {
    "id": str(uuid.uuid4()),
    "source": "document",
    "name": "odometer",
    "value": 123456,
    "as_of": "2026-03-01",
    "document_id": INSPECTION_ID,
    "document_type": "inspection_report",
    "quote": "Odometer: 123456 km",
    "page": 2,
}
TEST_VALID = registry_fact("test_valid_until", "2027-03-01")
MILEAGE_CAR = {**NIRO_EX, "mileage": SELLER_MILEAGE, "odometer": ODOMETER, "test": TEST_VALID}


@pytest.mark.parametrize(
    ("language", "seller_sentence", "document_sentence"),
    [
        (
            "en",
            "The seller states the mileage is 98,000 km.",
            "The inspection report of 1 March 2026 reads 123,456 km.",
        ),
        (
            "he",
            "לפי המוכר, הקילומטראז' הוא 98,000 ק״מ.",
            "בדוח הבדיקה מ-1 במרץ 2026 נרשמו 123,456 ק״מ.",
        ),
    ],
)
def test_050_conflicting_values_both_stand_each_with_its_source(
    client, bedrock, language: str, seller_sentence: str, document_sentence: str
) -> None:
    """Positive control: the seller's claim and the document's reading disagree; each is
    given with its own source, and both stand."""
    bedrock.replies = [
        call("get_facts"),
        answer(
            sentence(seller_sentence, (source_id(SELLER_MILEAGE), "mileage: 98000")),
            sentence(document_sentence, (source_id(ODOMETER), "odometer: 123456")),
        ),
    ]

    result = ask(client, body(MILEAGE_CAR, "What is the mileage?", language))

    assert result["outcome"] == "answered"
    assert [s["text"] for s in result["sentences"]] == [seller_sentence, document_sentence]
    seller_citation = result["sentences"][0]["citations"][0]
    assert seller_citation["source_id"] == source_id(SELLER_MILEAGE)
    assert "Stated by the seller" in tool_results_sent(bedrock, 1)


@pytest.mark.parametrize(
    ("language", "wrong"),
    [
        ("en", "The inspection report confirms 98,000 km."),
        ("he", "דוח הבדיקה מאשר 98,000 ק״מ."),
    ],
)
def test_050_a_seller_number_cited_to_the_document_falls_and_the_seller_is_asked(
    client, bedrock, language: str, wrong: str
) -> None:
    """Negative control: the model presents the seller's figure as the document's. The quote
    is real but the number is not in it, so the sentence falls; the backed sentence stays and
    the outcome is `partly_answered`, with the seller asked for the rest."""
    bedrock.replies = [
        call("get_facts"),
        call("ask_seller", document_type="odometer_photo"),
        answer(
            sentence("The seller states 98,000 km.", (source_id(SELLER_MILEAGE), "mileage: 98000")),
            sentence(wrong, (source_id(ODOMETER), "Odometer: 123456 km")),
        ),
    ]

    result = ask(client, body(MILEAGE_CAR, "Is the mileage verified?", language))

    assert result["outcome"] == "partly_answered"
    assert [s["text"] for s in result["sentences"]] == ["The seller states 98,000 km."]
    assert result["suggested_document_type"] == "odometer_photo"
    assert result.get("unanswered_note") is None


@pytest.mark.parametrize(
    ("language", "wrong_date"),
    [
        ("en", "The licence is valid until 1 April 2027, the test validity date."),
        ("he", "הרישיון בתוקף עד 1 באפריל 2027, מועד תוקף הטסט."),
    ],
)
def test_050_a_wrong_date_alone_leaves_nothing_to_show(
    client, bedrock, language: str, wrong_date: str
) -> None:
    bedrock.replies = [
        call("get_facts"),
        answer(sentence(wrong_date, (source_id(TEST_VALID), "test_valid_until: 2027-03-01"))),
    ]

    result = ask(client, body(MILEAGE_CAR, "Until when is the licence valid?", language))

    assert result["outcome"] == "not_provided"
    assert result["sentences"] == []


def test_050_a_partial_answer_keeps_its_note_when_a_number_falls(client, bedrock) -> None:
    """The model already answered in part: its note on the missing portion is kept."""
    note = "The service history is not in the documents."
    bedrock.replies = [
        call("get_facts"),
        partly(
            sentence("The car has 2 owners.", (source_id(ODOMETER), "odometer: 123456")),
            sentence(
                "The inspection report reads 123,456 km.", (source_id(ODOMETER), "odometer: 123456")
            ),
            note=note,
            suggested="garage_invoice",
        ),
    ]

    result = ask(client, body(MILEAGE_CAR, "Mileage and service history?", "en"))

    assert result["outcome"] == "partly_answered"
    assert [s["text"] for s in result["sentences"]] == ["The inspection report reads 123,456 km."]
    assert result["unanswered_note"] == note
    assert result["suggested_document_type"] == "garage_invoice"


# ---------- what the prompt tells the model ----------


def test_050_prompt_rules_for_grounded_answers() -> None:
    """Seller claims against verified facts, conflicting values, missing evidence, unsupported
    conclusions and numbers, each stated in the answer prompt."""
    prompt = agent.assistant.SYSTEM_PROMPT
    for rule in (
        "are the seller's claims, not checked facts",
        "When sources give different values for the same thing",
        "do not choose one, merge them or explain the difference",
        "A missing fact or a search that finds nothing shows only that the listing's evidence "
        "does not say",
        "or that a record is clean, because nothing was found",
        "evidence for the period it names, and only that period",
        "Do not draw a conclusion the sources do not state",
        "A sentence whose number, date or month is not in the sources it cites is removed.",
        "Give the source's value, not a number from the question.",
    ):
        assert rule in prompt, rule
