"""050.1, 048 S1–S7. Offline acceptance checks for Q-11, Q-11.a, Q-12, Q-14 and I-11."""

from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(autouse=True)
def search_path(monkeypatch: pytest.MonkeyPatch) -> None:
    # The standalone runner is intentionally outside the installed spec 013 package.
    monkeypatch.syspath_prepend(str(ROOT))


@pytest.fixture
def recording() -> Any:
    from search.recording import Recording

    return Recording.model_validate_json((ROOT / "search/mock.json").read_bytes())


def test_all_pairs_and_independent_signed_probes() -> None:
    from search.cases import cases, eligible, probes

    pairs = cases()
    assert list(pairs) == [f"B{i:03}" for i in range(1, 101)]
    assert sum(map(len, pairs.values())) == 115
    assert len(probes()) == 83
    for key, turns in pairs.items():
        assert all(turn.en and turn.he for turn in turns)
        target = turns[-1]
        if key not in probes():
            assert target.outcome.startswith(("ask:", "explain:", "zero"))
            continue
        positives, negatives = probes()[key]
        for facts in positives:
            assert eligible(target.hard, {"control": facts}), (key, facts)
        for facts in negatives:
            assert not eligible(target.hard, {"control": facts}), (key, facts)


def test_no_observations_never_pass() -> None:
    from search.recording import Recording
    from search.runner import run

    report = run(Recording())
    assert report["observed_turns"] == 0
    assert len(report["missing_turns"]) == 230
    for metrics in report["overall"].values():
        assert metrics["scenario"]["blocked"] == 100
        assert all(metric["attempted"] == 0 for metric in metrics.values())


def test_offline_transport_detects_deliberately_bad_hebrew_cap(recording: Any) -> None:
    from search.runner import run

    report = run(recording)
    assert report["observed_turns"] == 2
    assert report["timings"]["warm"] == {"n": 0, "p95_ms": None}
    assert report["overall"]["en"]["scenario"]["passed"] == 1
    assert report["groups"]["01"]["en"]["interpretation"]["blocked"] == 9
    for metric in ("interpretation", "eligible_set", "missing", "display", "forbidden"):
        assert report["overall"]["he"][metric]["failures"] == ["B001"]
    for metric in ("agreement", "eligible_agreement", "display_agreement"):
        assert report["overall"]["pair"][metric]["failures"] == ["B001"]


def test_agreement_on_wrong_interpretation_and_measured_times(recording: Any) -> None:
    from search.runner import run, timings

    en, he = recording.observations.values()
    en.response.filters = he.response.filters
    en.ms, en.cache = 670, "cold"
    he.ms, he.cache = 120, "warm"
    report = run(recording)
    assert report["overall"]["pair"]["agreement"]["passed"] == 1
    assert report["overall"]["en"]["interpretation"]["failed"] == 1
    assert report["timings"]["cold"]["p95_ms"] == 670
    assert report["timings"]["warm"]["p95_ms"] == 120
    assert timings(list(range(1, 21)))["p95_ms"] == 19


def test_stale_or_unsanitized_sample_rejected(recording: Any) -> None:
    from search.recording import Card
    from search.runner import run

    recording.observations["B001.1.en"].text = "different"
    with pytest.raises(ValueError, match="Stale request"):
        run(recording)
    with pytest.raises(ValidationError):
        Card.model_validate({"id": "cap", "plate": "redacted"})


def test_display_does_not_prove_candidate_recall(recording: Any) -> None:
    from search.runner import run

    sample = recording.observations["B001.1.en"]
    sample.eligible_ids = None
    metrics = run(recording)["overall"]["en"]
    assert metrics["display"]["passed"] == 1
    assert metrics["eligible_set"]["attempted"] == 0
    sample.eligible_ids = []
    metrics = run(recording)["overall"]["en"]
    assert metrics["missing"]["failed"] == 1
    assert metrics["forbidden"]["passed"] == 1


def test_ask_preserves_choices_and_cannot_search(recording: Any) -> None:
    from search.cases import cases
    from search.recording import Question
    from search.runner import run

    first, second = cases()["B081"]
    sample = recording.observations["B001.1.en"].model_copy(deep=True)
    sample.text = first.en
    sample.response.filters = {"body_type": ["suv"]}
    sample.response.clarification = Question.model_validate(
        {
            "question": "What does 100 mean?",
            "choices": [
                {"label": "100K", "text": "SUV up to 100K"},
                {"label": "100", "text": "SUV up to 100 NIS"},
            ],
        }
    )
    recording.meanings = {
        "What does 100 mean?": "ask:100",
        "SUV up to 100K": "body=suv price<=100000",
        "SUV up to 100 NIS": "body=suv price<=100",
    }
    recording.observations["B081.1.en"] = sample
    reply = recording.observations["B001.1.en"].model_copy(deep=True)
    reply.text = second.en
    reply.response.filters["max_price"] = 100000
    recording.observations["B081.2.en"] = reply
    assert run(recording)["overall"]["en"]["clarification"]["failures"] == ["B081"]
    sample.response.results = []
    sample.eligible_ids = []
    assert run(recording)["overall"]["en"]["clarification"]["passed"] == 1
    recording.meanings["SUV up to 100K"] = "price<=100000"
    assert run(recording)["overall"]["en"]["clarification"]["failed"] == 1
    sample.response.filters["max_price"] = 100
    assert run(recording)["overall"]["en"]["interpretation"]["failures"] == ["B081"]


