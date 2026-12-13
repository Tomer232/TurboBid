# Spec 015: find me a car

## 1. Goal

### 12 Dec amendment to FA-1, FA-4 and FB-3 through FB-8

Tomer approved Q-11.a and repeat-search caching. These rules take precedence over the original single-call flow below.

- For an explicit sports car request in either language, require a known sports model or genuine performance variant before the 200-candidate limit and before ranking. Match registry make, commercial name and trim. A hot hatch request is narrower and excludes roadsters. Keep other requested filters. An exact standalone category can skip both model calls. Count and record the request as usual.
- Explain a sports match with model or trim evidence. Return zero to five matches, even if card ranking fails. Test the registry forms Mazda MX 5 S, Volkswagen POLO GTI and Hyundai I20N PERFORMANCE against ordinary variants, the Audi Q3 S LINE, both Niros, Captur and Atto 3. Test English and Hebrew, negation, sell intent, price limits and ended auctions.
- Within one agent process, reuse validated find interpretations and listing-card query embeddings for up to ten minutes, at most 256 entries each. Keep model configurations separate. Preserve filter traces on hits. Exclude failures, sell turns and listing Q&A. Test expiry, eviction, repeated calls and model call counts with mocked Bedrock.
- Always query current inventory and prices. A new bid or a closed auction must affect the next search even on a cache hit. No API shape changes.

On the browse page, a visitor describes the car they need in plain words, in Hebrew or English ("family car, automatic, up to 80 thousand, nothing red"). One model call turns the words into the typed filter set of `search_listings`; listing-service runs those filters, ranks what is left by how well each listing card matches the words, blends in the trust rank, and returns up to 5 live listings, each with one line saying why it matches, built from that listing's facts. The model never writes SQL and never writes the "why" line.

