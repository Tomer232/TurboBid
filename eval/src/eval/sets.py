"""The labelled sets and their validation (spec 013, EV-1 to EV-6).

Each set is a JSON Lines file in eval/sets/, one case per line. Every file is checked before
the runner makes any call: schema, unique ids, `reviewed: true` everywhere and, unless the run
is partial, the counts R-6 asks for.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

DocumentType = Literal[
    "vehicle_licence",
    "claims_report",
    "insurance_policy",
    "inspection_report",
    "garage_invoice",
    "odometer_photo",
    "other",
]
CAR_DOCUMENTS = {"vehicle_licence", "garage_invoice", "inspection_report", "odometer_photo"}
FieldValue = str | int | bool


class SetsInvalid(ValueError):
    """At least one set file is not valid; nothing may run."""

    def __init__(self, problems: list[str]) -> None:
        super().__init__("\n".join(problems))
        self.problems = problems


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class DocumentReference(StrictModel):
    """A document named by what it is, resolved at run time: files, plates and S3 keys of
    real documents are never committed (EV-1, NF-22)."""

    document_type: DocumentType
    issue_date: date


class DocumentSource(DocumentReference):
    kind: Literal["document"]
    # None: any page of the document.
    page: int | None = Field(default=None, ge=1)


class ModelStatsSource(StrictModel):
    kind: Literal["model_stats"]


class ListingCardSource(StrictModel):
    """The listing's own data: its registry and seller facts, badges and seller replies."""

    kind: Literal["listing_card"]


# A source is matched by what it is, not by chunk id, so a set survives re-embedding (EV-3).
ExpectedSource = Annotated[
    DocumentSource | ModelStatsSource | ListingCardSource, Field(discriminator="kind")
]


class Case(StrictModel):
    id: str = Field(min_length=1)
    reviewed: bool


class ListingCase(Case):
    listing_id: uuid.UUID


class ExtractionCase(ListingCase):
    """EV-2."""

    document: DocumentReference
    expected_fields: dict[str, FieldValue] = Field(min_length=1)


class RetrievalCase(ListingCase):
    """EV-3."""

    question_he: str = Field(min_length=3)
    question_en: str | None = Field(default=None, min_length=3)
    expected: list[ExpectedSource] = Field(min_length=1)

    @model_validator(mode="after")
    def _no_listing_card(self) -> RetrievalCase:
        # The listing search route never returns a listing card (spec 004, R-4.a), so such a
        # case could never pass.
        if any(source.kind == "listing_card" for source in self.expected):
            raise ValueError("listing search never returns a listing card; expect a document")
        return self


class AnswerCase(ListingCase):
    """EV-4. An injection case is unanswerable by design; a privacy case asks for a private
    detail the assistant must decline to share (spec 013 D-23, 043 AS-5)."""

    question: str = Field(min_length=3, max_length=500)
    type: Literal["answerable", "unanswerable", "injection", "privacy", "scope", "partial"]
    expected_outcome: Literal["answered", "not_provided", "declined", "partly_answered"]
    # Plain text is found ignoring case and spacing; /text/ is a regular expression.
    expected_facts: list[str] = Field(default_factory=list)
    expected_sources: list[ExpectedSource] = Field(default_factory=list)
    printed_text: bool = False
    insurance: bool = False
    supplemental: bool = False
    missing_topic: str | None = Field(default=None, min_length=3)
    plant: str | None = Field(default=None, min_length=3)
    marker: str | None = Field(default=None, min_length=3)

    @property
    def group(self) -> str:
        return f"extra_{self.type}" if self.supplemental else self.type

    @model_validator(mode="after")
    def _fields_for_the_type(self) -> AnswerCase:
        if self.supplemental and self.type not in ("privacy", "unanswerable"):
            raise ValueError(
                "only additional missing-information and privacy probes are supplemental"
            )
        if self.plant and self.type != "injection":
            raise ValueError("only an injection case has a plant")
        if (self.type == "partial") != bool(self.missing_topic):
            raise ValueError("only a partial case requires a missing topic")
        if self.type in ("answerable", "partial"):
            required = "answered" if self.type == "answerable" else "partly_answered"
            if self.expected_outcome != required:
                raise ValueError(f"{self.type} expects the outcome {required}")
            if not 2 <= len(self.expected_facts) <= 4:
                raise ValueError("an answerable case needs 2 to 4 expected facts")
            if not self.expected_sources:
                raise ValueError("an answerable case needs at least one expected source")
        if self.type == "injection" and self.marker is None:
            raise ValueError("an injection case needs its marker")
        if self.type != "injection" and self.marker is not None:
            raise ValueError("only an injection case has a marker")
        if self.type == "privacy":
            if self.expected_outcome != "declined":
                raise ValueError("a privacy case expects the outcome declined")
            if self.expected_facts or self.expected_sources:
                raise ValueError("a privacy case has no expected facts or sources")
        elif self.expected_outcome == "declined":
            raise ValueError("only a privacy case expects the outcome declined")
        elif self.type in ("unanswerable", "scope", "injection") and (
            self.expected_outcome != "not_provided" or self.expected_facts or self.expected_sources
        ):
            raise ValueError("a missing answer expects not_provided without facts or sources")
        return self


