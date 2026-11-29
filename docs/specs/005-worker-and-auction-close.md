# Spec 005: worker and auction close

## 1. Goal

Stand up the worker: one process that consumes the events queue, dispatches each message to a handler, and survives failures and duplicates. Its first real job is closing auctions on time.

Implements `docs/spec.md` section 4 (worker) and section 7 (SQS, EventBridge Scheduler). The worker owns no data; it calls the other services.

```mermaid
flowchart LR
    Q[[events queue]] --> W[worker: dispatch by event_type]
    W -->|listing.live| SCH[EventBridge Scheduler:<br/>one-time schedule at ends_at]
    SCH -->|auction.close message at ends_at| Q
    W -->|auction.close| L[listing-service<br/>POST close]
    SW[sweeper every 30 s] -->|GET due| L
    SW -->|close each| L
    Q -.->|3 failed receives| DLQ[[dead-letter queue]]
```

## 2. Functional requirements

**Consumer framework**

- **W-1** The worker long-polls the events queue and handles up to 5 messages at a time. Each message is `{event_type, payload}` (see `docs/specs/README.md`).
- **W-2** A registry maps `event_type` to a handler. Adding a handler in a later spec means adding one function and one registry entry.
- **W-3** A handler that returns normally deletes its message. A handler that raises leaves the message on the queue; SQS redelivers it and, after 3 receives, moves it to the dead-letter queue. The worker never deletes a message it failed to handle.
- **W-4** A message with an unknown `event_type` or a body that does not parse is not deleted and is logged as an error, so it ends in the dead-letter queue, not in the void.
- **W-5** A handler can extend its message's visibility timeout while it works. The framework offers this; spec 006 needs it for checks that run for minutes.
- **W-6** Calls to other services carry the `request_id` from the payload, time out after 5 seconds by default, and retry twice on timeouts and `5xx` before the handler raises.
- **W-7** On SIGTERM the worker stops taking new messages, lets running handlers finish (up to 30 seconds), then exits.
- **W-8** A small health endpoint reports healthy while the poll loop has run within the last 60 seconds.
- **NF-6.a** Every handler states, in its docstring, why running it twice is harmless. The framework does not deduplicate; safety comes from the handlers and the idempotent routes they call.

**Auction close (B-9, B-10, NF-10)**

- **C-1** `listing.live` handler: create a one-time schedule in EventBridge Scheduler at `ends_at` whose target is the events queue, with message `{event_type: "auction.close", payload: {listing_id}}`. The schedule name is derived from the listing id, and the schedule deletes itself after firing.
- **C-2** Creating a schedule that already exists counts as success (a redelivered `listing.live`).
- **C-3** If `ends_at` is already in the past when `listing.live` is handled, the worker sends the `auction.close` message to the queue straight away.
- **C-4** `auction.close` handler: call listing-service's close route.

  | Response | Action |
  |---|---|
  | `200` | Done |
  | `409 not_due` | The schedule fired early or the end moved. Create a new schedule at the `ends_at` in the response, then done |
  | `404 listing_not_found`, `409 invalid_transition` | Log a warning, done. Retrying cannot help |
  | Timeout or `5xx` after retries | Raise, so the message is redelivered |

- **C-5** (should) Sweeper: every 30 seconds, ask listing-service for due listings and call close on each. It is the safety net if a schedule was never created or never fired.

**Placeholders**

- **P-1** `listing.created`, `bid.placed`, `auction.closed`, `document.added` and `document.removed` get handlers that log the event and return. Specs 006 and 009 replace them.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-7 | No path deletes an unhandled message. Covered by AC-3 and AC-4 |
| NF-10 | With the schedule and the sweeper, an auction closes within 60 seconds of `ends_at` |
| NF-22 | Queue URL, scheduler group, the role the scheduler assumes, region and service URLs come from settings. Credentials come from the environment |
| NF-30 | One JSON log line when a message is received and one when it finishes, with `event_type`, `request_id`, outcome and duration |
| NF-34 | SQS, EventBridge Scheduler and listing-service are mocked in tests |

## 4. Interfaces

**Consumes:** the events queue; listing-service `POST /internal/v1/listings/{id}/close` and `GET /internal/v1/listings/due` (spec 002). The worker is built against that spec's interface and does not need 002 merged to be tested.

**Produces:** EventBridge schedules; `auction.close` messages on the events queue.

| Message | Payload | Sent by |
|---|---|---|
| `auction.close` | `listing_id` | EventBridge Scheduler, or the worker directly (C-3) |

The worker exposes no API except health, so it has no OpenAPI contract.

## 5. Acceptance criteria

1. **AC-1** A message with a registered type reaches its handler with the parsed payload, and is deleted after the handler returns.
2. **AC-2** A handler that raises: the message is not deleted and an error is logged with `event_type` and `request_id`.
3. **AC-3** The same message failing on three receives ends up in the dead-letter queue (with the mocked queue configured for 3 receives).
4. **AC-4** An unknown `event_type` and an unparseable body are each not deleted and each logged as errors.
5. **AC-5** `listing.live` with `ends_at` in the future creates one schedule at that time targeting the events queue with the `auction.close` message for that listing.
6. **AC-6** The same `listing.live` handled twice leaves one schedule and raises no error.
7. **AC-7** `listing.live` with `ends_at` in the past puts an `auction.close` message on the queue and creates no schedule.
8. **AC-8** `auction.close` with listing-service returning `200`: one close call, message deleted.
9. **AC-9** `auction.close` with `409 not_due`: a schedule is created at the returned `ends_at`, message deleted.
10. **AC-10** `auction.close` with `404`: warning logged, message deleted, no retry.
11. **AC-11** `auction.close` with listing-service returning `503` on every attempt: three calls in total (one plus two retries), then the handler raises and the message stays.
12. **AC-12** `auction.close` delivered twice with `200` both times ends with no error (the route is idempotent, spec 002).
13. **AC-13** Outgoing calls carry the payload's `request_id` in `X-Request-Id`.
14. **AC-14** Sweeper: with two due listings reported, close is called for both; a failure on the first does not stop the second.
15. **AC-15** SIGTERM while a handler is running: the handler finishes and its message is deleted before the process exits; no new message is taken.
16. **AC-16** The visibility helper extends the timeout of the message being handled.
17. **AC-17** The placeholder handlers log and delete their messages.
18. **AC-18** The worker has its own CI job; lint and tests run on every PR.

## 6. Out of scope

Running the checks (006), sending emails (009), creating the queue, the dead-letter queue, the scheduler group and its role (011), the outbox relay (003), anti-sniping.

## 7. Left to the Builder

Threads or asyncio, the poll wait time, how handlers are registered, the schedule naming scheme, how the sweeper shares the process with the consumer.
