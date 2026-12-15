"""Find me a car (spec 015b): `POST /api/v1/listings/find` (FB-1 to FB-8).

agent-service turns the visitor's words into the F-1 filters and, since spec 050.2, the
further constraints, preferences, unsupported wishes and ambiguity; this service applies
every hard condition and requested order before the 200 cap, breaks ties with badges and
request-specific evidence, and explains each result from the listing's own
facts. The model never sees a listing, never writes SQL and writes no word the visitor reads.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import or_
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.vehicle_catalog import vehicle_catalog

from listing import find_registry, find_sort, publication
from listing.agent_client import AgentClient, AgentUnavailable
from listing.auth import optional_user
from listing.catalog_evidence import (
    CatalogSnapshot,
    catalog_evidence_for_listings,
    catalog_snapshot,
    catalog_value_subquery,
)
from listing.clock import Clock, ClockFn
from listing.db import run_with_session
from listing.find_criteria import Search, additional_criteria
from listing.find_family import FAMILY_CATALOG_KEYS, FamilyFit, family_fit, read_family_request
from listing.find_guidance import (
    MAX_ALTERNATIVES,
    alternative,
    clarification,
    notices,
    relaxable_keys,
)
from listing.find_watch import selling_watch, watch_of
from listing.find_why import HORSEPOWER, ListingFacts, catalog_keys, why_line
from listing.guest_quota import (
    GuestLimits,
    Purpose,
    guest_keys,
    reserve,
)
from listing.listing_evidence import badges_of
from listing.listing_filters import (
    catalog_conditions,
    constraint_conditions,
    current_price,
    preference_count,
    preference_score,
    seat_count,
)
from listing.listings import listings_with_sellers, public_cards, rank_order
from listing.model_gate import ModelBusy, ModelGate
from listing.models import (
    FindRanking,
    FindRequest,
    FindStatus,
    Gearbox,
    Listing,
    ListingStatus,
    Publication,
    User,
)
from listing.rate_limit import check_hourly_limit, lock_requester
from listing.schemas import (
    FindChoice,
    FindConstraints,
    FindFilters,
    FindFiltersResult,
    FindIn,
    FindOut,
    FindPreferences,
    FindPurpose,
    FindResultOut,
    FindSort,
    FindWatch,
    UnsupportedRequest,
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
from listing.trust_rank import badge_strength, documentation_strength

router = APIRouter(tags=["find"])

log = logging.getLogger("listing.find")

MAX_CANDIDATES = 200  # FB-3: spec 004's limit for card ranking
CANDIDATE_BATCH_SIZE = 500
MAX_RESULTS = 5
RRF_CONSTANT = 60  # FB-5: as spec 004's R-4
FIND_RETRY_AFTER_SECONDS = 10
SELL_INTENT = "sell"
# 065F, ADR 017: a city car is read as the small car preference, never asked about.
CITY_TOPIC = "city"
# 056I: a watch keeps only its normalized criteria, in the visitor's tab. Its request row
# still counts toward the limits, so it holds this fixed marker in place of the words.
WATCH_REQUEST_TEXT = "[watch]"


# ---------- who is asking (FB-1, 056 Demo A) ----------


def open_find_request(
    db: Session,
    visitor: User | None,
    request: Request,
    text: str,
    now: datetime,
    purpose: Purpose,
) -> FindRequest:
    """FB-1, as QA-2: check the limit and store the request, in one transaction. A signed-in
    user is counted by account; a guest by the guest quotas (056 Demo A), where a watch parse
    draws on the search allowance (056I). The request stays `failed` until results are
    stored, so a request that dies midway reads as one. A watch's words are never stored,
    not even for a request that fails."""
    settings = request.app.state.settings
    hashed = None
    if visitor is not None:
        limit = settings.find_rate_limit_per_hour
        lock_requester(db, f"user:{visitor.id}")
        check_hourly_limit(
            db,
            FindRequest.created_at,
            FindRequest.user_id == visitor.id,
            now,
            limit,
            f"At most {limit} searches an hour.",
        )
    else:
        keys = guest_keys(request)
        hashed = keys.address_key
        reserve(db, keys, purpose, now, GuestLimits.from_settings(settings))
    find_request = FindRequest(
        id=uuid.uuid4(),
        user_id=visitor.id if visitor is not None else None,
        address_hash=hashed,
        text=WATCH_REQUEST_TEXT if purpose is Purpose.watch else text,
        status=FindStatus.failed.value,
        created_at=now,
    )
    db.add(find_request)
    db.commit()
    return find_request


# ---------- candidates and the blend (FB-3 to FB-5) ----------


@dataclass(frozen=True)
class Candidate:
    """One eligible listing before ranking. `badges` is the badge part of its trust rank
    (C-16) and `documentation` the rest. `preference` counts every preference and signal it
    meets, `lower_priced` says it earned the affordability point (065F), and `evidence` is
    the request's own evidence that orders cars meeting as many: sports evidence and family
    evidence (065P, 065Q)."""

    id: uuid.UUID
    ends_at: datetime | None
    preference: int
    price: int = 0
    year: int | None = None
    mileage: int | None = None
    badges: int = 0
    documentation: int = 0
    evidence: tuple[int, ...] = ()
    revision: int | None = None
    lower_priced: bool = False


def catalog_snapshot_for(db: Session, search: Search, stale_days: int) -> CatalogSnapshot | None:
    """The catalog load, read only when the search uses catalog evidence: the performance
    signal's or a sports search's horsepower (063C, 065P) and the family evidence (065Q)."""
    needed = search.uses_catalog or wants_power(search) or search.family
    return catalog_snapshot(db, stale_days) if needed else None


@dataclass(frozen=True)
class Matches:
    prefix: list[Candidate]
    total: int


def eligible_candidates(db: Session, search: Search, now: datetime, stale_days: int) -> Matches:
    """Count every eligible listing and select the requested prefix across all live cars
    (065P). An auction whose time has run out is left out even before the close job marks
    it closed. The sports rules, the family evidence and the computed signals run in Python
    on every eligible row, so the order is decided over the whole inventory before any
    display limit. The query reads a few compact columns, the car only when the sports
    rules need it. The preliminary session closes before the card call."""
    published = publication.mode(db) == "live"
    snapshot = catalog_snapshot_for(db, search, stale_days)
    preference = preference_score(search.preferences, published, snapshot).label("preference")
    rank = Publication.rank_key if published else Listing.rank_key
    columns = [
        Listing.id,
        Listing.ends_at,
        Listing.car_year,
        Listing.mileage,
        preference,
        current_price.label("price"),
        rank.label("rank_key"),
    ]
    if published:
        columns.append(Publication.revision)
    if needs_car(search):
        columns.append(Listing.car)
    if wants_power(search) and snapshot is not None:
        # The catalog's current horsepower, never the listing's saved copy (063A freshness).
        columns.append(catalog_value_subquery(HORSEPOWER, snapshot).label("power"))
    query = (
        listings_with_sellers(ListingStatus.live.value, search.filters, published)
        .with_only_columns(*columns)
        .where(*constraint_conditions(search.constraints))
        .where(*catalog_conditions(search.constraints, snapshot))
        .where(or_(Listing.ends_at.is_(None), Listing.ends_at > now))
        .order_by(*rank_order(published))
    )
    candidates: list[Candidate] = []
    total = 0
    key = order_key(search.sort)
    # Bound the catalog lookup and release car JSON after each batch.
    for batch in db.execute(query.execution_options(yield_per=CANDIDATE_BATCH_SIZE)).partitions():
        rows = [row for row in batch if meets_sports_condition(row, search)]
        fits = family_fits(db, [row.id for row in rows], snapshot) if search.family else {}
        eligible = [
            candidate_of(row, search, published, fits.get(row.id))
            for row in rows
            if not search.family or row.id in fits
        ]
        total += len(eligible)
        candidates.extend(eligible)
        # A row outside the best 200 so far cannot enter the final prefix. The
        # affordability signal alone needs the full distribution before scoring.
        if not wants_affordability(search):
            candidates.sort(key=key)
            del candidates[MAX_CANDIDATES:]
    if wants_affordability(search):
        candidates = with_affordability(candidates)
        candidates.sort(key=key)
    return Matches(candidates[:MAX_CANDIDATES], total)


def family_fits(
    db: Session, listing_ids: list[uuid.UUID], snapshot: CatalogSnapshot | None
) -> dict[uuid.UUID, FamilyFit]:
    """065Q: the listings the catalog shows to be family cars, with that evidence. A family
    search always has a snapshot, so this only guards the type."""
    if snapshot is None or not listing_ids:
        return {}
    evidence = catalog_evidence_for_listings(db, listing_ids, snapshot, FAMILY_CATALOG_KEYS)
    fits = {listing_id: family_fit(found) for listing_id, found in evidence.items()}
    return {listing_id: fit for listing_id, fit in fits.items() if fit is not None and fit.suitable}


def wants_performance(search: Search) -> bool:
    return "performance" in search.signals


def wants_power(search: Search) -> bool:
    """Known horsepower is evidence for a performance wish and for a sports search."""
    return wants_performance(search) or search.sports is not None


def wants_affordability(search: Search) -> bool:
    return "affordability" in search.signals


def needs_car(search: Search) -> bool:
    return has_sports_condition(search) or wants_performance(search)


def with_affordability(candidates: list[Candidate]) -> list[Candidate]:
    """065F: a car priced at or below the lower median of every car meeting the hard
    conditions earns the affordability point, unless it is the dearest of them, so one car
    or equal prices earn nothing. No budget is assumed: only current prices are compared."""
    prices = sorted(candidate.price for candidate in candidates)
    if not prices:
        return candidates
    lower_median, highest = prices[(len(prices) - 1) // 2], prices[-1]
    return [
        replace(candidate, preference=candidate.preference + 1, lower_priced=True)
        if candidate.price <= lower_median and candidate.price < highest
        else candidate
        for candidate in candidates
    ]


def candidate_of(row: Any, search: Search, published: bool, fit: FamilyFit | None) -> Candidate:
    """A row with its badge strength and the request's own evidence. With performance
    asked for, a reviewed performance variant (048 sports rules) earns a preference point."""
    preference = row.preference
    if wants_performance(search):
        preference += sporty_model(row.car, SportsRequest.sports) is not None
    rank_key = row.rank_key if row.rank_key is not None else -1
    return Candidate(
        id=row.id,
        ends_at=row.ends_at,
        preference=preference,
        price=row.price,
        year=row.car_year,
        mileage=row.mileage,
        badges=badge_strength(rank_key, published),
        documentation=documentation_strength(rank_key, published) if rank_key >= 0 else -1,
        evidence=sports_evidence(row, search) + (fit.evidence if fit is not None else ()),
        revision=getattr(row, "revision", None),
    )


def sports_evidence(row: Any, search: Search) -> tuple[int, ...]:
    """065P: what makes one fun car better than another: a verified sports model, a
    manual gearbox, then known horsepower. Price and colour are never evidence. A manual
    gearbox only ranks; it excludes nothing unless it was required."""
    if not wants_power(search):
        return ()
    car = row.car
    verified = sporty_model(car, SportsRequest.sports) is not None
    manual = (car.get("specs") or {}).get("gearbox") == Gearbox.manual.value
    return (int(verified), int(manual), getattr(row, "power", None) or 0)


def order_key(sort: FindSort) -> Callable[[Candidate], tuple[Any, ...]]:
    """065P: compare requested values across all eligible cars before breaking ties."""
    if sort == find_sort.RELEVANCE:
        return relevance_key
    return lambda candidate: (sort_value(candidate, sort), *relevance_key(candidate))


def relevance_key(candidate: Candidate) -> tuple[int, ...]:
    return (
        -candidate.badges,
        -candidate.preference,
        *(-value for value in candidate.evidence),
    )


def sort_value(candidate: Candidate, sort: FindSort) -> tuple[bool, int]:
    """The requested value, smaller first, with unknown last. A price of zero is known."""
    field, direction = SORT_FIELDS[sort]
    value = getattr(candidate, field)
    if value is None:
        return True, 0
    return False, value * direction


# 065P: each explicit order's candidate field and direction (1 ascending, -1 descending).
SORT_FIELDS: dict[str, tuple[str, int]] = {
    "price_asc": ("price", 1),
    "price_desc": ("price", -1),
    "year_desc": ("year", -1),
    "year_asc": ("year", 1),
    "mileage_asc": ("mileage", 1),
    "mileage_desc": ("mileage", -1),
    "documentation_desc": ("documentation", -1),
}


def has_sports_condition(search: Search) -> bool:
    return search.sports is not None or search.constraints.exclude_category is not None


def meets_sports_condition(row: Any, search: Search) -> bool:
    """048 S2, B038: "no sports cars" needs a known model that no sports rule names."""
    if not has_sports_condition(search):
        return True
    car = row.car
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
    scored.sort(key=lambda item: (-item[0], item[1].ends_at is None, item[1].ends_at, item[1].id))
    return [row.id for _score, row in scored]


def rank_candidates(
    agent: AgentClient, query: str, candidates: list[Candidate]
) -> tuple[list[uuid.UUID], FindRanking]:
    """FB-4, FB-8: similarity breaks remaining relevance ties. Fall back to the
    candidates’ own order when the card call fails."""
    own_order = [row.id for row in candidates]
    if not candidates:
        return own_order, FindRanking.trust_only
    try:
        revisions = {row.id: row.revision for row in candidates if row.revision}
        if revisions:
            card_order = agent.rank_listing_cards(query, own_order, revisions=revisions)
            if not card_order:
                return own_order, FindRanking.trust_only
        else:
            card_order = agent.rank_listing_cards(query, own_order)
    except AgentUnavailable:
        log.warning("card ranking failed, trust rank only")
        return own_order, FindRanking.trust_only
    return by_relevance(blend(candidates, card_order), candidates), FindRanking.blended


def by_relevance(ordered_ids: list[uuid.UUID], candidates: list[Candidate]) -> list[uuid.UUID]:
    """The blend reordered, stably, by badges, preferences met and the request's evidence."""
    priority = {row.id: relevance_key(row) for row in candidates}
    return sorted(ordered_ids, key=priority.__getitem__)


