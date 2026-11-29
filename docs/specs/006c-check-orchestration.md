# Spec 006c: check orchestration (worker)

## 1. Goal

The worker runs the checks: it takes `listing.created`, drives the flow in `006-checks-overview.md` across the other services, and ends every listing in exactly one of two states, `live` with a stored brief or `check_failed` with a reason the seller can act on. It also re-runs the document part when a live listing's documents change.

Requirements: C-1, C-2, L-3, L-7, D-8, NF-2, NF-5, NF-6, NF-8, NF-12.

## 2. Functional requirements

**`listing.created`**

- **O-1** Load the listing. If its status is not `checking`, do nothing and finish (a redelivered message).
- **C-1.a** Identity: decode the VIN with NHTSA vPIC. Compare with the seller's make, model and year using the match rule in the overview.

  | Result | Action |
  |---|---|
  | vPIC reports the VIN as not decodable | `check_failed`, `vin_not_decodable` |
  | Make, model or year differs | `check_failed`, `vin_mismatch`, `details` = decoded make, model, year |
  | vPIC fails 3 times (timeout or `5xx`) | `check_failed`, `nhtsa_unavailable` |
  | Match | continue, using the decoded make, model and year from here on |

- **O-2** Corpus: call agent-service "ensure" for the model year and poll every 3 seconds. `ready` or `not_found`: continue. `failed`, or still `ingesting` after 5 minutes: `check_failed`, `corpus_failed`. The message's visibility is extended while waiting.
- **O-3** Then, concurrently: the model check, and for each document with status `uploaded`: read it, store the extraction in listing-service, and if it is `extracted`, index one chunk per service event in agent-service (004's document-chunks route). Documents already `extracted` or `unreadable` are not read again.
- **O-4** A `503 ai_unavailable` from the model check or from any document read: `check_failed`, `ai_unavailable`. A document that comes back `unreadable` is a normal result, not a failure.
- **O-5** Compose the brief, store it in listing-service with `expected_version` equal to the current version (0 if none), then transition the listing to `live`.
- **O-6** If storing the brief returns `422`, the listing goes to `check_failed` with `internal_error` and the rejected claim keys are logged as an error: a bug upstream, never something to publish.
- **O-7** Any error not listed above raises, so the message is redelivered and eventually reaches the dead-letter queue (005).
- **C-15.b** (should) Report progress to listing-service as each of `identity`, `model`, `documents`, `brief` starts and ends.

**`document.added`, `document.removed` on a live listing (D-8)**

- **O-8** Load the listing; if it is not `live`, finish. For `document.added`, read and store that document and index its chunks as in O-3. For `document.removed`, delete its chunks.
- **O-9** Recompose from the stored brief's identity and model claims plus all current extractions, and store with the current `expected_version`. On `409 version_conflict`, reload and recompose, up to 3 times.
- **O-10** A failure here leaves the previous brief in place and the listing `live`; the handler raises so the message is retried.

**Stuck listings (NF-8, should)**

- **O-11** The sweeper from 005 also asks listing-service for listings in `checking` for over 10 minutes and transitions them to `check_failed` with `timeout`.

**Idempotency (NF-6)**

- **O-12** Running any handler in this spec twice for the same message ends in the same final state: every write it makes is an idempotent `PUT` or an idempotent transition, and O-1 and O-8 stop late duplicates.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-12 | With the corpus ready and 5 documents, the flow adds no waiting of its own: the model check and all document reads run concurrently |
| NF-5 | No path reaches `live` without a successful identity check, model check and brief write. Covered by AC-9 |
| NF-30 | Each step logs start, end, duration and outcome with the `request_id` and listing id |
| NF-34 | vPIC, listing-service, agent-service are mocked |

## 4. Interfaces

**Consumes:** `listing.created`, `document.added`, `document.removed`; the internal routes of listing-service (001, 003, 006a) and agent-service (004, 006b); NHTSA vPIC VIN decode. The Builder confirms the vPIC path and response fields against the live API, saves one real response as a fixture, and reports any surprise.

**Produces:** nothing new. It replaces three placeholder handlers from 005.

## 5. Acceptance criteria

1. **AC-1** Happy path with 2 documents: calls happen in the overview's order, the brief is stored once, and the listing is transitioned to `live` once, after the brief write.
2. **AC-2** `listing.created` for a listing already `live`: no calls beyond loading the listing.
3. **AC-3** VIN decodes to a different year: one transition to `check_failed` with `vin_mismatch` and the decoded values; no agent-service call is made.
4. **AC-4** Seller "Civic Si" against decoded "Civic" passes identity; "Accord" against "Civic" fails. Make and model comparisons ignore case and punctuation.
5. **AC-5** vPIC failing three times ends in `nhtsa_unavailable`.
6. **AC-6** Corpus status `ingesting` three times and then `ready`: the flow continues. `failed`: `corpus_failed`. Still `ingesting` past the limit (clock controlled by the test): `corpus_failed`.
7. **AC-7** Model check returning `503`: `ai_unavailable`, no brief stored, no `live` transition.
8. **AC-8** One of two documents `unreadable`: the flow still reaches `live`; only the readable one gets chunks indexed.
9. **AC-9** In every failing scenario of this list, the `live` transition is never called.
10. **AC-10** A document already `extracted` is not sent for reading again on a retry after `check_failed`.
11. **AC-11** The model check and the document reads are started before any of them finishes (they overlap in time).
12. **AC-12** Brief write returning `422`: `check_failed` with `internal_error`, and an error log naming the claim keys.
13. **AC-13** An unexpected exception in the middle: the handler raises and no transition is made.
14. **AC-14** `document.added` on a live listing: one read, one extraction stored, chunks indexed, brief recomposed with the stored model claims (the model check is not called), stored with the current version. The listing's status is never changed.
15. **AC-15** `document.added` with one `409 version_conflict` and then success: two compose calls, one successful write.
16. **AC-16** `document.removed`: chunks deleted, brief recomposed without that document's claims.
17. **AC-17** The whole happy-path handler run twice with the same message makes the same final calls and leaves one brief and one `live` transition accepted (the second transition is the idempotent no-op from 001).
18. **AC-18** Sweeper: a listing reported stuck is transitioned to `check_failed` with `timeout`.

## 6. Out of scope

Emails about the result (009). The UI's progress display (010). Anything inside the jobs themselves (006b) or the storage rules (006a).

## 7. Left to the Builder

How concurrency is done inside the handler, the visibility-extension interval, how the test clock is injected.
