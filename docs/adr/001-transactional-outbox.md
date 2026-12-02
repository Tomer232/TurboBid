# ADR 001: events leave a service through an outbox table

**Status:** accepted, 29 Nov 2026

## Context

listing-service changes state and must tell the worker about it: a listing was submitted, a bid was placed, an auction is due to close. If the service commits to Postgres and then calls SQS, the two can disagree:

```mermaid
flowchart LR
    R[Request] --> DB[(1. commit status = checking)]
    DB --> SQS[[2. send listing.created]]
    SQS -. crash or SQS error here .-> X([listing stuck in checking,<br/>no worker ever runs])
```

Sending first and committing second fails the other way: the worker acts on a listing that was never saved.

## Options

| Option | Result |
|---|---|
| Commit, then send to SQS in the request | Simple. A failure between the two steps loses the event |
| Send, then commit | A failure leaves an event for state that does not exist |
| Outbox: write the event as a row in the same transaction; a relay sends it later | State and event are saved together or not at all. The relay may send twice, which consumers already tolerate (NF-6) |

## Decision

The outbox. A service inserts into its `outbox` table inside the transaction that changes state. A relay process that belongs to the same service reads unsent rows, sends them to SQS, and marks them sent. It is a second entry point in that service's code, not part of the worker, so no other service ever reads the table.

## Consequences

- Events are delivered at least once, never zero times. Handlers must be idempotent, which NF-6 already requires.
- Events can arrive a second or two late; nothing in the requirements needs faster.
- Spec 001 creates the table and writes to it. Spec 003 adds the relay. Until then, events sit in the table, which is also what the 001 tests assert on.
- One more table and one small loop, in exchange for removing the stuck-listing failure.