# ---------- the results (FB-6, FB-7) ----------


def results(
    db: Session,
    listing_ids: list[uuid.UUID],
    search: Search,
    language: str,
    now: datetime,
    stale_days: int,
    lower_priced: frozenset[uuid.UUID] = frozenset(),
) -> list[FindResultOut]:
    """The browse card of each listing, in the given order, with its "why" line. Every
    hard condition, the family evidence included, is checked again against the listing as
    it is now. `lower_priced` are the cars that earned the affordability point (065F)."""
    if not listing_ids:
        return []
    snapshot = catalog_snapshot_for(db, search, stale_days)
    query = (
        listings_with_sellers(
            ListingStatus.live.value, search.filters, publication.mode(db) == "live"
        )
        .add_columns(seat_count())
        .where(Listing.id.in_(listing_ids), *constraint_conditions(search.constraints))
        .where(*catalog_conditions(search.constraints, snapshot))
        .where(or_(Listing.ends_at.is_(None), Listing.ends_at > now))
        .with_for_update(read=True, of=Listing)
    )
    rows = db.execute(query).all()
    fits = family_fits(db, listing_ids, snapshot) if search.family else {}
    by_id = {
        listing.id: (listing, seller, seats)
        for listing, seller, seats in rows
        if meets_sports_condition(listing, search) and (not search.family or listing.id in fits)
    }
    ordered = [by_id[listing_id] for listing_id in listing_ids if listing_id in by_id]
    cards = public_cards(db, [(listing, seller) for listing, seller, _seats in ordered], now)
    badges = badges_of(db, listing_ids)
    keys = catalog_keys(search)
    evidence = (
        catalog_evidence_for_listings(db, by_id, snapshot, keys)
        if snapshot is not None and by_id and keys
        else {}
    )
    return [
        FindResultOut(
            listing=card,
            why=why_line(
                language,
                search.filters,
                ListingFacts(
                    car=listing.car,
                    price=listing.current_price
                    if listing.current_price is not None
                    else listing.starting_price,
                    seats=seats,
                    badges=badges[listing.id],
                    mileage=listing.mileage,
                    catalog=evidence.get(listing.id, {}),
                    lower_priced=listing.id in lower_priced,
                    family=fits.get(listing.id),
                ),
                search.sports,
                search.constraints,
                search.preferences,
            ),
        )
        for card, (listing, _seller, seats) in zip(cards, ordered, strict=True)
    ]


