"""Keep evaluation questions within the ask route's rolling rate limit (D-19, QA-2)."""

from __future__ import annotations

from collections import defaultdict, deque
from collections.abc import Callable, Iterator
from math import ceil
from typing import Any, TextIO
from uuid import UUID

from eval.services import RequestFailed, Services
from eval.sets import AnswerCase

QUESTIONS_PER_LISTING_PER_HOUR = 10
WINDOW_SECONDS = 3600


def alternating_listings(cases: list[AnswerCase]) -> Iterator[AnswerCase]:
    by_listing: dict[UUID, deque[AnswerCase]] = defaultdict(deque)
    for case in cases:
        by_listing[case.listing_id].append(case)
    listings = deque(by_listing.values())
    while listings:
        pending = listings.popleft()
        yield pending.popleft()
        if pending:
            listings.append(pending)


class AnswerPacer:
    def __init__(
        self, clock: Callable[[], float], sleep: Callable[[float], None], out: TextIO
    ) -> None:
        self.clock = clock
        self.sleep = sleep
        self.out = out
        self.started_by_listing: dict[UUID, deque[float]] = defaultdict(deque)

    def ask(self, services: Services, case: AnswerCase) -> tuple[dict[str, Any], float]:
        listing_id = case.listing_id
        starts = self.started_by_listing[listing_id]
        while True:
            if len(starts) == QUESTIONS_PER_LISTING_PER_HOUR:
                self.wait(listing_id, starts.popleft() + WINDOW_SECONDS - self.clock())
            started = self.clock()
            starts.append(started)
            try:
                question = services.ask(listing_id, case.question)
            except RequestFailed as error:
                retry_after = error.retry_after
                if error.status_code != 429 or error.code != "rate_limited" or not retry_after:
                    raise
                # The server also counts questions asked before this run.
                starts.pop()
                self.wait(listing_id, retry_after)
            else:
                return question, self.clock() - started

    def wait(self, listing_id: UUID, seconds: float) -> None:
        if seconds > 0:
            print(
                f"Waiting {ceil(seconds)} s before asking on listing {listing_id}.",
                file=self.out,
                flush=True,
            )
            self.sleep(seconds)
