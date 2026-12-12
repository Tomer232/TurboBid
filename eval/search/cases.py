"""Shared bilingual oracle, independent of the find implementation."""

import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path

HERE = Path(__file__).parent
SOURCE = HERE.parents[1] / "docs/specs/048/search-cases.md"
type Facts = dict[str, str | int | None]
type Rule = frozenset[frozenset[str]]


def rule(expression: str) -> Rule:
    """OR of conjunctions. An empty conjunction imposes no constraint."""
    return frozenset(frozenset(branch.split()) for branch in expression.split("|"))


def matches_atom(atom: str, facts: Facts) -> bool:
    parsed = re.fullmatch(r"(\w+)(<=|>=|!=|=)([\w.,]+)", atom)
    if not parsed:
        raise ValueError(f"Invalid predicate {atom}")
    field, comparison, value = parsed.groups()
    actual = facts.get(field)
    if actual in (None, "", "unknown") or (field in {"owners", "seats"} and actual == 0):
        return False
    if comparison == "<=":
        return isinstance(actual, int) and actual <= int(value)
    if comparison == ">=":
        return isinstance(actual, int) and actual >= int(value)
    return (str(actual) in value.split(",")) == (comparison == "=")


def eligible(target: Rule, inventory: dict[str, Facts]) -> set[str]:
    return {
        key
        for key, facts in inventory.items()
        if facts.get("live") == "yes"
        and any(all(matches_atom(atom, facts) for atom in branch) for branch in target)
    }


def probe_facts(expression: str) -> Facts:
    facts: Facts = {"live": "yes"}
    for atom in expression.split():
        field, value = atom.split("=")
        facts[field] = int(value) if value.isdecimal() and field != "model" else value
    return facts


@cache
def probes() -> dict[str, tuple[list[Facts], list[Facts]]]:
    controls = {}
    for line in (HERE / "probes.txt").read_text(encoding="utf8").splitlines():
        key, expression = line.split(" ", 1)
        include, exclude = expression.split(";")
        positives = [probe_facts(item) for item in include.split("/")]
        negatives = [positives[0] | probe_facts(item) for item in exclude.split("/")]
        controls[key] = positives, negatives
    return controls


def witnessed(probe: Facts, inventory: dict[str, Facts]) -> bool:
    return any(
        all(
            (facts.get(k) or "unknown") == value if value == "unknown" else facts.get(k) == value
            for k, value in probe.items()
        )
        for facts in inventory.values()
    )


@dataclass(frozen=True)
class Turn:
    id: str
    number: int
    en: str
    he: str
    hard: Rule
    preferences: frozenset[Rule]
    outcome: str
    revisions: frozenset[Rule]

    @property
    def key(self) -> str:
        return f"{self.id}.{self.number}"


def multiple(expressions: str) -> frozenset[Rule]:
    return frozenset(rule(item) for item in expressions.split("/") if item.strip())


def cases() -> dict[str, list[Turn]]:
    targets: dict[str, list[str]] = {}
    for line in (HERE / "targets.txt").read_text(encoding="utf8").splitlines():
        key, expectation = line.split(" ", 1)
        targets.setdefault(key, []).append(expectation)
    pairs = {}
    for row in SOURCE.read_text(encoding="utf8").splitlines():
        if not row.startswith("| B"):
            continue
        key, english, hebrew, *_ = (cell.strip() for cell in row.strip("|").split("|"))
        turns = []
        actions = zip(english.split(" → "), hebrew.split(" ← "), targets.pop(key), strict=True)
        for number, (en, he, target) in enumerate(actions, 1):
            hard, prefer, outcome, revisions = (target.split(";") + [""] * 3)[:4]
            turns.append(
                Turn(
                    key,
                    number,
                    en,
                    he,
                    rule(hard),
                    multiple(prefer),
                    outcome.strip() or "find",
                    multiple(revisions),
                )
            )
        pairs[key] = turns
    if targets or set(pairs) != {f"B{i:03}" for i in range(1, 101)}:
        raise ValueError("Expected B001 to B100 exactly once")
    return pairs