def store_watch_result(db: Session, find_request: FindRequest, language: str) -> None:
    """056I: a watch request ends `ok` with no filters, results or ranking of its own words;
    the parser's values can echo them, as an unknown make does."""
    find_request.filters = {}
    find_request.language = language
    find_request.result_ids = []
    find_request.status = FindStatus.ok.value
    db.commit()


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


def find_unavailable() -> ProblemError:
    return ProblemError(
        503,
        "find_unavailable",
        "Finding cars is unavailable. Try again later.",
        headers={"Retry-After": str(FIND_RETRY_AFTER_SECONDS)},
    )


def filters_from_agent(agent: AgentClient, text: str, purpose: FindPurpose) -> FindFiltersResult:
    """FB-8: agent-service's 503 and 502 both reach the visitor as 503 find_unavailable, as
    does a search that finds every model slot taken (056 Demo A)."""
    try:
        return agent.find_filters(text, purpose)
    except AgentUnavailable as exc:
        raise find_unavailable() from exc


def without_guessed_body_type(wanted: FindFiltersResult) -> FindFiltersResult:
    """A sports car request that names no body type: the filter model's body type is its
    guess (a sports car is a coupe), and it would drop hot hatches and roadsters."""
    filters = wanted.filters.model_copy(update={"body_type": None})
    return wanted.model_copy(update={"filters": filters})