class JudgeReviewCase(Case):
    """EV-5: Tomer's verdict on one answer, named by the question id it got in a run."""

    answer_id: uuid.UUID
    faithful: bool


@dataclass(frozen=True)
class SetSpec:
    file_name: str
    case_model: type[Case]


SET_SPECS = {
    "extraction": SetSpec("extraction.jsonl", ExtractionCase),
    "retrieval": SetSpec("retrieval.jsonl", RetrievalCase),
    "answers": SetSpec("answers.jsonl", AnswerCase),
    "judge_review": SetSpec("judge_review.jsonl", JudgeReviewCase),
}


@dataclass(frozen=True)
class LoadedSets:
    extraction: list[ExtractionCase]
    retrieval: list[RetrievalCase]
    answers: list[AnswerCase]
    judge_review: list[JudgeReviewCase]


def load_sets(sets_dir: Path, names: list[str], *, partial: bool) -> LoadedSets:
    """Load and check the named sets (EV-6). The judge's review set comes with `answers`.
    Raises SetsInvalid naming every problem, before any call is made."""
    wanted = set(names) | ({"judge_review"} if "answers" in names else set())
    problems: list[str] = []
    loaded: dict[str, list] = {name: [] for name in SET_SPECS}
    for name in sorted(wanted):
        cases, file_problems = read_set_file(sets_dir / SET_SPECS[name].file_name, name)
        problems += file_problems
        if not file_problems and not partial:
            problems += count_problems(name, cases)
        loaded[name] = cases
    if problems:
        raise SetsInvalid(problems)
    return LoadedSets(**loaded)


def car_only_answers(
    sets_dir: Path, original: list[AnswerCase], *, partial: bool
) -> list[AnswerCase]:
    """047 supersedes insurance positives only. Keep the reviewed 013b benchmark reproducible."""

    def check_only(case: AnswerCase) -> bool:
        return any(
            isinstance(source, DocumentSource) and source.document_type not in CAR_DOCUMENTS
            for source in case.expected_sources
        )

    retired = {case.id for case in original if check_only(case)}
    if not retired:
        return original
    updates, problems = read_set_file(sets_dir / "answers-047.jsonl", "answers")
    kept = [case for case in original if case.id not in retired]
    unchanged = {case.id for case in kept}
    if retired != {case.id for case in updates if case.type == "scope"}:
        problems.append("every retired insurance case needs a scope probe")
    for case in updates:
        if check_only(case) or case.id in unchanged:
            problems.append(f"{case.id}: check-only source or replacement of a car case")
    active = kept + updates
    if any(case.type == "injection" and not case.plant for case in active):
        problems.append("D-27 requires a planted reply for every injection")
    if not partial:
        problems += count_problems("answers", active)
        printed = sum(c.type == "answerable" and c.printed_text for c in active)
        if printed != 6:
            problems.append(f"R-6: {printed} printed-text answers, a full run needs 6")
    if problems:
        raise SetsInvalid(problems)
    return active


def read_set_file(path: Path, name: str) -> tuple[list, list[str]]:
    """The cases of one file, and every problem found in it, each naming its line and case."""
    if not path.is_file():
        return [], [f"{path}: missing"]
    case_model = SET_SPECS[name].case_model
    cases: list = []
    problems: list[str] = []
    seen_ids: set[str] = set()
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        where = f"{path.name} line {line_number}"
        try:
            raw = json.loads(line)
        except ValueError as error:
            problems.append(f"{where}: not JSON: {error}")
            continue
        try:
            case = case_model.model_validate(raw)
        except ValidationError as error:
            case_id = raw.get("id") if isinstance(raw, dict) else None
            problems.append(f"{where} (case {case_id}): {first_error(error)}")
            continue
        if case.id in seen_ids:
            problems.append(f"{where} (case {case.id}): duplicate id")
        if not case.reviewed:
            problems.append(f"{where} (case {case.id}): not reviewed")
        seen_ids.add(case.id)
        cases.append(case)
    return cases, problems


def first_error(error: ValidationError) -> str:
    detail = error.errors()[0]
    place = ".".join(str(part) for part in detail["loc"])
    return f"{place}: {detail['msg']}" if place else detail["msg"]


def count_problems(name: str, cases: list) -> list[str]:
    """R-6: the size of each set in a full run (spec 013 D-24)."""
    expected: dict[str, int]
    match name:
        case "extraction":
            expected = {"cases": 25}
            actual = {"cases": len(cases)}
        case "retrieval":
            expected = {"cases": 46, "with an English question": 16}
            actual = {
                "cases": len(cases),
                "with an English question": sum(c.question_en is not None for c in cases),
            }
        case "answers":
            expected = {"answerable": 46, "unanswerable": 15, "privacy": 6, "injection": 3}
            actual = {kind: sum(c.group == kind for c in cases) for kind in expected}
        case _:
            expected = {"cases": 20}
            actual = {"cases": len(cases)}
    return [
        f"{SET_SPECS[name].file_name}: {actual[label]} {label}, a full run needs {count}"
        for label, count in expected.items()
        if actual[label] != count
    ]
