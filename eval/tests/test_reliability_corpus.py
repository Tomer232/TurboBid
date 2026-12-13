"""056E: the paired Hebrew and English reliability corpus (`eval/reliability/cases.jsonl`).

Each row names the audience action's route, the fixture it runs on, the surfaces it covers,
what it allows and prohibits, its side effects and what another owner still has to prove.
The agent tests replay the answer rows against scripted models; the integrated M5 run and an
approved live E14 run use the same phrasings.
"""

import json
import re
from pathlib import Path
from typing import Literal

import pytest
from pydantic import BaseModel, ConfigDict, Field

CORPUS = Path(__file__).resolve().parents[1] / "reliability" / "cases.jsonl"
HEBREW = re.compile("[א-ת]")
LATIN = re.compile("[A-Za-z]")
# Plates and long identifiers stay out of Git (repo data rule); amounts like 200,000 are fine.
IDENTIFIER = re.compile(r"(?<![\d,])\d{7,}(?![\d,])|\b[A-HJ-NPR-Z0-9]{17}\b")

Route = Literal["answer", "find", "answer+auction_deterministic", "answer+find", "find+sell_fields"]
SurfaceStatus = Literal["agent_contract", "unsupported_until_demo_d"]


class Phrasings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    en: list[str] = Field(min_length=2)
    he: list[str] = Field(min_length=2)


class Surfaces(BaseModel):
    model_config = ConfigDict(extra="forbid")
    signed: SurfaceStatus
    guest: SurfaceStatus


class ReliabilityCase(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^E(?:[1-9]|1[0-2]|16)(?:-[a-z-]+)?$")
    route: Route
    fixture: str
    surfaces: Surfaces
    phrasings: Phrasings
    expected: str
    allowed_evidence: list[str]
    prohibited: list[str] = Field(min_length=1)
    side_effects: str
    downstream: list[str]


def corpus() -> list[ReliabilityCase]:
    lines = CORPUS.read_text(encoding="utf-8").splitlines()
    return [ReliabilityCase.model_validate_json(line) for line in lines]


def test_every_row_e1_to_e12_and_e16_is_present_once() -> None:
    cases = corpus()
    ids = [case.id for case in cases]
    assert len(ids) == len(set(ids))
    rows = {case_id.split("-")[0] for case_id in ids}
    assert rows == {f"E{n}" for n in (*range(1, 13), 16)}


def test_each_language_is_written_in_its_own_script() -> None:
    for case in corpus():
        worded = [q for q in case.phrasings.he if any(ch.isalpha() for ch in q)]
        assert all(HEBREW.search(q) for q in worded), case.id
        assert not any(HEBREW.search(q) for q in case.phrasings.en), case.id


def test_short_mixed_script_and_emoji_inputs_are_covered() -> None:
    questions = [q for case in corpus() for q in (*case.phrasings.en, *case.phrasings.he)]
    assert any(len(q.split()) <= 2 for q in questions)
    assert any(HEBREW.search(q) and LATIN.search(q) for q in questions)
    assert any(not q.isascii() and not HEBREW.search(q) for q in questions)
    assert any(len(q) > 400 for q in questions)


def test_e16_rows_carry_both_turns_and_both_seat_readings() -> None:
    (e16,) = [case for case in corpus() if case.id == "E16"]
    for language in ("en", "he"):
        exact, at_least = getattr(e16.phrasings, language)
        assert exact.count("\n") == at_least.count("\n") == 1
        assert exact.split("\n")[0] == at_least.split("\n")[0]
    assert "max_seats=2" in e16.expected and "min_seats=2 only" in e16.expected


def test_e16_fun_manual_is_a_separate_two_turn_b076_row() -> None:
    (fun,) = [case for case in corpus() if case.id == "E16-fun"]
    for language in ("en", "he"):
        assert all(q.count("\n") == 1 for q in getattr(fun.phrasings, language))
    assert "B076" in fun.fixture
    assert "max_seats=2" in fun.expected and "category=sports" in fun.prohibited


def test_no_row_defers_its_outcome_to_an_unrecorded_decision() -> None:
    """Outcomes cite the ADR or spec they follow (ADR 015 for E8 and E11)."""
    for case in corpus():
        assert "architect decision" not in case.model_dump_json().casefold(), case.id


def test_unsupported_guest_answers_are_marked_not_claimed() -> None:
    for case in corpus():
        if case.route.startswith("answer"):
            assert case.surfaces.guest == "unsupported_until_demo_d", case.id


@pytest.mark.parametrize("field", ["phrasings", "expected", "fixture", "prohibited"])
def test_no_plate_or_vin_is_committed(field: str) -> None:
    for line in CORPUS.read_text(encoding="utf-8").splitlines():
        value = json.dumps(json.loads(line)[field], ensure_ascii=False)
        assert not IDENTIFIER.search(value), (field, value)