def read_city_car(wanted: FindFiltersResult) -> FindFiltersResult:
    """065F, ADR 017: a city car, wished for or demanded, ranks small cars higher and is
    never asked about, since no listing evidence defines one."""
    if not any(request.topic == CITY_TOPIC for request in wanted.unsupported):
        return wanted
    unsupported = [request for request in wanted.unsupported if request.topic != CITY_TOPIC]
    signals = list(wanted.preferences.signals or [])
    preferences = wanted.preferences.model_copy(
        update={"signals": signals if "compact" in signals else [*signals, "compact"]}
    )
    return wanted.model_copy(update={"unsupported": unsupported, "preferences": preferences})


def prepared_search(
    text: str, wanted: FindFiltersResult, sports: SportsRequest | None
) -> tuple[FindFiltersResult, Search]:
    """The request after the local rules, as a search."""
    if sports is not None and not names_body_type(text):
        wanted = without_guessed_body_type(wanted)
    wanted, family = read_family_request(read_city_car(wanted))
    return wanted, search_of(wanted, sports, family)


def search_of(
    wanted: FindFiltersResult, sports_in_words: SportsRequest | None, family: bool
) -> Search:
    """The visitor's own sports words win; otherwise the filter model's category, which
    names the same reviewed rules. No order asked for is the default order."""
    category = wanted.constraints.category
    sports = sports_in_words or (SportsRequest(category) if category else None)
    return Search(
        filters=wanted.filters,
        constraints=wanted.constraints,
        preferences=wanted.preferences,
        sports=sports,
        family=family,
        sort=wanted.sort or find_sort.RELEVANCE,
    )


