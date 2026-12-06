"""Find me a car (spec 015b): `POST /api/v1/listings/find` (FB-1 to FB-8).

agent-service turns the visitor's words into the F-1 filters; this service runs them,
ranks what is left by card similarity blended with the trust rank, and explains each
result from the listing's own facts. The model never sees a listing and never writes SQL.
"""

from __future__ import annotations

import hashlib
import logging
import math
import time
import uuid
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentClient, AgentUnavailable
from listing.auth import DB, OptionalUser
from listing.clock import Clock
from listing.find_why import ListingFacts, why_line
from listing.listing_evidence import badges_of
from listing.listing_filters import seat_count
from listing.listings import RANK_ORDER, listings_with_sellers, public_cards
from listing.models import FindRanking, FindRequest, FindStatus, Listing, ListingStatus, User
from listing.schemas import FindFilters, FindFiltersResult, FindIn, FindOut, FindResultOut

router = APIRouter(tags=["find"])

log = logging.getLogger("listing.find")

MAX_CANDIDATES = 200  # FB-3: spec 004's limit for card ranking
MAX_RESULTS = 5
RRF_CONSTANT = 60  # FB-5: as spec 004's R-4
RATE_LIMIT_WINDOW = timedelta(hours=1)
FIND_RETRY_AFTER_SECONDS = 10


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


def check_rate_limit(
    db: Session, visitor: User | None, hashed: str | None, now: datetime, limit: int
) -> None:
    """FB-1, as QA-2: every request counts, whatever its status. Retry-After is the wait
    until the oldest of the last `limit` requests is an hour old."""
    counted_by = (
        FindRequest.user_id == visitor.id
        if visitor is not None
        else FindRequest.address_hash == hashed
    )
    recent = db.scalars(
        select(FindRequest.created_at)
        .where(counted_by, FindRequest.created_at > now - RATE_LIMIT_WINDOW)
        .order_by(FindRequest.created_at.desc())
        .limit(limit)
    ).all()
    if len(recent) < limit:
        return
    wait = recent[-1] + RATE_LIMIT_WINDOW - now
    raise ProblemError(
        429,
        "rate_limited",
        f"At most {limit} searches an hour.",
        headers={"Retry-After": str(max(1, math.ceil(wait.total_seconds())))},
    )


def open_find_request(
    db: Session, visitor: User | None, hashed: str | None, text: str, now: datetime, limit: int
) -> FindRequest:
    """Check the limit and store the request, in one transaction. The advisory lock on the
    visitor makes the limit exact when one visitor sends requests in parallel. The request
    stays `failed` until results are stored, so a request that dies midway reads as one."""
    visitor_key = f"user:{visitor.id}" if visitor is not None else f"address:{hashed}"
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext(visitor_key))))
    check_rate_limit(db, visitor, hashed, now, limit)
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


def candidates_in_trust_order(db: Session, filters: FindFilters) -> list[Any]:
    """Live listings matching the filters, best trust rank first, as (id, ends_at) rows.
    The read transaction ends here, so none is open during the card call."""
    query = listings_with_sellers(ListingStatus.live.value, filters).with_only_columns(
        Listing.id, Listing.ends_at
    )
    rows = db.execute(query.order_by(*RANK_ORDER).limit(MAX_CANDIDATES)).all()
    db.commit()
    return list(rows)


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
    """FB-4, FB-8: the trust-rank order alone when there is no query or card ranking fails."""
    trust_order = [row.id for row in candidates]
    if not candidates or not query.strip():
        return trust_order, FindRanking.trust_only
    try:
        card_order = agent.rank_listing_cards(query, trust_order)
    except AgentUnavailable:
        log.warning("card ranking failed, trust rank only")
        return trust_order, FindRanking.trust_only
    return blend(candidates, card_order), FindRanking.blended


# ---------- the results (FB-6, FB-7) ----------


def results(
    db: Session, listing_ids: list[uuid.UUID], wanted: FindFiltersResult, now: datetime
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
                wanted.language,
                wanted.filters,
                ListingFacts(
                    car=listing.car,
                    price=listing.current_price or listing.starting_price,
                    seats=seats,
                    badges=badges[listing.id],
                ),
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
    try:
        wanted = agent.find_filters(body.text)
    except AgentUnavailable as exc:
        raise ProblemError(
            503,
            "find_unavailable",
            "Finding cars is unavailable. Try again later.",
            headers={"Retry-After": str(FIND_RETRY_AFTER_SECONDS)},
        ) from exc

    candidates = candidates_in_trust_order(db, wanted.filters)
    ordered_ids, ranking = rank_candidates(agent, wanted.query, candidates)
    found = results(db, ordered_ids[:MAX_RESULTS], wanted, clock())
    store_results(db, find_request, wanted, found, ranking)
    log.info(
        "find request",
        extra={
            "duration_ms": round((time.monotonic() - started) * 1000),
            "candidates": len(candidates),
            "results": len(found),
            "ranking": ranking.value,
        },
    )
    return FindOut(
        filters=wanted.filters, language=wanted.language, ranking=ranking.value, results=found
    )
