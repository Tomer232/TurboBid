# Spec 017: a check writes only to its own submission

## 1. Goal

A check that outlives its listing's submission must not change the listing. Today a check that was timed out (016 SK-2), or one still running when the seller submits again, can write badges, facts and document progress onto the listing, and can move a newer submission to `live` with the old check's result. Found in the 016a review (6 Dec 2026).

Each submission gets an attempt number; every call a check makes carries it; listing-service refuses a call whose attempt is not the listing's current one while it is `checking`. Implements `docs/spec.md` section 3 (the checks). Requirements: NF-6, NF-8, C-9, C-15.

```mermaid
sequenceDiagram
    participant S as Seller
    participant L as listing-service
    participant W1 as Check of attempt 1
    participant W2 as Check of attempt 2
    S->>L: submit (attempt 1)
    L-->>W1: listing.created {check_attempt: 1}
    Note over W1: stuck
    L->>L: sweeper: check_failed, check_timeout
    S->>L: submit again (attempt 2)
    L-->>W2: listing.created {check_attempt: 2}
    W1->>L: evaluate {check_attempt: 1}
    L-->>W1: 409 stale_check (W1 acks and stops)
    W2->>L: evaluate, transition live {check_attempt: 2}
    L-->>W2: 200
```

One PR covering listing-service and the worker; they deploy together (011), and the worker tolerates both old and new messages (CA-6).

## 2. Functional requirements

- **CA-1** A listing has `check_attempt`, an integer starting at 0. Submit (including a resubmission after `check_failed`) adds one, in the same transaction as the move to `checking`.
- **CA-2** The `listing.created` event payload gains `check_attempt`, the listing's new value. The internal `GET /internal/v1/listings/{id}` gains `check_attempt`.
- **CA-3** These internal calls take an optional `check_attempt`: `POST /listings/{id}/evaluate`, `POST /listings/{id}/transitions`, `PUT /documents/{id}/check-status`, and `PUT /documents/{id}/reading` (006c). When it is given, the call is accepted only if the listing is `checking` and its `check_attempt` equals the given one; otherwise `409 stale_check`, and nothing is written. The test and the write happen under the same row lock the route already takes (or an equivalent), so a submit cannot slip between them.
- **CA-4** Calls without `check_attempt` behave exactly as today. The live-listing flows (`document.added`, `document.removed`, `badges.reevaluate`) and the sweeper do not send it.
- **CA-5** The worker's `listing.created` flow sends its attempt on every CA-3 call. On `409 stale_check` from any of them it stops the check, logs it at warning with the listing id and both attempts if known, and acks the message: never a retry, never `check_failed`. A document already marked `reading` by a stale check is left as is (the next submit set it `pending` already, CP-1).
- **CA-6** A `listing.created` message without `check_attempt` (sent before this change, still in the queue at deploy) uses the listing's current `check_attempt` from CA-2's route.
- **CA-7** The existing SK-3 handling (a late transition's `409 invalid_transition`, acked) stays for calls without an attempt; with an attempt, a timed-out listing now answers `stale_check` at the first call, so the late check writes nothing.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-6 | Repeating a call of the current attempt behaves as today. Two deliveries of the same `listing.created` (same attempt) are not this spec's problem and behave as today |
| Compatibility | Migration adds `listings.check_attempt integer not null default 0`; additive event field and optional request fields (011 D-5). The old worker against the new service, and the new worker against an old message, both work |
| Cost | No new model call. A stale check stops at its next call instead of running to the end |
| NF-30 | The stale-check log line carries ids and attempt numbers only |
| NF-34 | listing-service tests on real Postgres; worker tests with listing-service and agent-service mocked |

## 4. Interfaces

| Change | Detail |
|---|---|
| Table | `listings.check_attempt integer not null default 0` |
| Event | `listing.created` payload: `+ check_attempt: int` |
| `GET /internal/v1/listings/{id}` | `+ check_attempt: int` |
| `POST /internal/v1/listings/{id}/evaluate` | optional query parameter `?check_attempt=` (integer ≥ 0; built as a query parameter on all four routes, PR #88) |
| `POST /internal/v1/listings/{id}/transitions` | `?check_attempt=` |
| `PUT /internal/v1/documents/{id}/check-status` | `?check_attempt=` |
| `PUT /internal/v1/documents/{id}/reading` (006c) | `?check_attempt=` |
| New error | `409 stale_check` on the four routes, in `contracts/openapi/listing.json`; its body carries the listing's current `check_attempt` |

agent-service is unchanged. Chunks a stale check stores while reading are the same documents re-cut, which is safe to repeat (CK-2); its listing card is never stored, because the card is stored only after an evaluate that would now be refused.

## 5. Acceptance criteria

1. **AC-1** (CA-1, CA-2) Submit, fail, submit again: `check_attempt` is 1 then 2, and each `listing.created` row carries it.
2. **AC-2** (CA-3) For each of the four routes: the current attempt on a `checking` listing succeeds; an older attempt gets `409 stale_check` and writes nothing (badges, facts, document status, listing status unchanged); any attempt on a listing not `checking` gets `409 stale_check`.
3. **AC-3** (CA-4) Each of the four routes without `check_attempt` behaves as before (existing tests stay green unchanged).
4. **AC-4** (the race) Attempt 1 is timed out by the sweeper, the seller submits again, then attempt 1's evaluate and transition to `live` arrive: both get `409 stale_check`, and the listing is still `checking` on attempt 2 with no badges written by attempt 1. Attempt 2 then goes `live`.
5. **AC-5** (CA-5) Worker, mocked services: `stale_check` on the first read's store, on evaluate, and on the transition each end the flow with the message acked, a warning logged, no further call made, and no transition to `check_failed`.
6. **AC-6** (CA-6) A `listing.created` message without `check_attempt` runs the check with the listing's current attempt.

## 6. Out of scope

Cancelling a running check's model calls. Two deliveries of the same attempt. The live-listing flows (they already act only on `live` listings). Changing the sweeper's timeout.

## 7. Left to the Builder

Body or query for `check_attempt` on evaluate (one way for all four routes); where the attempt test lives (a shared helper is expected); how the worker carries the attempt through its steps; the exact log wording.
