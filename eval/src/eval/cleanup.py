"""Remove the evaluation user's questions from one run (D-20, D-28)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import TextIO
from uuid import UUID

import httpx

from eval.services import RequestFailed, Services
from eval.settings import EvalSettings


def recorded_questions(path: Path) -> tuple[list[tuple[str, UUID]], int]:
    """The run's questions to remove, and how many declined ones are skipped: a declined
    question is never listed and its remove route answers 404 (D-26)."""
    cases = json.loads(path.read_text(encoding="utf-8"))["cases"]
    if not isinstance(cases, list):
        raise ValueError("cases must be a list")
    questions = []
    declined = 0
    for case in cases:
        if case["set_name"] != "answers":
            continue
        question_id = case["details"].get("question_id")
        if question_id is None:
            continue
        if case["details"].get("outcome") == "declined":
            declined += 1
        else:
            questions.append((case["case_id"], UUID(str(question_id))))
    return questions, declined


def cleanup(path: Path, settings: EvalSettings, out: TextIO) -> int:
    try:
        questions, declined = recorded_questions(path)
    except (OSError, KeyError, TypeError, ValueError, AttributeError) as error:
        print(f"Cannot read questions from {path}: {error}", file=out)
        return 2
    print(f"Skipped {declined} declined questions: they are never listed.", file=out)
    if not questions:
        print("Removed 0 questions.", file=out)
        return 0
    if not (settings.eval_user_email and settings.eval_user_password):
        print("EVAL_USER_EMAIL and EVAL_USER_PASSWORD are needed to remove questions.", file=out)
        return 2

    services = Services(settings.listing_service_url, settings.agent_service_url)
    try:
        services.sign_in(
            settings.eval_user_email, settings.eval_user_password, create_account=False
        )
        return remove_questions(services, questions, out)
    except (RequestFailed, httpx.RequestError) as error:
        print(f"Removed 0 questions. Evaluation sign-in failed: {error}", file=out)
        return 1
    finally:
        services.close()


def remove_questions(services: Services, questions: list[tuple[str, UUID]], out: TextIO) -> int:
    removed = 0
    for case_id, question_id in questions:
        try:
            services.remove_question(question_id)
        except (RequestFailed, httpx.RequestError) as error:
            print(f"{case_id} ({question_id}): {error}", file=out)
        else:
            removed += 1
    print(f"Removed {removed} questions.", file=out)
    return int(removed != len(questions))
