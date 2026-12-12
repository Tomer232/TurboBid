"""Find me a car (spec 015b): `POST /api/v1/listings/find` (FB-1 to FB-8).

agent-service turns the visitor's words into the F-1 filters and, since spec 050.2, the
further constraints, preferences, unsupported wishes and ambiguity; this service applies
every hard condition before the 200 cap, ranks what is left (preferences first, then card
similarity blended with the trust rank), and explains each result from the listing's own
facts. The model never sees a listing, never writes SQL and writes no word the visitor reads.
"""

from __future__ import annotations

import hashlib
import logging
import time
import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentClient, AgentUnavailable
from listing.auth import DB, OptionalUser
from listing.clock import Clock
from listing.find_criteria import Search, additional_criteria
from listing.find_guidance import (
    MAX_ALTERNATIVES,
    alternative,
    clarification,
    notices,
    relaxable_keys,
)
from listing.find_why import ListingFacts, why_line
from listing.listing_evidence import badges_of
from listing.listing_filters import constraint_conditions, preference_score, seat_count
from listing.listings import RANK_ORDER, listings_with_sellers, public_cards
from listing.models import FindRanking, FindRequest, FindStatus, Listing, ListingStatus, User
from listing.rate_limit import check_hourly_limit, lock_requester
from listing.schemas import (
    FindChoice,
    FindFilters,
    FindFiltersResult,
    FindIn,
    FindOut,
    FindResultOut,
)
from listing.sports_cars import (
    RULES_VERSION,
    SportsRequest,
    is_standalone_sports_request,
    names_body_type,
    request_language,
    sports_request_of,
    sporty_model,
)

router = APIRouter(tags=["find"])

log = logging.getLogger("listing.find")

MAX_CANDIDATES = 200  # FB-3: spec 004's limit for card ranking
MAX_RESULTS = 5
RRF_CONSTANT = 60  # FB-5: as spec 004's R-4
FIND_RETRY_AFTER_SECONDS = 10
SELL_INTENT = "sell"


# ---------- who is asking (FB-1) ----------