Implements `docs/spec.md` section 8, AI feature 3 ("find me a car"). Requirements: Q-11, Q-12, Q-14 (language), NF-13 (traced in Langfuse), NF-19, NF-24. Cut order item 2: this spec can be dropped on its own (Tomer's call only).

```mermaid
sequenceDiagram
    participant W as web (browse page)
    participant L as listing-service
    participant A as agent-service
    participant B as Bedrock
    W->>L: POST /api/v1/listings/find {text}
    Note over L: rate limit, store request
    L->>A: POST /internal/v1/find/filters {text}
    A->>B: Claude Sonnet: fill search_listings arguments<br/>(structured output, traced)
    A-->>L: {filters, query, language}
    Note over L: live listings matching filters,<br/>at most 200, by trust rank
    L->>A: POST /internal/v1/retrieval/listing-cards {query, listing_ids}
    A-->>L: card ranks (existing, spec 004)
    Note over L: blend card rank and trust rank,<br/>top 5, "why" line from facts
    L-->>W: {filters, language, results[≤5]}
```

listing-service orchestrates, as in 008: agent-service never calls listing-service back. Three parts, three PRs: **015a** agent-service (the filters route), **015b** listing-service (filters on the list route, the find route, the blend), **015c** web (the box and the results). 015a and 015c can start at once; 015b starts after 009a is merged (both change listing-service's contract).

## 2. Functional requirements

### The filter set (Q-12), shared by find and by `search_listings`

- **F-1** The typed filter set, every field optional:

  | Field | Type | Matches |
  |---|---|---|
  | `max_price` | integer NIS ≥ 1 | current price, or the starting price when there are no bids (as the browse filter does today) |
  | `min_year` | integer | `car_year ≥` |
  | `body_type` | list of `sedan`, `hatchback`, `station`, `suv`, `mpv`, `coupe`, `convertible`, `pickup`, `van`, `other` | the snapshot's body type, through F-2 |
  | `fuel` | list of the `Fuel` enum (`petrol`, `diesel`, `electric`, `hybrid_petrol`, `hybrid_diesel`, `lpg`) | `car.fuel` |
  | `gearbox` | `automatic` or `manual` | `car.specs.gearbox` |
  | `min_seats` | integer 2 to 9 | the listing's seat count; a listing with no known seat count does not match when this is set |
  | `make` | string | as the browse `make` filter today (I-8.a: Hebrew or English make name) |
  | `no_red` | boolean | true: no badge is red |
  | `green` | list of `identity`, `history`, `condition` | each named badge is green |

  A list means "any of", except `green`, where each named badge must be green (decided 6 Dec). Absent means no condition.
- **F-2** The registry gives body type as Hebrew text only (`merkav`). A static map in listing-service, next to the make map of 014, turns each `merkav` value into one `body_type`. Build it from the distinct values in a loaded registry; a value missing from the map is `other` and is logged once per load with its count (like G-7 and I-8.a). `docs/data/israel-vehicle-data.md` gets the value table.
- **F-3** The public list route `GET /api/v1/listings` gains these filters as query parameters (lists repeat the parameter). Same results, same order rules as today when none is given. This is the route spec 012's `search_listings` exposes (M-1.a), so 012 needs no filter work of its own.

### 015a: agent-service, filling the filters (Q-11)

- **FA-1** `POST /internal/v1/find/filters` takes `{text}` (1 to 500 characters) and makes **one** Bedrock call to the answer model (`FIND_MODEL_ID`, falling back to `ANSWER_MODEL_ID`, then `DOCUMENT_MODEL_ID`, as 008 does), using `InvokeModel` with structured output whose schema is exactly F-1 plus `query` and `language`. The same request rules as 006b and 008 apply (no forced `tool_choice`, default temperature).
- **FA-2** The prompt says: fill only what the words state or clearly imply; leave the rest absent; prices are NIS and "80 thousand" or "80 אלף" is 80000; `query` is the part of the request that is not a filter (use, comfort, condition words), in the request's language, or empty; `language` is `he` or `en`, the language the request is written in. The prompt carries no listing data at all.
- **FA-3** The response is validated against F-1. A field with an invalid value is dropped and logged with the value, never passed on; the call still succeeds. A response that is not valid JSON for the schema at all is `502 find_model_invalid`.
- **FA-4** The call is a Langfuse trace named `find_filters`, with the request text, the model output, the dropped fields, tokens and latency (NF-13). No user id is sent to Langfuse.
- **FA-5** Bedrock unavailable or timing out after the client's retries: `503 find_unavailable`.

### 015b: listing-service, the find route

- **FB-1** `POST /api/v1/listings/find` with `{text}`. No sign-in needed: browse is public. Rate limit: 20 requests per rolling hour per signed-in user, or per client address when signed out (the address from the proxy's forwarded header; store only its SHA-256 with a server-side salt from settings). Over the limit: `429 rate_limited` with `Retry-After`, as QA-2.
- **FB-2** Each request is stored in `find_requests`: id, user id (nullable), address hash, text, the filters and language returned, the ids returned in order, status (`ok`, `failed`), created at. Kept for evaluation and the demo; never shown to other users.
- **FB-3** Candidates: live listings matching the filters, ordered by trust rank (the browse order), at most 200 (the most candidate ids spec 004's card ranking takes).
- **FB-4** If there are no candidates, return no results with the filters and language (no card call). If `query` is empty, the order is the trust-rank order. Otherwise call card ranking with `query` and the candidate ids, mode `fused`, top 20 (004's `top_k` cap, decided 6 Dec). A candidate outside the card top 20 keeps only its trust-rank term in FB-5.
- **FB-5** The blend: reciprocal rank fusion of the card-similarity rank and the trust-rank order, constant 60, the same formula as 004's R-4. A candidate missing from the card ranking (no card yet) gets only its trust-rank term. Ties go to the earlier end time. The top 5 are returned in `results`; [spec 058](058-find-show-all.md) returns the rest in `more`.
- **FB-6** The "why" line, per result, in `language`, from the UI catalogue: the facts that satisfy each filter that was set, in F-1's order (for example "Automatic · 2019 · ₪72,000 · history green"), then, when no filter was set or fewer than two facts were named, the listing's best badge reason (its green badge's first reason, from the badge catalogue). No model call. Prices and numbers formatted for the language (Babel, as in 009).
- **FB-7** Response `200 {filters, language, results: [{listing, why}]}` where `listing` is the same card object the browse list returns. `filters` is what was applied, so the page can show it.
- **FB-8** agent-service errors: `503 find_unavailable` passes through as `503 find_unavailable`; `502 find_model_invalid` becomes `503 find_unavailable` too (the visitor can only retry). A card-ranking failure after filters succeeded falls back to the trust-rank order and still returns `200`; the response says `ranking: "trust_only"` instead of `"blended"`. The request is stored as `failed` only when no results could be returned.

### 015c: web

- **FC-1** On the browse page, above the filters, one box: a text field with a placeholder example in the page's language and a "Find" button. Enter submits.
- **FC-2** While waiting, the loading line (as 010). Then: the filters that were applied, as chips in the page's language ("up to ₪80,000", "automatic", "no red"); then up to 5 cards, the browse card component, each with its "why" line under it. The chips are read-only in this spec.
- **FC-3** No results: one sentence saying nothing live matches, and the chips, so the visitor sees what to loosen. `429`: the wait in minutes. `503`: try again later. Nothing is shown as an error code.
- **FC-4** The results are in the request's language (FB-6) even when the page is in the other one; the cards themselves follow the page (Q-14 and I-10 as for questions).
- **FC-5** Every string from the catalogues, in both locales (I-1); RTL correct in Hebrew (I-3); the I-13 page test covers the new state.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| Latency | `POST /listings/find` p95 under 6 s on the instance with 200 live listings (one model call, one embedding, two queries). Logged per request |
| Cost | One Sonnet call per request, output capped at 1000 tokens (adaptive thinking counts against the cap, so a lower one risks cut-off replies). About $0.02 a request; the rate limit bounds a visitor at 20 an hour |
| NF-24 | The model sees only the visitor's text. No listing, user or seller data goes to it |
| NF-25 | The text is data. Whatever it says, the only effect it can have is the F-1 values, each validated; it cannot change the route, the limit or the output format |
| NF-13 | One Langfuse trace per request (FA-4) |
| NF-34 | Bedrock and agent-service mocked in tests; no network |

## 4. Interfaces

### agent-service, internal

| Method and path | Body | Success | Errors |
|---|---|---|---|
| `POST /internal/v1/find/filters` | `{text}` | `200 {filters, query, language, dropped: [{field, value}]}` | `422`, `502 find_model_invalid`, `503 find_unavailable` |

### listing-service

| Method and path | Body or query | Success | Errors |
|---|---|---|---|
| `GET /api/v1/listings` | today's parameters plus F-1's | `200` as today | `422` |
| `POST /api/v1/listings/find` | `{text}` | `200 {filters, language, ranking, results: [{listing, why}]}` | `422`, `429 rate_limited`, `503 find_unavailable` |

### Table

`find_requests` (listing schema): `id`, `user_id` null, `address_hash` null, `text`, `filters` jsonb, `language`, `result_ids` jsonb, `ranking`, `status`, `created_at`. Index on (`user_id`, `created_at`) and (`address_hash`, `created_at`).

### Settings

agent-service `FIND_MODEL_ID` (optional). listing-service `ADDRESS_HASH_SALT` (secret, SSM in 011), `FIND_RATE_LIMIT_PER_HOUR` (default 20).

## 5. Acceptance criteria

1. **AC-1** (015b, F-3) Each F-1 filter on `GET /listings` keeps exactly the matching listings in a fixture of at least 8 listings; lists act as "any of"; `min_seats` drops a listing with no seat count; `no_red` and `green` read the stored badges.
2. **AC-2** (015b, F-2) A `merkav` value in the map gets its body type; an unknown value is `other` and logged once per load with its count.
3. **AC-3** (015a, FA-1, FA-2) With Bedrock mocked, the request body sends structured output whose schema is F-1 plus `query` and `language`, one call, no `tool_choice`.
4. **AC-4** (015a, FA-3) A model output with `gearbox: "cvt"` and a valid `max_price` returns `max_price`, no `gearbox`, and `dropped` naming it; non-JSON output is `502 find_model_invalid`.
5. **AC-5** (015a, FA-4) A Langfuse trace `find_filters` is recorded with input, output and dropped fields (tracing mocked as in the existing tracing tests).
6. **AC-6** (015b, FB-3 to FB-5) With agent-service mocked: candidates are only live listings matching the filters, at most 200; the blend puts first a listing that is second in both orders over one that is first in one and tenth in the other; with `query` empty no card call is made.
7. **AC-7** (015b, FB-8) Card ranking failing returns `200` with `ranking: "trust_only"` in trust-rank order; agent-service `503` returns `503 find_unavailable` and stores the request as `failed`.
8. **AC-8** (015b, FB-1) The 21st request in an hour from one address is `429` with `Retry-After`; a signed-in user is counted by user, not address; the stored hash is not the address.
9. **AC-9** (015b, FB-6) The "why" line names the matched filter facts in the request's language, in F-1's order, with no model call; with no filters it carries the best badge reason.
10. **AC-10** (015c) The box submits on Enter; the chips show the returned filters in the page's language; up to 5 cards each with its "why" line; the no-result, `429` and `503` states each show their sentence (API mocked).
11. **AC-11** (015c) In Hebrew the box and results are RTL and the I-13 test passes for the new states.
12. **AC-12** Real, after 011: three requests in Hebrew and two in English on the deployed system return sensible filters, each visible as a trace in Langfuse, with p95 under 6 s. Recorded in the 015b PR or a follow-up note.

## 6. Out of scope

Editing the chips and re-running, follow-up turns (Q-10), saving a search, emails about new matches, the MCP endpoint itself (012), measuring filter accuracy on a labelled set (013 may add it), a price model (007).

## 7. Left to the Builder

Prompt wording within FA-2, the exact `merkav` map, the chip wording, the address header the proxy sets (agree it with 011's proxy configuration: `X-Forwarded-For` from the one proxy), how the "why" facts are phrased within FB-6.
