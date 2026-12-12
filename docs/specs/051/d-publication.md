# 051d · Publication, ranking and AI evidence

## Goal

Publish one consistent evaluation across [course spec](../../spec.md) §§3–5 and §8. Implements C-9, C-11 to C-16, C-21, Q-2, Q-7, Q-11, Q-12, R-5, M-1, M-2 and NF-24. Depends on 051a–c. Verify [051](../051-disclosure-and-vehicle-history.md) AC-2, AC-3, AC-7 to AC-11.

## Contracts

Extend existing responses additively. Use current wire values for badge names and colours. All labels and reasons use catalogue codes. Dates use ISO on the wire, with precision explicit. A missing level is null. A missing interval is never a fabricated zero-day span.

| Surface | Required data |
|---|---|
| Listing summary and detail | One opaque `evaluation_revision` for both badges. Add `seller_level` (1, 2, 3 or null, always null for Car) and `headline_code` to both `BadgeColourOut` and `BadgeOut`. Preserve summary `has_notice` and detail reasons |
| Public detail | Seller `completed_groups` drawn from basics, service and claims. Car and Seller share a `history_coverage` object with requested interval or null, actual union intervals, uncovered intervals, covered days, requested days and date precision. Retain legacy coverage fields for compatibility. Include the date and category of each material finding |
| Owner detail | Extend public detail with 051c's single listing-level action list. Do not duplicate private actions in both badges |
| Public reason | Rule ID, severity, typed safe parameters, dates and public source categories. Only current buyer-visible facts may supply navigable IDs. For a retained finding use a dated vehicle-history reason without any old source ID. Check-only evidence yields only the allowed public finding and coverage, never its file, type, provider or text |

Regenerate committed contracts and verify listing, worker and agent decoding. Make the new fields optional during rollout. Existing consumers must keep working before all summaries are recomputed. A legacy colour or old source count must never be converted into a new level by the client.

## Ordering

1. Apply mandatory filters and visibility first. Seller green includes earned levels 1–3 unless red. Car green requires the 051a green verdict. A grey car can satisfy “no red” but cannot satisfy “green Car”.
2. Partition non-red before any red in trust ordering. Within a partition order by earned Seller level descending (dash scores zero), then distinct validated routine visits descending, then actual share of required days covered descending. Unknown or empty windows receive no coverage bonus. Use the union count without tolerated days. Previous service may break a tie but cannot award a new seller's group. Repeated copies add no weight. Finally use the existing earlier end and stable listing ID.
3. Replace the current green-count and newest-document packing in `trust_rank.py`. Prove no overflow or collisions for the chosen representation. Update the ordering index, browse, MCP and the trust input to find. Preserve explicit ending-time sort, search eligibility and relevance. Within otherwise equal matches, card similarity must not reverse the red partition. Never serialize internal scores.
4. Example with equal non-red levels: three distinct visits and 40% actual coverage outrank two visits and 90%. At equal visit count, 90% outranks 40%. A transparent Seller 3 with a yellow repaired collision outranks a grey pair with no evidence in trust order.

## Revision and downstream behavior

In one listing transaction validate attempt, document revisions and vehicle history revision. Store both badges, reasons, rank, mileage label and an outbox entry for each material revision. Replays are no-ops. Level 1 → 2 must refresh the public view even though the colour stays green. Deduplicate notifications by semantic change, not elapsed time. A daily sliding window alone sends no notification. Reuse existing listing-change handling.

Rebuild bilingual search cards from current facts. Late card writes cannot replace newer ones. Until fresh, exclude stale card text from similarity and use current trust order. The query cache may reuse interpretation and vectors only. Check current eligibility again before returning cards.

Use the same public projection in listing Q&A, citations, MCP and the conversation UI. Explain why a finding was assigned, actual dates covered and what remains unknown. Never say “accident free” from a clear interval or missing data. Preserve the distinction between a claim, a repair and a collision. A seller statement remains attributed. Render a localized reason instead of exposing rule IDs or parameter dumps. An old listing's documents must never join the current listing's retrieval candidates.

## Release tests and boundaries

- Exercise the ordering examples in SQL, browser API, find fallback and MCP. Check level-only changes, duplicate delivery, reversal after correction, and stale worker rejection. Verify no data leak in owner versus buyer JSON, card text, Q&A or tracing.
- Migrate additively on a populated local database. Compute shadow summaries before switching readers. Re-evaluate existing live listings from validated current facts without importing past listings into retained history. Verify counts and compare both orders. Suppress migration-only emails. Roll back by switching to the last compatible reader and ordering together, preserving written evidence and audit data.
- NF-12, NF-13, NF-24 and NF-40. Zero model calls to decide rank or badge wording. Reuse the existing card indexing pipeline. Test 200 listings, 20 concurrent users and answer p95 target ≤8 s with mocks. No production migration or release. Builder chooses storage layout and index mechanics.
