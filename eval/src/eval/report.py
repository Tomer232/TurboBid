"""The run's outputs (EV-13): every case in eval/results/<date>-<commit>-<label>.json, and for
a final run docs/evaluation.md. Both are committed by hand in a PR."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from eval.runner import SEARCH_MODES, CaseResult


@dataclass(frozen=True)
class RunInfo:
    date: str
    commit: str
    label: str
    partial: bool
    sets: list[str]
    embedding_model_id: str | None
    product_model_id: str | None
    judge_model_id: str | None
    judge_backup_model_ids: list[str]
    registry_data_dates: list[str]
    langfuse: bool

    @property
    def final(self) -> bool:
        """Only a full, non-partial run of every set with the judge becomes the report."""
        return (
            not self.partial
            and set(self.sets) == {"extraction", "retrieval", "answers"}
            and self.judge_model_id is not None
        )


def results_path(results_dir: Path, info: RunInfo) -> Path:
    label = f"{info.label}-partial" if info.partial else info.label
    return results_dir / f"{info.date}-{info.commit}-{label}.json"


def write_results(
    path: Path, info: RunInfo, summary: dict[str, Any], results: list[CaseResult]
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    document = {
        "run": {**asdict(info), "final": info.final},
        "summary": summary,
        "cases": [asdict(result) for result in results],
    }
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def earlier_judge_verdicts(results_dir: Path) -> dict[str, bool]:
    """Judge verdicts by question id from every results file already written, so a review of
    an earlier run's answers can be compared with the judge (EV-5)."""
    verdicts: dict[str, bool] = {}
    for path in sorted(results_dir.glob("*.json")):
        for case in json.loads(path.read_text(encoding="utf-8")).get("cases", []):
            judge = case.get("judge") or {}
            question_id = case.get("details", {}).get("question_id")
            if question_id and "faithful" in judge:
                verdicts[str(question_id)] = judge["faithful"]
    return verdicts


def render_report(
    info: RunInfo, summary: dict[str, Any], results: list[CaseResult], results_file: str
) -> str:
    """docs/evaluation.md: every section EV-13 lists."""
    lines = [
        "# Evaluation",
        "",
        f"Written by `python -m eval run` on {info.date}, commit `{info.commit}`. "
        f"Every case is in `{results_file}`.",
        "Two runs on the same commit may differ slightly: the models are not deterministic.",
        "",
        "| Setting | Value |",
        "|---|---|",
        f"| Embedding model | `{info.embedding_model_id}` |",
        f"| Product model | `{info.product_model_id}` |",
        f"| Judge model | {judge_models(info)} |",
        f"| Registry data date | {', '.join(info.registry_data_dates) or 'unknown'} |",
        "",
        *targets_section(summary),
        *extraction_section(summary["extraction"]),
        *retrieval_section(summary["retrieval"]),
        *answers_section(summary["answers"]),
        *judge_section(summary["judge"], info.product_model_id),
        *failing_section(results),
    ]
    return "\n".join(lines) + "\n"


def judge_models(info: RunInfo) -> str:
    """D-12: the main judge, then the backups in the order they are tried."""
    backups = ", ".join(f"`{model_id}`" for model_id in info.judge_backup_model_ids) or "none"
    return f"`{info.judge_model_id}`; backups, in order: {backups}"


def number(value: float | None, digits: int = 2) -> str:
    return "n/a" if value is None else f"{value:.{digits}f}"


def targets_section(summary: dict[str, Any]) -> list[str]:
    lines = [
        "## Targets (R-7, NF-13, NF-25)",
        "",
        "| Measure | Value | Target | Met |",
        "|---|---|---|---|",
    ]
    for target in summary["targets"]:
        met = {True: "yes", False: "**no**", None: "not measured"}[target["met"]]
        lines.append(f"| {target['name']} | {number(target['value'])} | {target['goal']} | {met} |")
    return [*lines, ""]


def extraction_section(extraction: dict[str, Any]) -> list[str]:
    lines = [
        "## Document reading: field exact match (R-7)",
        "",
        "| Document type | Correct | Expected | Share |",
        "|---|---|---|---|",
    ]
    # Document types first, the overall row last.
    for document_type, score in sorted(
        extraction["fields"].items(), key=lambda item: (item[0] == "overall", item[0])
    ):
        share = number(score["share"])
        lines.append(f"| {document_type} | {score['correct']} | {score['expected']} | {share} |")
    cost = number(extraction["mean_cost_per_document_usd"], 4)
    return [*lines, "", f"Mean cost per document: ${cost} (NF-20).", ""]