def test_unsupported_needs_both_gaps_and_revision(recording: Any) -> None:
    from search.cases import cases
    from search.scoring import score

    sample = recording.observations["B001.1.en"]
    turn = cases()["B071"][0]
    sample.response.filters = {}
    sample.response.results = []
    sample.eligible_ids = []
    assert not score(turn, "en", sample, recording)["unsupported"]
    text = "Reliability and safety are unverified. Choose a safety feature."
    sample.response.notices = [text]
    recording.meanings = {
        text: "explain:reliability+safety",
        text + "#edit": "request=safety_feature",
    }
    assert score(turn, "en", sample, recording)["unsupported"]
    recording.meanings[text] = "explain:safety"
    assert not score(turn, "en", sample, recording)["unsupported"]


def test_preference_ranking_is_separate_from_eligibility(recording: Any) -> None:
    from search.cases import cases
    from search.recording import Criterion, Result, Snapshot
    from search.scoring import score

    sample = recording.observations["B001.1.en"]
    turn = cases()["B061"][0]
    sample.response.filters = {"gearbox": "automatic", "max_price": 69999}
    sample.response.criteria = [Criterion(key="prefer:hybrid=yes", label="Prefer hybrid")]
    base = {"live": "yes", "gearbox": "automatic", "price": 60000}
    recording.snapshots[turn.key] = Snapshot(
        version="unit",
        inventory={"a": base | {"hybrid": "yes"}, "b": base | {"hybrid": "no"}},
        ties=[["a", "b"]],
    )
    sample.eligible_ids = ["a", "b"]
    sample.response.results = [
        Result.model_validate({"listing": {"id": key}, "why": "Automatic"}) for key in ("b", "a")
    ]
    checks = score(turn, "en", sample, recording)
    assert checks["eligible_set"] and checks["interpretation"] and not checks["ranking"]
    sample.response.results.reverse()
    assert score(turn, "en", sample, recording)["ranking"]


def test_zero_requires_evidence_and_consent(recording: Any) -> None:
    from search.cases import cases
    from search.recording import Choice, Snapshot
    from search.scoring import score

    sample = recording.observations["B001.1.en"]
    turn = cases()["B091"][0]
    sample.response.results = []
    sample.eligible_ids = []
    sample.response.alternatives = [Choice(label="Any gearbox", text="SUV for 50K")]
    recording.meanings = {"SUV for 50K": "body=suv price<=50000"}
    assert score(turn, "en", sample, recording)["eligible_set"] is None
    snap = Snapshot(
        version="unit",
        inventory={"a": {"live": "yes", "gearbox": "automatic", "body": "suv", "price": 50000}},
    )
    recording.snapshots[turn.key] = snap
    checks = score(turn, "en", sample, recording)
    assert checks["alternatives"] and checks["eligible_set"]
    sample.eligible_ids = ["a"]
    assert not score(turn, "en", sample, recording)["forbidden"]


@pytest.mark.parametrize("key", ["B099", "B100"])
def test_auction_changes_are_required(recording: Any, key: str) -> None:
    from search.cases import cases
    from search.recording import Snapshot
    from search.scoring import score

    before, after = cases()[key]
    sample = recording.observations["B001.1.en"]
    facts = {
        "live": "yes",
        "make": "kia" if key == "B099" else "mazda",
        "gearbox": "automatic",
        "opening": 50000,
        "price": 50000,
    }
    recording.snapshots[before.key] = Snapshot(version="before", inventory={"cap": facts})
    assert score(after, "en", sample, recording)["coverage"] is None
    changed = {"price": 72001} if key == "B099" else {"live": "no"}
    recording.snapshots[after.key] = Snapshot(version="after", inventory={"cap": facts | changed})
    checks = score(after, "en", sample, recording)
    assert checks["coverage"] and not checks["forbidden"]