def alternatives(
    db: Session, search: Search, wanted: FindFiltersResult, now: datetime, stale_days: int
) -> list[FindChoice]:
    """048 S6: with no exact match, up to three searches that each drop one named condition
    and still find a car. Offered only; never run for the visitor."""
    found: list[FindChoice] = []
    for key in relaxable_keys(search, wanted.language):
        if len(found) == MAX_ALTERNATIVES:
            break
        if eligible_candidates(db, search.without(key), now, stale_days).total:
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
async def find_cars(body: FindIn, request: Request, clock: Clock) -> FindOut:
    """FB-1 to FB-8. No sign-in needed. The limit is checked and the request stored before
    any model work; then the search waits for a model slot (056 Demo A) without holding a
    thread or a database connection."""
    # Each database step takes a session of its own, so searches in line or stalled on the
    # model leave every request session to browsing and bids (056 Demo F, F3).
    started = time.monotonic()
    find_request = await run_with_session(
        request, open_visitor_request, request, body.text, clock(), Purpose(body.purpose)
    )
    gate: ModelGate = request.app.state.model_gate
    try:
        async with gate.slot():
            return await answer_find_request(body, request, clock, find_request, started)
    except ModelBusy as exc:
        raise find_unavailable() from exc


def open_visitor_request(
    db: Session, request: Request, text: str, now: datetime, purpose: Purpose
) -> FindRequest:
    """Who is asking and the stored request, in one transaction on one session."""
    return open_find_request(db, optional_user(request, db), request, text, now, purpose)


