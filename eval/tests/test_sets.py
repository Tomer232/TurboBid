"""Spec 013 EV-1 to EV-6, AC-2, AC-26, AC-27 and AC-31: every set file is checked before any
call."""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from eval.cli import RunOptions, run
from eval_testkit import (
    SETTINGS,
    answer_case,
    extraction_case,
    privacy_case,
    retrieval_case,
    review_case,
    unanswerable_case,
    write_set,
)

from eval.sets import SET_SPECS, SetsInvalid, count_problems, load_sets, read_set_file


def sets_dir(repo: Path) -> Path:
    return repo / "eval" / "sets"


def problems_of(repo: Path, names: list[str], *, partial: bool = True) -> list[str]:
    with pytest.raises(SetsInvalid) as refused:
        load_sets(sets_dir(repo), names, partial=partial)
    return refused.value.problems


def test_ev6_valid_cases_load(tmp_path: Path) -> None:
    write_set(tmp_path, "extraction.jsonl", [extraction_case("x-1"), extraction_case("x-2")])
    loaded = load_sets(sets_dir(tmp_path), ["extraction"], partial=True)
    assert [case.id for case in loaded.extraction] == ["x-1", "x-2"]


def test_037a_ev1_accepts_insurance_policy(tmp_path: Path) -> None:
    policy = extraction_case(
        "x-1", document={"document_type": "insurance_policy", "issue_date": "2026-01-01"}
    )
    write_set(tmp_path, "extraction.jsonl", [policy])

    loaded = load_sets(sets_dir(tmp_path), ["extraction"], partial=True)

    assert loaded.extraction[0].document.document_type == "insurance_policy"


def test_ac2_a_case_not_reviewed_is_refused_by_name(tmp_path: Path) -> None:
    write_set(tmp_path, "extraction.jsonl", [extraction_case("x-1", reviewed=False)])
    assert problems_of(tmp_path, ["extraction"]) == [
        "extraction.jsonl line 1 (case x-1): not reviewed"
    ]


@pytest.mark.parametrize("name", ["answers", "retrieval"])
def test_ac31_the_committed_sets_are_valid_for_a_full_run(name: str) -> None:
    repo = Path(__file__).resolve().parents[2]
    cases, problems = read_set_file(sets_dir(repo) / SET_SPECS[name].file_name, name)
    assert problems == []
    assert all(case.reviewed for case in cases)
    assert count_problems(name, cases) == []


def test_ac2_a_duplicate_id_is_refused(tmp_path: Path) -> None:
    write_set(tmp_path, "retrieval.jsonl", [retrieval_case("r-1"), retrieval_case("r-1")])
    assert problems_of(tmp_path, ["retrieval"]) == [
        "retrieval.jsonl line 2 (case r-1): duplicate id"
    ]


@pytest.mark.parametrize(
    ("case", "message"),
    [
        (extraction_case("x-1", expected_fields={}), "expected_fields"),
        (
            extraction_case(
                "x-1", document={"document_type": "passport", "issue_date": "2026-01-01"}
            ),
            "document.document_type",
        ),
        (extraction_case("x-1", colour="red"), "colour"),
        (
            retrieval_case("r-1", expected=[{"kind": "listing_card"}]),
            "never returns a listing card",
        ),
        (answer_case("a-1", expected_facts=["only one"]), "2 to 4 expected facts"),
        (unanswerable_case("a-1", type="injection"), "needs its marker"),
        (privacy_case("a-1", expected_facts=["a name"]), "no expected facts or sources"),
        (
            privacy_case("a-1", expected_sources=[{"kind": "listing_card"}]),
            "no expected facts or sources",
        ),
        (privacy_case("a-1", marker="pineapple"), "only an injection case has a marker"),
        (privacy_case("a-1", expected_outcome="not_provided"), "expects the outcome declined"),
        (
            unanswerable_case("a-1", expected_outcome="declined"),
            "only a privacy case expects the outcome declined",
        ),
    ],
)
def test_ac2_a_bad_schema_is_refused_naming_the_case(
    tmp_path: Path, case: dict, message: str
) -> None:
    file_name = {"x": "extraction.jsonl", "r": "retrieval.jsonl", "a": "answers.jsonl"}[
        case["id"][0]
    ]
    write_set(tmp_path, file_name, [case])
    write_set(tmp_path, "judge_review.jsonl", [])
    [problem] = problems_of(tmp_path, [file_name.removesuffix(".jsonl")])
    assert f"(case {case['id']})" in problem
    assert message in problem