def test_deep_candidate_and_top_five_have_different_denominators(recording: Any) -> None:
    from search.cases import cases
    from search.recording import Result, Snapshot
    from search.scoring import score

    sample = recording.observations["B001.1.en"]
    deep = cases()["B097"][0]
    car = {"live": "yes", "owners": 1, "fuel": "electric", "price": 120000}
    inventory = {str(i): car | {"owners": 2} for i in range(200)}
    inventory["cap"] = car
    recording.snapshots[deep.key] = Snapshot(version="trust", inventory=inventory)
    checks = score(deep, "en", sample, recording)
    assert checks["coverage"] and checks["display"] and checks["eligible_set"]
    sample.eligible_ids = []
    assert not score(deep, "en", sample, recording)["missing"]

    many = cases()["B098"][0]
    inventory = {str(i): {"live": "yes", "gearbox": "automatic", "year": 2018} for i in range(6)}
    recording.snapshots[many.key] = Snapshot(version="many", inventory=inventory)
    sample.eligible_ids = list(inventory)[:5]
    sample.response.results = [
        Result.model_validate({"listing": {"id": key}, "why": "Automatic"})
        for key in sample.eligible_ids
    ]
    checks = score(many, "en", sample, recording)
    assert checks["display"] and not checks["eligible_set"]
    sample.eligible_ids = list(inventory)
    assert score(many, "en", sample, recording)["eligible_set"]


def test_edited_criteria_and_grouped_disjunction(recording: Any) -> None:
    from search.cases import cases
    from search.recording import Criterion
    from search.scoring import score

    sample = recording.observations["B001.1.en"]
    turn = cases()["B043"][0]
    sample.response.filters = {}
    sample.response.criteria = [Criterion(key="combination", label="Kia EV or Toyota hybrid")]
    recording.criteria["combination"] = "fuel=electric make=kia | hybrid=yes make=toyota"
    assert score(turn, "en", sample, recording)["interpretation"]
    recording.criteria["combination"] = "make=kia,toyota fuel=electric,hybrid"
    assert not score(turn, "en", sample, recording)["interpretation"]


def test_b066_counts_an_applied_performance_disclosure(recording: Any) -> None:
    """063C, ADR 016: the B066 notice is an applied preference, apart from the family
    interpretation and from unsupported preferences, each with its own denominator. 065F
    adds B073's small car notice (ADR 017) to the applied preferences."""
    from search.cases import cases
    from search.recording import Recording
    from search.runner import run
    from search.scoring import disclosure_stage, score

    turn = cases()["B066"][0]
    assert turn.outcome == "notice:performance"
    sample = recording.observations["B001.1.en"]
    sample.response.results = []
    text = "Fun to drive ranks reviewed performance versions higher."
    sample.response.notices = [text]
    recording.meanings = {text: "notice:performance"}
    checks = score(turn, "en", sample, recording)
    assert checks["applied_preference"] and "unsupported_preference" not in checks
    recording.meanings = {text: "notice:enjoyment"}
    assert not score(turn, "en", sample, recording)["applied_preference"]

    assert disclosure_stage("notice:family") == "family_interpretation"
    assert disclosure_stage("notice:enjoyment") == "unsupported_preference"  # legacy recordings
    overall = run(Recording())["overall"]["en"]
    assert overall["applied_preference"]["total"] == 2
    assert overall["family_interpretation"]["total"] == 1
    assert overall["unsupported_preference"]["total"] == 0


def test_b066_tie_break_orders_equal_cars_by_known_horsepower(recording: Any) -> None:
    from search.cases import cases
    from search.recording import Result, Snapshot
    from search.scoring import score

    turn = cases()["B066"][0]
    sample = recording.observations["B001.1.en"]
    automatic = {"live": "yes", "gearbox": "automatic", "sports": "no"}
    inventory = {
        "strong": automatic | {"hp": 207},
        "weaker": automatic | {"hp": 150},
        "unknown": automatic,
        "manual": automatic | {"gearbox": "manual", "sports": "yes", "hp": 300},
    }
    recording.snapshots[turn.key] = Snapshot(version="power", inventory=inventory)
    sample.eligible_ids = ["strong", "weaker", "unknown"]

    def shown(*keys: str) -> None:
        sample.response.results = [
            Result.model_validate({"listing": {"id": key}, "why": "Automatic"}) for key in keys
        ]

    shown("strong", "weaker", "unknown")
    checks = score(turn, "en", sample, recording)
    assert checks["tie_break"] and checks["eligible_set"] and checks["forbidden"]
    shown("weaker", "strong", "unknown")  # a deliberately swapped pair
    assert score(turn, "en", sample, recording)["tie_break"] is False
    shown("unknown")
    assert score(turn, "en", sample, recording)["tie_break"] is None  # unverified, not passed
    recording.snapshots[turn.key].inventory["weaker"] = automatic | {"hp": 150, "sports": "yes"}
    shown("weaker", "strong", "unknown")  # more preferences met outranks horsepower
    assert score(turn, "en", sample, recording)["tie_break"] is None
