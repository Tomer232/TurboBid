"""Count scenarios, retaining the worst outcome over all turns of each stage."""

import math
from collections import defaultdict
from collections.abc import Collection
from typing import Any

import httpx

from .cases import Turn, cases, probes, rule, witnessed
from .recording import Observation, Recording, Response, observe, parse
from .scoring import DISCLOSURES, Checks, score


def dialogue(response: Response, recording: Recording) -> tuple:
    question = response.clarification
    choices = question.choices if question else response.alternatives
    texts = [*response.notices, *([question.question] if question else [])]
    return (
        bool(question),
        {recording.meanings.get(text, text) for text in texts},
        {rule(recording.meanings.get(choice.text, choice.text)) for choice in choices},
    )


def compare(en: Observation | None, he: Observation | None, recording: Recording) -> Checks:
    if not en or not he:
        return dict.fromkeys(["agreement", "eligible_agreement", "display_agreement"])
    left, right = en.response, he.response
    return {
        "agreement": (
            parse(left, recording) == parse(right, recording)
            and left.intent == right.intent
            and dialogue(left, recording) == dialogue(right, recording)
        ),
        "eligible_agreement": (
            None
            if en.eligible_ids is None or he.eligible_ids is None
            else set(en.eligible_ids) == set(he.eligible_ids)
        ),
        "display_agreement": (
            [item.listing.id for item in left.results]
            == [item.listing.id for item in right.results]
        ),
    }


def worst(outcomes: Collection[bool | None]) -> bool | None:
    if False in outcomes:
        return False
    return None if None in outcomes else True


def combine(stages: list[Checks], turns: list[Turn], language: str, recording: Recording) -> Checks:
    combined = {
        key: worst([stage[key] for stage in stages if key in stage]) for key in set().union(*stages)
    }
    key = turns[0].id
    if language != "pair" and key in probes():
        complete = all(f"{turn.key}.{language}" in recording.observations for turn in turns)
        inventory = {
            f"{turn.key}.{identity}": facts
            for turn in turns
            if turn.key in recording.snapshots
            for identity, facts in recording.snapshots[turn.key].inventory.items()
        }
        ready = all(witnessed(probe, inventory) for group in probes()[key] for probe in group)
        combined["boundary_coverage"] = True if ready and complete else None
    combined["scenario"] = worst(combined.values())
    return combined


def summarize(rows: dict[str, Checks]) -> dict[str, dict[str, Any]]:
    metrics = {}
    for name in sorted(set().union(*rows.values())):
        scores = {key: checks[name] for key, checks in rows.items() if name in checks}
        failed = [key for key, value in scores.items() if value is False]
        blocked = [key for key, value in scores.items() if value is None]
        attempted = len(scores) - len(blocked)
        metrics[name] = dict(
            total=len(scores),
            attempted=attempted,
            passed=attempted - len(failed),
            failed=len(failed),
            blocked=len(blocked),
            failures=failed,
            gaps=blocked,
        )
    for name in DISCLOSURES:
        # Each disclosure keeps its own denominator, shown even when no scenario has one.
        metrics.setdefault(
            name,
            dict(total=0, attempted=0, passed=0, failed=0, blocked=0, failures=[], gaps=[]),
        )
    return metrics


def timings(values: list[float]) -> dict[str, float | None]:
    return {
        "n": len(values),
        "p95_ms": sorted(values)[math.ceil(0.95 * len(values)) - 1] if values else None,
    }


def run(recording: Recording) -> dict[str, Any]:
    rows: dict[str, dict[str, Checks]] = {"en": {}, "he": {}, "pair": {}}
    times: dict[str, list[float]] = defaultdict(list)
    missing = []
    expected = set()
    pairs = cases()
    with httpx.Client(
        transport=httpx.MockTransport(recording.replay),
        base_url="https://offline.invalid",
        trust_env=False,
    ) as client:
        for key, turns in pairs.items():
            stages = defaultdict(list)
            for turn in turns:
                samples = {}
                for language in ("en", "he"):
                    expected.add(f"{turn.key}.{language}")
                    sample = observe(client, turn, language, recording)
                    samples[language] = sample
                    if not sample:
                        missing.append(f"{turn.key}.{language}")
                    elif sample.ms is not None and sample.cache:
                        times[sample.cache].append(sample.ms)
                    stages[language].append(score(turn, language, sample, recording))
                stages["pair"].append(compare(samples["en"], samples["he"], recording))
            for language, scores in stages.items():
                rows[language][key] = combine(scores, turns, language, recording)
    if recording.observations.keys() - expected:
        raise ValueError("Unknown case, turn or language")
    return {
        "source": recording.source,
        "expected_turns": len(expected),
        "observed_turns": len(expected) - len(missing),
        "missing_turns": missing,
        "timings": {cache: timings(times[cache]) for cache in ("cold", "warm")},
        "overall": {language: summarize(data) for language, data in rows.items()},
        "groups": {
            f"{group + 1:02}": {
                language: summarize(
                    {key: data[key] for key in list(pairs)[group * 10 : group * 10 + 10]}
                )
                for language, data in rows.items()
            }
            for group in range(10)
        },
    }
