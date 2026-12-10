# 038: owner count filter ("hands")

## 1. Goal

A buyer who asks "find me a car" for "first hand", "פחות מ-2 ידיים" or "no more than 2 owners" gets only live listings whose registry owner count is within that limit. Today the words have no filter to land on: the model leaves them in `query`, where they only nudge card similarity, so the answer ignores a fact every listing already carries (`car.owner_count`, from the registry ownership timeline).

Implements `docs/spec.md` section 8, AI feature 3, by extending spec 015's filter set. Requirements: Q-11, Q-12 (changed in this PR to add the owner count), Q-14.

```mermaid
flowchart LR
    V["'פחות מ-2 ידיים'"] --> A["agent-service<br/>find_filters<br/>max_owners: 1"]
    A --> L["listing-service<br/>filter_conditions<br/>1 ≤ car.owner_count ≤ 1"]
    L --> W["web<br/>chip 'יד ראשונה' / 'up to 2 owners'<br/>why line 'יד 1'"]
    L --> M["GET /listings ?max_owners=<br/>(MCP search_listings)"]
```

## 2. Functional requirements

- **OC-1** F-1 gains `max_owners`: integer 1 to 9. It matches a listing whose snapshot `car.owner_count` is at least 1 and at most `max_owners`. A listing with no owner count, or an owner count of 0 (the registry has no ownership rows, as for cars first registered before 2017), does not match when the filter is set. This follows `min_seats`: an unknown fact never passes a filter.
- **OC-2** Every owner period in the registry counts as one hand, a leasing or rental company included (the Israeli convention, and what `owner_count` already counts). No new count is derived.
- **OC-3** The find prompt maps the visitor's words to `max_owners`:
  - "first hand", "יד ראשונה", "יד 1", "one owner" → 1
  - "fewer than N hands/owners", "פחות מ-N ידיים/בעלים" → N − 1
  - "up to N", "no more than N", "at most N", "עד N ידיים", "לא יותר מ-N בעלים", "יד שנייה לכל היותר" → N
  - "second hand" alone, meaning "used", is not a filter.
  
  A value below 1 (e.g. "fewer than 1 hand") is invalid and dropped by FA-3, as today.
- **OC-4** `GET /api/v1/listings` takes `max_owners` as a query parameter (F-3), so MCP `search_listings` gets it with no extra work.
- **OC-5** The "why" line (FB-6) names the owner count in F-1's order, after `min_seats`: "1 owner" / "2 owners" in English, "יד ראשונה" / "יד 2" in Hebrew (catalogue strings, Babel-formatted number, no model call).
- **OC-6** The web shows a chip for the applied filter, removable like every other chip (HM-15): "First hand" / "יד ראשונה" for 1, "Up to {count} owners" / "עד יד {count}" otherwise.

## 3. NFR

| | |
|---|---|
| Cost and latency | No new model call. The `find_filters` call keeps its 1000-token cap. The extra SQL condition is on the JSONB snapshot of at most 200 candidates. No index is needed at this scale |
| NF-24, NF-25 | Unchanged: the model sees only the visitor's text, and its `max_owners` value is validated (1 to 9, strict int) before use |
| NF-34 | Bedrock and agent-service are mocked in tests |

## 4. Interfaces

| Where | Change |
|---|---|
| `FindFilters` (agent `schemas.py` and listing `schemas.py`) | `max_owners: StrictInt 1..9, optional` |
| agent `find_filters.py` `REPLY_SCHEMA` and `prompts/find_filters.md` | the new field, with OC-3's wording |
| listing `listing_filters.filter_conditions` | the OC-1 condition |
| `GET /api/v1/listings` | `?max_owners=` |
| `POST /api/v1/listings/find` | `filters.max_owners` echoed in the response |
| `contracts/openapi/agent.json`, `listing.json` | regenerated |
| web `types.ts`, `FilterChips.tsx`, `messages/ui/{en,he}.json` | chip strings, why strings |

## 5. Acceptance criteria

1. **AC-1** (OC-1) On a fixture of at least 6 listings with owner counts 1, 2, 3, 0 and missing, `max_owners=2` keeps exactly the listings with counts 1 and 2, and `max_owners=1` keeps only count 1.
2. **AC-2** (OC-4) `GET /listings?max_owners=1` returns the same set as AC-1. `max_owners=0` and `max_owners=10` return `422`.
3. **AC-3** (OC-3) With Bedrock mocked, the request carries `max_owners` in the structured-output schema. A reply of `max_owners: 0` is dropped and listed in `dropped`, and the call still returns `200`.
4. **AC-4** (OC-5) With `max_owners` set, the why line contains the owner fact in the request's language, in F-1's order.
5. **AC-5** (OC-6) The chip renders for 1 and for 2 in both locales (API mocked).
6. **AC-6** (OC-3, live, run by the Architect after deploy) On the deployed site, "רכב עם פחות מ-2 ידיים", "רכב עם לא יותר מ-2 בעלים" and "first hand Toyota" each return only listings whose page shows an owner count within the limit, and the chip shows the limit. The Langfuse `find_filters` trace shows `max_owners` 1, 2 and 1.

## 6. Out of scope

- Owner type filters (no leasing, private only). This is a separate request if Tomer wants it.
- The listing-page assistant (spec 008) answering about owners. It already has `owner_count` as a fact.
- Counting hands for cars registered before 2017 from other sources.

## 7. Open decisions for the Builder

The prompt wording within OC-3, the exact JSONB expression and cast in OC-1, and the catalogue keys.

## 8. Decided in review

- PR #202: the owner chip is removable like the others. "Read-only" in the first OC-6 came from spec 015's wording before HM-15 made chips removable.