def client_address(request: Request) -> str:
    """Caddy, the one proxy in front of the service, appends the address it saw to
    X-Forwarded-For. Anything to the left of that entry was sent by the client and is never
    trusted. Without the header (a local run, no proxy) the peer's own address is used."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else ""


def address_hash(address: str, salt: str) -> str:
    """FB-1: only this is stored, never the address itself."""
    return hashlib.sha256(f"{salt}{address}".encode()).hexdigest()


def open_find_request(
    db: Session, visitor: User | None, hashed: str | None, text: str, now: datetime, limit: int
) -> FindRequest:
    """FB-1, as QA-2: check the limit and store the request, in one transaction. The request
    stays `failed` until results are stored, so a request that dies midway reads as one."""
    if visitor is not None:
        visitor_key, counted_by = f"user:{visitor.id}", FindRequest.user_id == visitor.id
    else:
        visitor_key, counted_by = f"address:{hashed}", FindRequest.address_hash == hashed
    lock_requester(db, visitor_key)
    check_hourly_limit(
        db, FindRequest.created_at, counted_by, now, limit, f"At most {limit} searches an hour."
    )
    find_request = FindRequest(
        id=uuid.uuid4(),
        user_id=visitor.id if visitor is not None else None,
        address_hash=hashed,
        text=text,
        status=FindStatus.failed.value,
        created_at=now,
    )
    db.add(find_request)
    db.commit()
    return find_request


# ---------- candidates and the blend (FB-3 to FB-5) ----------


def candidates_in_trust_order(db: Session, search: Search, now: datetime) -> list[Any]:
    """Live listings meeting every hard condition, as (id, ends_at, car, preference) rows:
    the most preferences met first, then best trust rank. An auction whose time has run out
    is left out even before the close job marks it closed. The sports rules run in Python,
    so with a sports condition every eligible row is read and checked before the cap, which
    never pads the candidates with other cars. The read transaction ends here, so none is
    open during the card call."""
    preference = preference_score(search.preferences).label("preference")
    query = (
        listings_with_sellers(ListingStatus.live.value, search.filters)
        .with_only_columns(Listing.id, Listing.ends_at, Listing.car, preference)
        .where(*constraint_conditions(search.constraints))
        .where(or_(Listing.ends_at.is_(None), Listing.ends_at > now))
        .order_by(preference.desc(), *RANK_ORDER)
    )
    if not has_sports_condition(search):
        rows = db.execute(query.limit(MAX_CANDIDATES)).all()
    else:
        rows = [row for row in db.execute(query).all() if meets_sports_condition(row.car, search)]
    db.commit()
    return list(rows[:MAX_CANDIDATES])


def has_sports_condition(search: Search) -> bool:
    return search.sports is not None or search.constraints.exclude_category is not None


def meets_sports_condition(car: dict[str, Any], search: Search) -> bool:
    """048 S2, B038: "no sports cars" needs a known model that no sports rule names."""
    if search.sports is not None and sporty_model(car, search.sports) is None:
        return False
    if search.constraints.exclude_category is not None:
        if not car.get("make_en") or not car.get("commercial_name"):
            return False
        return sporty_model(car, SportsRequest.sports) is None
    return True


def blend(candidates: list[Any], card_order: list[uuid.UUID]) -> list[uuid.UUID]:
    """Reciprocal rank fusion of the trust-rank order and the card-similarity order. A
    listing missing from the card ranking keeps only its trust-rank term; ties go to the
    earlier end time."""
    card_rank = {listing_id: rank for rank, listing_id in enumerate(card_order, start=1)}

    def score(trust_rank: int, listing_id: uuid.UUID) -> float:
        fused = 1 / (RRF_CONSTANT + trust_rank)
        if listing_id in card_rank:
            fused += 1 / (RRF_CONSTANT + card_rank[listing_id])
        return fused

    scored = [(score(trust_rank, row.id), row) for trust_rank, row in enumerate(candidates, 1)]
    scored.sort(key=lambda scored_row: (-scored_row[0], scored_row[1].ends_at))
    return [row.id for _score, row in scored]


def rank_candidates(
    agent: AgentClient, query: str, candidates: list[Any]
) -> tuple[list[uuid.UUID], FindRanking]:
    """FB-4, FB-8: the trust-rank order alone when there is no query or card ranking fails.
    Either way a car meeting more preferences stays ahead (048 S4)."""
    trust_order = [row.id for row in candidates]
    if not candidates or not query.strip():
        return trust_order, FindRanking.trust_only
    try:
        card_order = agent.rank_listing_cards(query, trust_order)
    except AgentUnavailable:
        log.warning("card ranking failed, trust rank only")
        return trust_order, FindRanking.trust_only
    return by_preference(blend(candidates, card_order), candidates), FindRanking.blended


def by_preference(ordered_ids: list[uuid.UUID], candidates: list[Any]) -> list[uuid.UUID]:
    preference = {row.id: row.preference for row in candidates}
    return sorted(ordered_ids, key=lambda listing_id: -preference[listing_id])


# ---------- the results (FB-6, FB-7) ----------


def results(
    db: Session, listing_ids: list[uuid.UUID], search: Search, language: str, now: datetime
) -> list[FindResultOut]:
    """The browse card of each listing, in the given order, with its "why" line."""
    rows = db.execute(
        select(Listing, User, seat_count())
        .join(User, User.id == Listing.seller_id)
        .where(Listing.id.in_(listing_ids))
    ).all()
    by_id = {listing.id: (listing, seller, seats) for listing, seller, seats in rows}
    ordered = [by_id[listing_id] for listing_id in listing_ids if listing_id in by_id]
    cards = public_cards(db, [(listing, seller) for listing, seller, _seats in ordered], now)
    badges = badges_of(db, listing_ids)
    return [
        FindResultOut(
            listing=card,
            why=why_line(
                language,
                search.filters,
                ListingFacts(
                    car=listing.car,
                    price=listing.current_price or listing.starting_price,
                    seats=seats,
                    badges=badges[listing.id],
                    mileage=listing.mileage,
                ),
                search.sports,
                search.constraints,
            ),
        )
        for card, (listing, _seller, seats) in zip(cards, ordered, strict=True)
    ]


def store_results(
    db: Session,
    find_request: FindRequest,
    wanted: FindFiltersResult,
    found: list[FindResultOut],
    ranking: FindRanking,
) -> None:
    find_request.filters = wanted.filters.model_dump(mode="json")
    find_request.language = wanted.language
    find_request.result_ids = [str(result.listing.id) for result in found]
    find_request.ranking = ranking.value
    find_request.status = FindStatus.ok.value
    db.commit()


# ---------- the filters ----------


def filters_from_agent(agent: AgentClient, text: str) -> FindFiltersResult:
    """FB-8: agent-service's 503 and 502 both reach the visitor as 503 find_unavailable."""
    try:
        return agent.find_filters(text)
    except AgentUnavailable as exc:
        raise ProblemError(
            503,
            "find_unavailable",
            "Finding cars is unavailable. Try again later.",
            headers={"Retry-After": str(FIND_RETRY_AFTER_SECONDS)},
        ) from exc