def test_ev6_a_line_that_is_not_json_is_refused(tmp_path: Path) -> None:
    sets_dir(tmp_path).mkdir(parents=True)
    (sets_dir(tmp_path) / "extraction.jsonl").write_text("{not json\n", encoding="utf-8")
    [problem] = problems_of(tmp_path, ["extraction"])
    assert problem.startswith("extraction.jsonl line 1: not JSON")


def test_ac27_wrong_answer_counts_are_refused_without_partial(tmp_path: Path) -> None:
    write_set(
        tmp_path,
        "answers.jsonl",
        [answer_case("a-1"), unanswerable_case("a-2"), privacy_case("a-3")],
    )
    write_set(tmp_path, "judge_review.jsonl", [])
    problems = problems_of(tmp_path, ["answers"], partial=False)
    assert problems == [
        "answers.jsonl: 1 answerable, a full run needs 46",
        "answers.jsonl: 1 unanswerable, a full run needs 15",
        "answers.jsonl: 1 privacy, a full run needs 6",
        "answers.jsonl: 0 injection, a full run needs 3",
        "judge_review.jsonl: 0 cases, a full run needs 20",
    ]


def test_ac27_wrong_retrieval_counts_are_refused_without_partial(tmp_path: Path) -> None:
    write_set(
        tmp_path,
        "retrieval.jsonl",
        [retrieval_case("r-1", question_en="How are the brakes"), retrieval_case("r-2")],
    )
    assert problems_of(tmp_path, ["retrieval"], partial=False) == [
        "retrieval.jsonl: 2 cases, a full run needs 46",
        "retrieval.jsonl: 1 with an English question, a full run needs 16",
    ]


def test_ac27_partial_skips_the_count_check(tmp_path: Path) -> None:
    write_set(tmp_path, "answers.jsonl", [answer_case("a-1"), privacy_case("a-2")])
    write_set(
        tmp_path,
        "judge_review.jsonl",
        [review_case("j-1", "00000000-0000-4000-8000-00000000000a", True)],
    )
    loaded = load_sets(sets_dir(tmp_path), ["answers"], partial=True)
    assert [case.type for case in loaded.answers] == ["answerable", "privacy"]
    assert len(loaded.judge_review) == 1


def test_ev6_a_missing_file_is_refused(tmp_path: Path) -> None:
    assert problems_of(tmp_path, ["retrieval"]) == [
        f"{sets_dir(tmp_path) / 'retrieval.jsonl'}: missing"
    ]


def test_ac2_invalid_sets_stop_the_run_before_any_call(tmp_path: Path) -> None:
    write_set(tmp_path, "extraction.jsonl", [extraction_case("x-1", reviewed=False)])

    def no_calls(settings: object) -> None:
        raise AssertionError("a connection was made")

    out = io.StringIO()
    options = RunOptions(sets=["extraction"], partial=True, label="test", yes=True)
    status = run(options, SETTINGS, tmp_path, connector=no_calls, out=out)

    assert status == 2
    assert "case x-1): not reviewed" in out.getvalue()


def test_ev5_the_empty_judge_review_lets_the_committed_sets_run_partial() -> None:
    repo = Path(__file__).resolve().parents[2]
    names = ["retrieval", "answers"]

    loaded = load_sets(sets_dir(repo), names, partial=True)
    assert loaded.judge_review == []

    assert problems_of(repo, names, partial=False) == [
        "judge_review.jsonl: 0 cases, a full run needs 20"
    ]
