# Spec 006c: check orchestration (worker)

Read `006-checks-overview.md` first: it has the flow and the shared shapes.

## 1. Goal

The worker runs the checks. It takes `listing.created`, drives the flow of the overview across listing-service and agent-service, and ends every listing in exactly one of two states: `live` with stored badges, or `check_failed` with a reason the seller can act on. It re-runs the document part when a live listing's documents change, and re-evaluates every live listing once a night.

Requirements: C-2, C-17, D-14, D-15, L-7, NF-2, NF-6, NF-12. Builds on 005; replaces three of its placeholder handlers.

## 2. Functional requirements

**`listing.created`**

- **O-1** Load the listing. If its status is not `checking`, do nothing and finish (a redelivered message).
- **O-2** Load the listing's documents. For each one with status `uploaded`, concurrently: ask agent-service to read it, then store the reading in listing-service. Documents with any other status are not read again.
- **O-3** A reading with outcome `unreadable` or `other_car` is a normal result and is stored like any other.
- **O-4** Bedrock down (NF-2): `503 ai_unavailable` or `503 embedding_unavailable` from any read, or `503 embedding_unavailable` from storing the listing card, after the service client's own retries: transition to `check_failed` with `ai_unavailable`. Both codes mean Bedrock kept failing, and the seller can only retry later; without this the listing would stay in `checking` with its message in the dead-letter queue. Readings already stored stay stored, so a retry reads only what is left.
- **O-5** Call "evaluate". If it returns `blocked`: transition to `check_failed` with `licence_mismatch` and the returned fields as `details`.
- **O-6** Otherwise: send the returned card text to agent-service, then transition the listing to `live` with reason code `checks_passed`.
- **O-7** A `4xx` from listing-service or agent-service that this spec does not name (a rejected reading, a rejected card) means a bug on our side: transition to `check_failed` with `internal_error` and log an error with the listing id, the route and the response code.
- **O-8** Anything else (a timeout that outlives the retries, a `5xx` from listing-service, an unexpected exception) raises, so the message is redelivered and eventually reaches the dead-letter queue (005).
- **O-9** The message's visibility is extended while the handler works.

**`document.added` and `document.removed` on a live listing (D-14, D-15)**

- **O-10** Load the listing; if it is not `live`, finish.
- **O-11** `document.added`: read that document and store the reading as in O-2. `document.removed`: delete that document's chunks in agent-service.
- **O-12** Then evaluate and send the card text. The listing's status is never changed by these handlers: a `blocked` result cannot occur for a live listing (006a F-5), and if one is returned it is treated as O-7 without the transition.
- **O-13** A failure leaves the previous badges in place and the listing `live`; the handler raises so the message is retried.

**`badges.reevaluate` (C-17)**

- **O-14** For every live listing id from listing-service: evaluate, then send the card text. One listing failing is logged and does not stop the others; the handler raises at the end if any failed.
- **O-15** The message is sent once a night by a schedule that spec 011 creates. This spec only handles it.

**Idempotency (NF-6)**

- **O-16** Running any handler here twice for the same message ends in the same state: reads are skipped for documents no longer `uploaded`, storing a reading, evaluating and storing a card are safe to repeat, and O-1 and O-10 stop late duplicates. Each handler's docstring says so (005 NF-6.a).

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-12 | Document reads run concurrently, up to 5 at once. The flow adds no waiting of its own: nothing sleeps or polls |
| No unchecked listing | No path reaches the `live` transition without a successful, unblocked evaluate. Covered by AC-8 |
| Timeouts | The read call may take up to 90 s; every other call keeps the 5 s default of 005 |
| NF-30 | Each step logs start, end, duration and outcome with the `request_id` and listing id. Document contents and file names are never logged |
| NF-34 | listing-service and agent-service are mocked |

## 4. Interfaces

**Consumes:** `listing.created`, `document.added`, `document.removed`, `badges.reevaluate` (payload: `request_id`).

listing-service: the transition route (001), `GET /internal/v1/listings/{id}/documents` (003), `GET /internal/v1/listings/{id}`, `PUT /internal/v1/documents/{id}/reading`, `POST /internal/v1/listings/{id}/evaluate`, `GET /internal/v1/listings/live-ids` (006a).

agent-service: `POST /internal/v1/documents/read` (006b), `PUT /internal/v1/chunks/listing-cards/{listing_id}`, `DELETE /internal/v1/chunks/documents/{document_id}` (004).

**Produces:** nothing new.

Settings: `AGENT_SERVICE_URL`, beside the existing listing-service URL.

## 5. Acceptance criteria

1. **AC-1** Happy path with 2 uploaded documents: two reads, two stored readings, one evaluate after both, one card stored, then one transition to `live`, in that order.
2. **AC-2** `listing.created` for a listing already `live`: no call beyond loading the listing.
3. **AC-3** A listing with no documents: no read, then evaluate, card, `live`.
4. **AC-4** One document already `read` and one `uploaded`: only the second is read.
5. **AC-5** The reads of 3 documents overlap in time (the second starts before the first finishes).
6. **AC-6** One of two readings is `unreadable`: both are stored and the listing still reaches `live`.
7. **AC-7** A read returning `503 ai_unavailable`: one transition to `check_failed` with `ai_unavailable`; the other document's reading is stored; no evaluate, no `live`.
8. **AC-8** In every failing scenario of this list, the `live` transition is never called.
9. **AC-9** Evaluate returning `blocked` with a VIN pair: one transition to `check_failed` with `licence_mismatch` and those values in `details`; no card is stored.
10. **AC-10** Store-reading returning `422`: `check_failed` with `internal_error` and an error log carrying the listing id.
11. **AC-11** listing-service returning `500` on evaluate after retries: the handler raises and makes no transition.
12. **AC-12** `document.added` on a live listing: one read, one stored reading, one evaluate, one card; the transition route is never called.
13. **AC-13** `document.removed` on a live listing: the document's chunks are deleted, then evaluate and card; no read.
14. **AC-14** `document.added` for a listing that is `closed`: no call beyond loading the listing.
15. **AC-15** `badges.reevaluate` with three live listings, the second failing on evaluate: the first and third are evaluated and their cards stored, and the handler raises.
16. **AC-16** The happy-path handler run twice with the same message, the second time against a listing that is now `live`, makes no further writes.
17. **AC-17** No log line of a full run contains a file name or a field value.
18. **AC-18** A read returning `503 embedding_unavailable`, and separately the card store returning `503 embedding_unavailable`: each ends in one transition to `check_failed` with `ai_unavailable` and no `live`. On a live listing (`document.added`) the same answers raise and change no status.

## 6. Out of scope

Reading documents (006b). Facts, badges and the card text (006a). The nightly schedule itself and the role changes (011). Emails about the result (009). The model-statistics chunk and the stuck-listing sweeper (follow-up spec).

## 7. Left to the Builder

How concurrency is done inside the handler, the visibility-extension interval, how a per-call timeout is passed to the service client.
