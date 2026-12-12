"""`python -m eval run [extraction] [retrieval] [answers] [--partial] [--label <text>] [--yes]`
(EV-7). Run from the repository root on the instance (infra/README.md).

Exit codes: 0 every target met (or nothing run without --yes), 1 a target missed, 2 the
sets or the settings are not valid. `python -m eval cleanup <results file>` removes a run's
questions and exits non-zero if any removal fails (D-20).
"""

from __future__ import annotations

import argparse
import re
import sys
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, TextIO

from tb_common.settings import SettingsError

from eval.cleanup import cleanup
from eval.estimate import estimate_run
from eval.judge import Judge
from eval.pacing import QUESTIONS_PER_LISTING_PER_HOUR, WINDOW_SECONDS, AnswerPacer
from eval.report import (
    RunInfo,
    earlier_judge_verdicts,
    failing_cases,
    render_report,
    results_path,
    write_results,
)
from eval.runner import (
    CaseResult,
    attach_traces,
    judge_answers,
    record_scores,
    run_answers,
    run_extraction,
    run_retrieval,
)
from eval.services import Services
from eval.sets import LoadedSets, SetsInvalid, car_only_answers, load_sets
from eval.settings import EvalSettings
from eval.summary import (
    answers_summary,
    extraction_summary,
    judge_summary,
    retrieval_summary,
    target_rows,
    targets,
)
from eval.traces import TraceStore, traces_from_settings

RUNNABLE_SETS = ("extraction", "retrieval", "answers")
TARGET_MISSED = 1
NOT_VALID = 2
# A deploy unpacks each commit into /opt/turbobid/releases/<time>-<12-character commit>
# (deploy/deploy.sh), which is not a git checkout.
RELEASE_DIRECTORY = re.compile(r"^\d+-([0-9a-f]{12})$")


@dataclass(frozen=True)
class RunOptions:
    sets: list[str]
    partial: bool
    label: str
    yes: bool


@dataclass(frozen=True)
class Connections:
    """Everything that makes a call: created only after --yes."""

    services: Services
    traces: TraceStore
    judge: Judge | None


@dataclass(frozen=True)
class CleanupOptions:
    results_file: Path


def parse_options(argv: list[str]) -> RunOptions | CleanupOptions:
    parser = argparse.ArgumentParser(prog="python -m eval")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="run labelled sets against the deployed services")
    run.add_argument(
        "sets", nargs="*", metavar="set", help=", ".join(RUNNABLE_SETS) + "; all if none"
    )
    run.add_argument("--partial", action="store_true", help="skip the R-6 count check")
    run.add_argument("--label", default="run", type=label_text)
    run.add_argument("--yes", action="store_true", help="make the model calls")
    cleanup_command = commands.add_parser("cleanup", help="remove a run's evaluation questions")
    cleanup_command.add_argument("results_file", type=Path)
    arguments = parser.parse_args(argv)
    if arguments.command == "cleanup":
        return CleanupOptions(arguments.results_file)
    unknown = set(arguments.sets) - set(RUNNABLE_SETS)
    if unknown:
        parser.error(f"unknown set: {', '.join(sorted(unknown))}")
    return RunOptions(
        sets=[name for name in RUNNABLE_SETS if name in (arguments.sets or RUNNABLE_SETS)],
        partial=arguments.partial,
        label=arguments.label,
        yes=arguments.yes,
    )


