# Spec 002: bids, reserve and close rules

## 1. Goal

Let signed-in users bid on a live listing under strict, race-free rules, and give listing-service one idempotent operation that closes an auction and decides the outcome. Listing-service only; the worker that calls the close operation on time is spec 005.

Builds on 001. Implements `docs/spec.md` section 5 (bid and close rows) and section 6 (`bids`).

```mermaid
sequenceDiagram
    participant A as Bidder A
    participant B as Bidder B
    participant L as listing-service
    participant DB as Postgres
    A->>L: POST bid 5,000
    B->>L: POST bid 5,000
    L->>DB: lock listing row (A)
    Note over DB: B waits on the lock
    L->>DB: insert bid, current_price = 5,000, outbox bid.placed
    L-->>A: 201
    L->>DB: lock listing row (B), re-read current_price
    L-->>B: 409 bid_too_low, minimum_bid 5,100
```

## 2. Functional requirements

- **B-1.a** Bidding needs a session. The seller gets `403 own_listing`. The listing must be `live`.
- **B-2.a** The minimum bid is `starting_price` when there are no bids, otherwise `current_price + 500` (NIS, B-2). A lower amount returns `409 bid_too_low` with `minimum_bid` in the body. Amounts are whole dollars.
- **B-2.b** The current highest bidder cannot bid again: `409 already_highest_bidder`.
- **B-3.a** A bid is accepted only if the time is strictly before `ends_at`. At or after it, or on a listing that is not `live`: `409 auction_closed`. This holds whether or not the close operation has run.
- **B-4.a** The check and the write happen in one transaction that holds a row lock on the listing. The transaction inserts the bid, updates `current_price`, `bid_count` and `highest_bidder_id`, and inserts a `bid.placed` outbox row.
- **B-6.a** Public listing responses gain: `current_price` (null with no bids), `bid_count`, `minimum_bid`, `server_time`, and `reserve_met` when `has_reserve` is true. The reserve amount stays hidden (001 L-R).
- **B-6.b** Bid history for a listing: display name, amount, time; newest first. Public.
- **B-9.a** Close operation. On a `live` listing whose `ends_at` has passed, in one transaction: set `closed`, set `closed_at`, decide the outcome, record the status event, insert an `auction.closed` outbox row.

  | Situation | `outcome` | `winner_id`, `final_price` |
  |---|---|---|
  | No bids | `no_bids` | null |
  | Highest bid below the reserve | `reserve_not_met` | null |
  | Otherwise | `sold` | highest bidder, highest bid |

- **B-10.a** Close on a listing that is already `closed` returns `200` and changes nothing: no second status event, no second outbox row.
- **B-10.b** Close before `ends_at` returns `409 not_due` with `ends_at` in the body. Close on a listing that was never live returns `409 invalid_transition`.
- **B-12.a** `reserve_met` is true when `current_price` is at or above the reserve.
- **L-live** The internal transition to `live` (001) now also inserts a `listing.live` outbox row. The value `closed` is removed from the allowed `to` values of the generic transition route; closing happens only through the close operation.
- **L-10.b** The `max_price` filter compares against `current_price`, or `starting_price` when there are no bids.
- **W-6.a** (should) A user can list the listings they have bid on, each with their highest bid and whether they are currently the highest bidder or, once closed, the winner.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-9 | The concurrency criteria in section 5 run in CI against real Postgres |
| NF-11 | One clock decides every time comparison in this spec, and tests can control it. The bid check and the close check use the same clock |
| NF-14 | A bid is one short transaction: no network call, no call to another service inside it |
| NF-1, NF-24, NF-35 | As in 001: problem+json codes below, authorisation in the service, contract regenerated |

## 4. Interfaces

### Public, under `/api/v1`

| Method and path | Auth | Success | Error codes |
|---|---|---|---|
| `POST /listings/{id}/bids` body `{amount}` | session | `201` bid, plus the listing's new `current_price` and `minimum_bid` | `401 not_authenticated`, `403 own_listing`, `404 listing_not_found`, `409 bid_too_low`, `409 already_highest_bidder`, `409 auction_closed`, `422 validation_error` |
| `GET /listings/{id}/bids` | none | `200` page of bids | `404 listing_not_found` |
| `GET /users/me/bids` | session | `200` listings I bid on | `401 not_authenticated` |