def without_guessed_body_type(wanted: FindFiltersResult) -> FindFiltersResult:
    """A sports car request that names no body type: the filter model's body type is its
    guess (a sports car is a coupe), and it would drop hot hatches and roadsters."""
    filters = wanted.filters.model_copy(update={"body_type": None})
    return wanted.model_copy(update={"filters": filters})


def search_of(wanted: FindFiltersResult, sports_in_words: SportsRequest | None) -> Search:
    """The visitor's own sports words win; otherwise the filter model's category, which
    names the same reviewed rules."""
    category = wanted.constraints.category
    sports = sports_in_words or (SportsRequest(category) if category else None)
    return Search(
        filters=wanted.filters,
        constraints=wanted.constraints,
        preferences=wanted.preferences,
        sports=sports,
    )


def alternatives(
    db: Session, search: Search, wanted: FindFiltersResult, now: datetime
) -> list[FindChoice]:
    """048 S6: with no exact match, up to three searches that each drop one named condition
    and still find a car. Offered only; never run for the visitor."""
    found: list[FindChoice] = []
    for key in relaxable_keys(search, wanted.language):
        if len(found) == MAX_ALTERNATIVES:
            break
        if candidates_in_trust_order(db, search.without(key), now):
            choice = alternative(search, key, wanted.language, wanted.query)
            if choice is not None:
                found.append(choice)
    return found


# ---------- route ----------


@router.post(
    "/listings/find",
    response_model=FindOut,
    responses=errors((422, "validation_error"), (429, "rate_limited"), (503, "find_unavailable")),
)
def find_cars(
    body: FindIn, visitor: OptionalUser, db: DB, request: Request, clock: Clock
) -> FindOut:
    """FB-1 to FB-8. No sign-in needed. No transaction is open while agent-service works."""
    started = time.monotonic()
    settings = request.app.state.settings
    hashed = None
    if visitor is None:
        hashed = address_hash(client_address(request), settings.address_hash_salt)
    find_request = open_find_request(
        db, visitor, hashed, body.text, clock(), settings.find_rate_limit_per_hour
    )
    agent: AgentClient = request.app.state.agent_client
    sports = sports_request_of(body.text)
    if sports is not None and is_standalone_sports_request(body.text):
        # Nothing but "sports car" in the words: no filter to fill and nothing for card
        # similarity to add among sporty models, so neither model call is made.
        wanted = FindFiltersResult(
            filters=FindFilters(), query="", language=request_language(body.text)
        )
    else:
        wanted = filters_from_agent(agent, body.text)

    selling = wanted.intent == SELL_INTENT
    if selling:
        # Spec 024 SL-3: the visitor is selling, so nothing is searched and the web opens
        # the sell chat; the request is still stored and counted. No question, alternative
        # or notice goes with it (spec 050.2).
        wanted = FindFiltersResult(
            filters=FindFilters(), query="", language=wanted.language, intent=SELL_INTENT
        )
        sports = None
    elif sports is not None and not names_body_type(body.text):
        wanted = without_guessed_body_type(wanted)
    search = search_of(wanted, sports)
    question = None if selling else clarification(search, wanted)
    searched = not selling and question is None
    candidates = candidates_in_trust_order(db, search, clock()) if searched else []
    ordered_ids, ranking = rank_candidates(agent, wanted.query, candidates)
    found = results(db, ordered_ids[:MAX_RESULTS], search, wanted.language, clock())
    offered = alternatives(db, search, wanted, clock()) if searched and not found else []
    store_results(db, find_request, wanted, found, ranking)
    log.info(
        "find request",
        extra={
            "duration_ms": round((time.monotonic() - started) * 1000),
            "candidates": len(candidates),
            "results": len(found),
            "ranking": ranking.value,
            "clarification": question is not None,
            "alternatives": len(offered),
            "sports_rules": RULES_VERSION,
        },
    )
    return FindOut(
        intent=wanted.intent,
        filters=wanted.filters,
        language=wanted.language,
        ranking=ranking.value,
        results=found,
        criteria=[] if selling else additional_criteria(search, wanted.language),
        clarification=question,
        alternatives=offered,
        notices=notices(search, wanted.language, wanted.unsupported, bool(found))
        if searched
        else [],
    )