def label_text(value: str) -> str:
    """The label is part of a file name."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", value):
        raise argparse.ArgumentTypeError("letters, digits, - and _ only, at most 40")
    return value


def connect(settings: EvalSettings) -> Connections:
    return Connections(
        services=Services(settings.listing_service_url, settings.agent_service_url),
        traces=traces_from_settings(settings),
        judge=(
            Judge.on_bedrock(settings.aws_region, settings.judge_chain)
            if settings.judge_chain
            else None
        ),
    )


def run(
    options: RunOptions,
    settings: EvalSettings,
    repo: Path,
    *,
    connector: Callable[[EvalSettings], Connections] = connect,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
    out: TextIO = sys.stdout,
) -> int:
    sets = checked_sets(options, settings, repo, out)
    if sets is None:
        return NOT_VALID
    print_estimate(options, settings, sets, out)
    if not options.yes:
        print("Nothing was run. Run again with --yes to make these calls.", file=out)
        return 0

    connections = connector(settings)
    started = now()
    try:
        results = run_sets(options, sets, settings, connections, AnswerPacer(clock, sleep, out))
    finally:
        connections.services.close()
    if connections.judge is not None:
        judge_answers(results, connections.judge)
    attach_traces(results, connections.traces, started)
    record_scores(results, connections.traces, options.label)

    info = RunInfo(
        date=started.date().isoformat(),
        commit=current_commit(repo),
        label=options.label,
        partial=options.partial,
        sets=options.sets,
        embedding_model_id=settings.embedding_model_id,
        product_model_id=settings.product_model_id,
        judge_model_id=settings.judge_model_id,
        judge_backup_model_ids=list(settings.judge_backup_model_ids),
        registry_data_dates=sorted(
            {
                listing.registry_data_date
                for listing in connections.services.listings_seen()
                if listing.registry_data_date
            }
        ),
        langfuse=connections.traces.configured,
    )
    results_dir = repo / "eval" / "results"
    summary = summarise(results, sets, options.sets, settings, earlier_judge_verdicts(results_dir))
    write_outputs(repo, info, summary, results, out)
    return print_outcome(summary, results, out)


def checked_sets(
    options: RunOptions, settings: EvalSettings, repo: Path, out: TextIO
) -> LoadedSets | None:
    """EV-6: the sets and settings are checked before any call; None, with every problem
    printed, when they are not valid."""
    try:
        sets_dir = repo / "eval" / "sets"
        sets = load_sets(sets_dir, options.sets, partial=options.partial)
        if "answers" in options.sets:
            sets = replace(
                sets, answers=car_only_answers(sets_dir, sets.answers, partial=options.partial)
            )
    except SetsInvalid as invalid:
        print("The sets are not valid; nothing was run:", file=out)
        print("\n".join(f"  {problem}" for problem in invalid.problems), file=out)
        return None
    if "answers" in options.sets and not (settings.eval_user_email and settings.eval_user_password):
        print("EVAL_USER_EMAIL and EVAL_USER_PASSWORD are needed to ask questions.", file=out)
        return None
    return sets


def print_estimate(
    options: RunOptions, settings: EvalSettings, sets: LoadedSets, out: TextIO
) -> None:
    estimate = estimate_run(sets, options.sets, judge=settings.judge_model_id is not None)
    print(
        f"This run makes about {estimate.calls} model calls, about ${estimate.cost_usd:.2f}:",
        file=out,
    )
    print("\n".join(f"  {line}" for line in estimate.lines), file=out)
    if not settings.judge_model_id:
        print("JUDGE_MODEL_ID is empty: the judge will not run, so the run is not final.", file=out)
    if "answers" in options.sets:
        print(
            "Planning estimate only: 3 assistant steps and 1 embedding per ask. "
            "Extra steps, translations, retries, judge fallbacks and plant setup cost more.",
            file=out,
        )
        questions = Counter(case.listing_id for case in sets.answers)
        most_questions = max(questions.values(), default=1)
        windows = (most_questions - 1) // QUESTIONS_PER_LISTING_PER_HOUR
        if windows:
            duration = timedelta(seconds=windows * WINDOW_SECONDS)
            print(f"Expected duration: at least {duration} with answer pacing.", file=out)
        else:
            print(
                "Expected duration: service and judge time, with no planned pacing waits.", file=out
            )


def run_sets(
    options: RunOptions,
    sets: LoadedSets,
    settings: EvalSettings,
    connections: Connections,
    pacer: AnswerPacer,
) -> list[CaseResult]:
    services = connections.services
    results: list[CaseResult] = []
    if "extraction" in options.sets:
        results += run_extraction(sets.extraction, services)
    if "retrieval" in options.sets:
        results += run_retrieval(sets.retrieval, services)
    if "answers" in options.sets:
        results += run_answers(
            sets.answers,
            services,
            lambda: services.sign_in(
                settings.eval_user_email or "", settings.eval_user_password or ""
            ),
            pacer,
        )
    return results


def write_outputs(
    repo: Path, info: RunInfo, summary: dict[str, Any], results: list[CaseResult], out: TextIO
) -> None:
    """EV-13: the results file always; docs/evaluation.md only for a final run."""
    path = results_path(repo / "eval" / "results", info)
    write_results(path, info, summary, results)
    print(f"Results: {path}", file=out)
    if not info.final:
        print(
            "Not final (partial, a set left out, or no judge): docs/evaluation.md unchanged.",
            file=out,
        )
        return
    report = repo / "docs" / "evaluation.md"
    report.write_text(
        render_report(info, summary, results, path.relative_to(repo).as_posix()), encoding="utf-8"
    )
    print(f"Report: {report}", file=out)


def summarise(
    results: list[CaseResult],
    sets: LoadedSets,
    names: list[str],
    settings: EvalSettings,
    earlier_verdicts: dict[str, bool],
) -> dict[str, Any]:
    of = {name: [r for r in results if r.set_name == name] for name in RUNNABLE_SETS}
    summary: dict[str, Any] = {}
    if "extraction" in names:
        summary["extraction"] = extraction_summary(of["extraction"])
    if "retrieval" in names:
        english = {case.id for case in sets.retrieval if case.question_en is not None}
        summary["retrieval"] = retrieval_summary(of["retrieval"], english)
    if "answers" in names:
        case_types = {case.id: case.group for case in sets.answers}
        summary["answers"] = answers_summary(of["answers"], case_types)
        summary["judge"] = judge_summary(
            of["answers"], settings.judge_chain, sets.judge_review, earlier_verdicts
        )
    summary["targets"] = target_rows(targets(summary))
    return summary


def print_outcome(summary: dict[str, Any], results: list[CaseResult], out: TextIO) -> int:
    """EV-14: the targets, then every failing case; non-zero when a target is missed."""
    for target in summary["targets"]:
        met = {True: "met", False: "MISSED", None: "not measured"}[target["met"]]
        print(f"{target['name']}: {target['value']} (target {target['goal']}) {met}", file=out)
    failing = failing_cases(results)
    if failing:
        print(f"{len(failing)} failing cases:", file=out)
        print("\n".join(f"  {line}" for line in failing), file=out)
    missed = any(target["met"] is False for target in summary["targets"])
    return TARGET_MISSED if missed else 0


def current_commit(repo: Path) -> str:
    """The deployed release's commit, from its directory name; `unknown` anywhere else."""
    match = RELEASE_DIRECTORY.match(repo.resolve().name)
    return match.group(1) if match else "unknown"


def main(argv: list[str] | None = None) -> int:
    options = parse_options(sys.argv[1:] if argv is None else argv)
    try:
        settings = EvalSettings.from_env(validate_judge=isinstance(options, RunOptions))
    except SettingsError as invalid:
        print(f"The settings are not valid; nothing was run: {invalid}")
        return NOT_VALID
    if isinstance(options, CleanupOptions):
        return cleanup(options.results_file, settings, sys.stdout)
    return run(options, settings, Path.cwd())