async def answer_find_request(
    body: FindIn,
    request: Request,
    clock: ClockFn,
    find_request: FindRequest,
    started: float,
) -> FindOut:
    """Everything after the limit: the filters, the candidates, the ranking, the results.
    Model calls run in the gate's threads, database steps each in a session of their own."""
    agent: AgentClient = request.app.state.agent_client
    gate: ModelGate = request.app.state.model_gate
    wanted, sports = await gate.run(interpret, agent, body.text, body.purpose)
    if body.purpose == "watch":
        return await run_with_session(
            request, store_watch_request, body.text, wanted, sports, find_request
        )

    selling = wanted.intent == SELL_INTENT
    if selling:
        # Spec 024 SL-3: the visitor is selling, so nothing is searched and the web opens
        # the sell chat; the request is still stored and counted. No question, alternative
        # or notice goes with it (spec 050.2).
        wanted = FindFiltersResult(
            filters=FindFilters(), query="", language=wanted.language, intent=SELL_INTENT
        )
        sports = None
    wanted, search = prepared_search(body.text, wanted, sports)
    question = None if selling else clarification(search, wanted)
    searched = not selling and question is None
    stale_days = request.app.state.settings.registry_stale_days
    # Only similarity requires a preliminary read. All other orders are decided
    # once, in the final database step, without a card call.
    ranked = None
    if searched and wanted.query.strip() and search.sort == find_sort.RELEVANCE:
        pool = await run_with_session(request, eligible_candidates, search, clock(), stale_days)
        ordered_ids, ranking = await gate.run(rank_candidates, agent, wanted.query, pool.prefix)
        ranked = Ranked(pool.prefix, ordered_ids, ranking)
    finished = await run_with_session(
        request,
        finish_search,
        find_request,
        wanted,
        search,
        searched,
        ranked,
        clock,
        stale_days,
    )
    log.info(
        "find request",
        extra={
            "duration_ms": round((time.monotonic() - started) * 1000),
            "candidates": min(finished.total, MAX_CANDIDATES),
            "matches": finished.total,
            "sort": search.sort,
            "family": search.family,
            "results": len(finished.found),
            "more": len(finished.more),
            "ranking": finished.ranking.value,
            "clarification": question is not None,
            "alternatives": len(finished.alternatives),
            "sports_rules": RULES_VERSION,
            "catalog_revision": vehicle_catalog().revision,
            "catalog_groups": len(search.constraints.catalog or []),
            "catalog_preferences": len(search.preferences.catalog or []),
            "signals": len(search.signals),
        },
    )
    return FindOut(
        intent=wanted.intent,
        filters=wanted.filters,
        language=wanted.language,
        ranking=finished.ranking.value,
        results=finished.found,
        more=finished.more,
        criteria=[] if selling else additional_criteria(search, wanted.language),
        clarification=question,
        alternatives=finished.alternatives,
        notices=notices(
            search,
            wanted.language,
            wanted.unsupported,
            bool(finished.found),
            partial=finished.partial,
        )
        + find_sort.notices(search.sort, wanted.language, finished.total)
        if searched
        else [],
        watch=eligible_watch(search, wanted) if searched else None,
        sort=search.sort,
        total_matches=finished.total,
        family=search.family,
    )


def is_partial_match(
    search: Search, candidates: list[Candidate], found: list[FindResultOut]
) -> bool:
    """065F: whether no car shown meets every preference, so the cards show trade-offs."""
    wanted = preference_count(search.preferences)
    met = {candidate.id: candidate.preference for candidate in candidates}
    return bool(found) and wanted > 0 and max(met.get(r.listing.id, 0) for r in found) < wanted


@dataclass(frozen=True)
class Ranked:
    """The input and output of the optional card ranking."""

    candidates: list[Candidate]
    ordered_ids: list[uuid.UUID]
    ranking: FindRanking


@dataclass(frozen=True)
class FinishedSearch:
    """What a search shows once ranked: the best results and the rest, every eligible
    match counted (065P), the alternatives to an empty search, the ranking used, and
    whether no car shown meets every preference (065F), all read from the same candidates."""

    found: list[FindResultOut]
    more: list[FindResultOut]
    total: int
    alternatives: list[FindChoice]
    ranking: FindRanking
    partial: bool