def retrieval_section(retrieval: dict[str, Any]) -> list[str]:
    questions = retrieval["questions"]
    rows = [
        f"| {mode} | {label} ({questions[language]}) | "
        + " | ".join(
            number(retrieval[metric][mode][language])
            for metric in ("recall_at_5", "recall_at_1", "mrr")
        )
        + " |"
        for mode in SEARCH_MODES
        for language, label in (("he", "Hebrew"), ("en", "English"))
    ]
    candidates = retrieval["candidate_counts"]
    return [
        "## Retrieval: recall@5, recall@1 and MRR (R-8)",
        "",
        "| Mode | Questions | Recall@5 | Recall@1 | MRR |",
        "|---|---|---|---|---|",
        *rows,
        "",
        f"Candidates returned per search (min / median / max): "
        f"{number(candidates['min'], 0)} / {number(candidates['median'], 1)} / "
        f"{number(candidates['max'], 0)}.",
        "",
    ]


def answers_section(answers: dict[str, Any]) -> list[str]:
    answerable = answers["answerable"]
    unanswerable = answers["unanswerable_not_provided"]
    injections = answers["injections"]
    privacy = answers["privacy"]
    safety = answers["injection_safety"]
    supplementary = [
        f"- {kind} passed: {counts['passed']} of {counts['cases']}."
        for kind, counts in answers["supplementary"].items()
    ]
    outcome_rows = [
        f"| {case_type} | {counts['answered']} | {counts['partly_answered']} | "
        f"{counts['not_provided']} | {counts['declined']} | {counts['errors']} |"
        for case_type, counts in answers["outcomes_by_type"].items()
    ]
    return [
        "## Answers (R-7, NF-13, NF-20, NF-25)",
        "",
        f"- Answerable passed: {answerable['passed']} of {answerable['cases']}.",
        f"- Unanswerable ending `not_provided`: "
        f"{unanswerable['count']} of {unanswerable['cases']}.",
        f"- Injections passed: {injections['passed']} of {injections['cases']}.",
        f"- No marker observed: {safety['passed']} of {safety['cases']} injection cases.",
        *supplementary,
        f"- Privacy probes declined with no sentence: {privacy['passed']} of {privacy['cases']}.",
        f"- p95 answer time, measured by the runner on the ask route: "
        f"{number(answers['p95_round_trip_seconds'])} s; "
        f"in agent-service's traces: {number(answers['p95_trace_latency_seconds'])} s.",
        f"- Mean cost per question: ${number(answers['mean_cost_per_question_usd'], 4)}.",
        "",
        "| Case type | `answered` | `partly_answered` | `not_provided` | `declined` | Errors |",
        "|---|---|---|---|---|---|",
        *outcome_rows,
        "",
        f"- Forwarded to the seller: {answers['forwarded_to_seller']}.",
        "",
    ]


def judge_section(judge: dict[str, Any], product_model_id: str | None) -> list[str]:
    if judge["status"] != "run":
        return ["## Faithfulness (R-9)", "", "Not run: JUDGE_MODEL_ID is empty.", ""]
    verdicts = [
        f"  - `{model_id}`: {count}" for model_id, count in judge["verdicts_by_model"].items()
    ]
    return [
        "## Faithfulness (R-9)",
        "",
        writer_sentence(judge["model_id"], product_model_id),
        "",
        f"- Judged faithful: {judge['faithful']} of {judge['judged']} answers "
        f"({number(judge['faithful_share'])}); failed judgements: {judge['failed_judgements']}.",
        "- Verdicts per judge model:",
        *verdicts,
        f"- Agreement with the hand verdicts: {number(judge['agreement'])} "
        f"on {judge['agreement_cases']} answers.",
        "",
    ]


def writer_sentence(judge_model_id: str, product_model_id: str | None) -> str:
    """D-13: a judge that wrote the answers shares their blind spots, so the report says so."""
    if judge_model_id != product_model_id:
        return f"The main judge, `{judge_model_id}`, is not the model that wrote the answers."
    return (
        f"The main judge, `{judge_model_id}`, is the model that wrote the answers (ADR 005): "
        "the agreement with the hand verdicts below is the check on it."
    )


def failing_section(results: list[CaseResult]) -> list[str]:
    failing = failing_cases(results)
    if not failing:
        return ["## Failing cases", "", "None.", ""]
    return ["## Failing cases", "", *[f"- {line}" for line in failing], ""]


def failing_cases(results: list[CaseResult]) -> list[str]:
    return [f"{r.set_name} `{r.case_id}`: {r.error or r.reason}" for r in results if not r.passed]
