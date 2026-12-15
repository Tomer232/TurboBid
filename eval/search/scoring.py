"""Stage checks. None denotes missing evidence and never counts as a pass."""

import re

from .cases import Turn, eligible, rule
from .recording import Observation, Recording, Response, Snapshot, parse

type Checks = dict[str, bool | None]

PERFORMANCE = rule("sports=yes")
# 063C: a signal notice discloses a preference that was applied, a family notice discloses
# how a family car was read, and any other notice a preference that could not be applied.
APPLIED_NOTICES = {
    "notice:family_access",
    "notice:larger_body",
    "notice:performance",
    "notice:parking",
    "notice:night",
    "notice:highway",
    "notice:compact",
    "notice:affordability",
}
DISCLOSURES = ("applied_preference", "family_interpretation", "unsupported_preference")


def localized(text: str, language: str) -> bool:
    return bool(re.search("[א-ת]" if language == "he" else "[a-zA-Z]", text))


def disclosure_stage(outcome: str) -> str:
    if outcome in APPLIED_NOTICES:
        return "applied_preference"
    if outcome == "notice:family":
        return "family_interpretation"
    return "unsupported_preference"


def special(turn: Turn, response: Response, recording: Recording) -> Checks:
    question = response.clarification
    notices = response.notices
    texts = [*notices, *([question.question] if question else [])]
    meanings = {recording.meanings.get(text) for text in texts}
    choices = question.choices if question else response.alternatives
    revisions = {rule(recording.meanings.get(choice.text, "?")) for choice in choices}
    valid = all(choice.label.strip() and choice.text.strip() for choice in choices)
    output = {}
    if turn.outcome.startswith("ask:"):
        output["clarification"] = bool(
            question
            and localized(question.question, response.language)
            and question.question.count("?") <= 1
            and not response.results
            and not response.alternatives
            and recording.meanings.get(question.question) == turn.outcome
            and valid
            and revisions == turn.revisions
        )
    elif turn.outcome.startswith(("explain:", "notice:")):
        disclosure = any(
            recording.meanings.get(text) == turn.outcome and localized(text, response.language)
            for text in texts
        )
        if turn.outcome.startswith("notice:"):
            output[disclosure_stage(turn.outcome)] = disclosure and not question and not choices
        else:
            # A notice may itself invite the edit without a clickable choice.
            output["unsupported"] = (
                disclosure
                and not response.results
                and valid
                and (
                    revisions == turn.revisions
                    if choices
                    else any(
                        rule(recording.meanings.get(text + "#edit", "?")) in turn.revisions
                        for text in texts
                    )
                )
            )
    elif turn.outcome == "zero":
        output["alternatives"] = (
            not question
            and not response.results
            and valid
            and revisions == turn.revisions
            and (turn.id != "B095" or "edit" in meanings)
        )
    else:
        output["ordinary_find"] = not question and not response.alternatives
    return output


def covered(turn: Turn, snap: Snapshot, exact: set[str], recording: Recording) -> bool:
    cars = snap.inventory
    if turn.outcome == "zero":
        if not cars or exact or not all(eligible(revision, cars) for revision in turn.revisions):
            return False
        if turn.id == "B095":
            branch = next(iter(turn.hard))
            return not any(eligible(frozenset({branch - {atom}}), cars) for atom in branch)
        return True
    if turn.id == "B096":
        return 1 <= len(exact) <= 4 and all(cars[i].get("gearbox") == "manual" for i in exact)
    if turn.id == "B097":
        live = [key for key, car in cars.items() if car.get("live") == "yes"]
        return len(exact) <= 5 and bool(exact.intersection(live[200:]))
    if turn.id == "B098":
        return len(exact) > 5
    if turn.id in {"B099", "B100"}:
        before = recording.snapshots.get(f"{turn.id}.1")
        after = recording.snapshots.get(f"{turn.id}.2")
        if not before or not after:
            return False
        for key in eligible(turn.hard, before.inventory):
            old, new = before.inventory[key], after.inventory.get(key, {})
            if turn.id == "B099":
                if old.get("opening") == old.get("price") and key in eligible(
                    rule("make=kia price>=72001"), after.inventory
                ):
                    return True
            elif new.get("live") == "no" and old["price"] == new.get("price"):
                return True
        return False
    return bool(exact)