def finish_search(
    db: Session,
    find_request: FindRequest,
    wanted: FindFiltersResult,
    search: Search,
    searched: bool,
    ranked: Ranked | None,
    clock: ClockFn,
    stale_days: int,
) -> FinishedSearch:
    """After the card ranking, in one transaction: the results as they stand now, the
    alternatives when a search matched nothing, and the stored request. When the listings
    changed since ranking, the order, the count, the affordability reasons and the partial
    notice all come from the refreshed candidates. A card dropped by the final check (a
    listing that closed or changed in between) is not counted either."""
    fresh = eligible_candidates(db, search, clock(), stale_days) if searched else Matches([], 0)
    candidates, total = fresh.prefix, fresh.total
    if ranked is not None and ranked.candidates == candidates:
        ordered_ids, ranking = ranked.ordered_ids, ranked.ranking
    else:
        ordered_ids, ranking = [row.id for row in candidates], FindRanking.trust_only
    lower_priced = frozenset(row.id for row in candidates if row.lower_priced)
    matches = results(db, ordered_ids, search, wanted.language, clock(), stale_days, lower_priced)
    total -= len(ordered_ids) - len(matches)
    found, more = matches[:MAX_RESULTS], matches[MAX_RESULTS:]
    offered = (
        alternatives(db, search, wanted, clock(), stale_days) if searched and not found else []
    )
    db.add(find_request)  # stored by an earlier step's session, now closed
    store_results(db, find_request, wanted, found, ranking)
    partial = is_partial_match(search, candidates, found)
    return FinishedSearch(found, more, total, offered, ranking, partial)


def store_watch_request(
    db: Session,
    text: str,
    wanted: FindFiltersResult,
    sports: SportsRequest | None,
    find_request: FindRequest,
) -> FindOut:
    db.add(find_request)  # stored by an earlier step's session, now closed
    return answer_watch_request(text, wanted, sports, db, find_request)


def interpret(
    agent: AgentClient, text: str, purpose: FindPurpose
) -> tuple[FindFiltersResult, SportsRequest | None]:
    """The one parse of the words: the local order and registry rules first, then the
    filter model for whatever words they leave, unless the sports rules cover them all. An
    order in the words wins over one the filter model reads (065P). A watch's
    purpose goes with them, so agent-service keeps none of its words (056I)."""
    order = find_sort.read_sort(text)
    registry = find_registry.extract(order.remaining)
    remaining = registry.remaining
    sports = sports_request_of(remaining)
    if not remaining or (sports is not None and is_standalone_sports_request(remaining)):
        # Local rules cover the whole request, leaving no free words to rank.
        wanted = FindFiltersResult(filters=FindFilters(), query="", language=request_language(text))
    else:
        wanted = filters_from_agent(agent, remaining, purpose)
    if registry.mixed_alternatives:
        wanted.unsupported.append(UnsupportedRequest(topic="combined_alternatives", required=True))
    if registry.required:
        wanted.constraints = FindConstraints.model_validate(
            {**wanted.constraints.model_dump(), **registry.required}
        )
    if registry.preferred:
        wanted.preferences = FindPreferences.model_validate(
            {**wanted.preferences.model_dump(), **registry.preferred}
        )
    if order.sort is not None:
        wanted.sort = order.sort
    return wanted, sports


def eligible_watch(search: Search, wanted: FindFiltersResult) -> FindWatch | None:
    """056I: the search offered as a watch only when it can be one exactly as it stands, so
    Watch this search needs no second parse."""
    watch = watch_of(search, wanted, None)
    return watch if watch.status == "ready" else None


def answer_watch_request(
    text: str,
    wanted: FindFiltersResult,
    sports: SportsRequest | None,
    db: Session,
    find_request: FindRequest,
) -> FindOut:
    """056I: the words as a new-listing watch. Nothing is searched, ranked or sold, and no
    current match is needed; the request is stored and counted like a search."""
    if wanted.intent == SELL_INTENT:
        watch = selling_watch(wanted.language)
        wanted = FindFiltersResult(filters=FindFilters(), query="", language=wanted.language)
    else:
        wanted, search = prepared_search(text, wanted, sports)
        watch = watch_of(search, wanted, clarification(search, wanted))
    store_watch_result(db, find_request, wanted.language)
    log.info("find watch", extra={"status": watch.status, "reason": watch.reason})
    return FindOut(
        intent="find",
        filters=wanted.filters,
        language=wanted.language,
        ranking=FindRanking.trust_only.value,
        results=[],
        watch=watch,
    )