A closed listing's public response also carries `outcome`, and for `sold`: `final_price` and the winner's `display_name`.

### Internal, under `/internal/v1`

| Method and path | Caller | Success | Error codes |
|---|---|---|---|
| `POST /listings/{id}/close` | worker | `200` listing with `outcome` | `404 listing_not_found`, `409 not_due`, `409 invalid_transition` |
| `GET /listings/due` | worker | `200` `{"listing_ids": ["<uuid>", ...]}`: the ids of `live` listings whose `ends_at` has passed, an empty list when there are none | |

### Tables

- New `bids`: `id`, `listing_id`, `bidder_id`, `amount`, `created_at`.
- `listings` gains: `current_price` (null), `bid_count`, `highest_bidder_id` (null), `winner_id` (null), `final_price` (null), `outcome` (null), `closed_at` (null).

### Events

| Event | Payload |
|---|---|
| `bid.placed` | `event_id`, `listing_id`, `bid_id`, `bidder_id`, `amount`, `previous_bidder_id` (null for the first bid), `request_id`, `occurred_at` |
| `listing.live` | `event_id`, `listing_id`, `seller_id`, `ends_at`, `request_id`, `occurred_at` |
| `auction.closed` | `event_id`, `listing_id`, `seller_id`, `outcome`, `winner_id`, `final_price`, `occurred_at` |

## 5. Acceptance criteria

1. **AC-1** First bid below `starting_price` returns `409 bid_too_low` with `minimum_bid` equal to `starting_price`. A bid equal to it returns `201`.
2. **AC-2** With `current_price` 5,000, a bid of 5,099 is rejected with `minimum_bid` 5,100; 5,100 is accepted.
3. **AC-3** The seller bidding returns `403 own_listing`. No session returns `401`.
4. **AC-4** The highest bidder bidding again returns `409 already_highest_bidder`.
5. **AC-5** With the clock one second before `ends_at` a valid bid is accepted; at exactly `ends_at` and after it, `409 auction_closed`, while the listing status is still `live`.
6. **AC-6** A bid on a `draft`, `checking`, `check_failed` or `closed` listing returns `409 auction_closed`, or `404` where 001's visibility rule hides the listing.
7. **AC-7** 20 simultaneous bids of the same valid amount from 20 users: exactly one `201`, nineteen `409 bid_too_low`; `bid_count` is 1.
8. **AC-8** 20 simultaneous bids of 20 different valid amounts: `current_price` ends at the largest accepted amount, `bid_count` equals the number of `201`s, and accepted bids ordered by time have strictly increasing amounts.
9. **AC-9** Each accepted bid leaves exactly one `bid.placed` outbox row; its `previous_bidder_id` is the bidder it displaced. A rejected bid leaves none.
10. **AC-10** Public listing responses show `reserve_met` false below the reserve and true at or above it, and never the reserve amount. A listing with no reserve has no `reserve_met` field.
11. **AC-11** Close with no bids: `closed`, `outcome` `no_bids`, no winner.
12. **AC-12** Close with a highest bid below the reserve: `reserve_not_met`, no winner. At or above the reserve, or with no reserve: `sold`, with the right winner and `final_price`.
13. **AC-13** Close twice: the second call returns `200`; there is one `closed` status event and one `auction.closed` outbox row in total.
14. **AC-14** Close before `ends_at` returns `409 not_due` with `ends_at`. Close on a `draft` returns `409 invalid_transition`.
15. **AC-15** A bid and a close racing at the boundary never produce a `sold` outcome that omits an accepted bid: after both finish, any bid that got `201` is reflected in `final_price` if it was the highest.
16. **AC-16** The transition to `live` leaves one `listing.live` outbox row. The generic transition route rejects `to: closed`.
17. **AC-17** `GET /listings/due` returns a live listing past its `ends_at` and omits one that is not yet due and one that is already closed.
18. **AC-18** Bid history is newest first and contains display names and no emails.

## 6. Out of scope

Anti-sniping (B-11), fair-price position (B-8, in 010), outbid and close emails (009), the scheduler and sweeper that call close (005), the relay that sends outbox rows (003).

## 7. Left to the Builder

How the clock is injected, the lock statement, pagination of bid history, the shape of `GET /users/me/bids` beyond the fields named above.