def ranking(turn: Turn, snap: Snapshot, exact: set[str], shown: list[str]) -> bool | None:
    if not snap.ties:
        return None
    tested = set()
    for first, second in snap.ties:
        if not {first, second} <= exact:
            return None
        for preference in turn.preferences:
            preferred = eligible(preference, snap.inventory)
            if first in preferred and second not in preferred:
                tested.add(preference)
                if second in shown and (
                    first not in shown or shown.index(first) > shown.index(second)
                ):
                    return False
    return (
        True
        if tested == set(turn.preferences) and all(first in shown for first, _ in snap.ties)
        else None
    )


def tie_break(turn: Turn, snap: Snapshot, shown: list[str]) -> bool | None:
    """With performance preferred, of two shown cars meeting the same preferences and both
    with a known horsepower, the more powerful comes first. None when no such pair was
    shown: the notice alone never proves the order."""
    cars = snap.inventory

    def met(key: str) -> int:
        return sum(key in eligible(preference, {key: cars[key]}) for preference in turn.preferences)

    known = [key for key in shown if isinstance(cars.get(key, {}).get("hp"), int)]
    pairs = [
        (first, second)
        for index, first in enumerate(known)
        for second in known[index + 1 :]
        if met(first) == met(second) and cars[first]["hp"] != cars[second]["hp"]
    ]
    if not pairs:
        return None
    return all(cars[first]["hp"] > cars[second]["hp"] for first, second in pairs)


def retrieval(turn: Turn, observation: Observation, recording: Recording) -> Checks:
    response = observation.response
    shown = [result.listing.id for result in response.results]
    candidates = observation.eligible_ids
    returned = set(shown) | set(candidates or [])
    checks: Checks = dict.fromkeys(["eligible_set", "missing", "forbidden", "display", "coverage"])
    if turn.preferences and turn.outcome == "find" and turn.id != "B096":
        checks["ranking"] = None
    if PERFORMANCE in turn.preferences:
        checks["tie_break"] = None
    if shown:
        checks["explanations"] = all(
            localized(item.why, response.language) for item in response.results
        ) and (
            None if observation.factual_ids is None else set(shown) <= set(observation.factual_ids)
        )
    snap = recording.snapshots.get(turn.key)
    if not snap:
        if turn.outcome == "zero" and returned:
            checks["forbidden"] = False
        return checks
    exact = eligible(turn.hard, snap.inventory)
    ready = covered(turn, snap, exact, recording)
    checks["coverage"] = True if ready else None
    if returned - exact or (turn.outcome == "zero" and returned):
        checks["forbidden"] = False
    elif ready and set(snap.inventory) - exact and (returned or not exact):
        checks["forbidden"] = True
    if ready:
        if candidates is not None:
            checks["eligible_set"] = set(candidates) == exact
            checks["missing"] = exact <= set(candidates)
        checks["display"] = (
            len(set(shown)) == len(shown) == min(5, len(exact)) and set(shown) <= exact
        )
        if "ranking" in checks:
            checks["ranking"] = ranking(turn, snap, exact, shown)
        if "tie_break" in checks:
            checks["tie_break"] = tie_break(turn, snap, shown)
    return checks


def score(turn: Turn, language: str, sample: Observation | None, recording: Recording) -> Checks:
    mode = turn.outcome.split(":")[0]
    search = mode not in {"ask", "explain"}
    if sample is None:
        stages = ["interpretation", "forbidden"]
        if search:
            stages.extend(["eligible_set", "missing", "display", "coverage"])
        if turn.preferences and mode == "find" and turn.id != "B096":
            stages.append("ranking")
        if search and PERFORMANCE in turn.preferences:
            stages.append("tie_break")
        stages.append(
            {
                "ask": "clarification",
                "explain": "unsupported",
                "zero": "alternatives",
                "notice": disclosure_stage(turn.outcome),
                "find": "ordinary_find",
            }[mode]
        )
        return dict.fromkeys(stages)
    response = sample.response
    checks = special(turn, response, recording)
    checks["interpretation"] = (
        response.intent == "find"
        and response.language == language
        and parse(response, recording) == (turn.hard, turn.preferences)
        and all(item.key.strip() and item.label.strip() for item in response.criteria)
    )
    if search:
        checks.update(retrieval(turn, sample, recording))
    else:
        checks["forbidden"] = not response.results and not sample.eligible_ids
    return checks
