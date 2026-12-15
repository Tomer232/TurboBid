# 065P · Honor search priorities before limiting results

## Goal and requirements

Q-11, Q-11.a, Q-12, Q-14, C-16, DJ-5. Make every explicit ordering win across the entire eligible inventory. First honor mandatory filters, including price caps, transmission, equipment, sports eligibility and family suitability. Never pad results with ineligible cars. Determine suitability for lifestyle requests before ordering, so an unrelated highly documented car cannot win.

1. An explicit sort wins over badges, similarity, recency, soft preferences and diversity. Recognize Hebrew and English superlatives and sort instructions, including refinements such as ״ועכשיו הכי זול״. Preserve active constraints, replace a superseded order, reset for a new search. Distinguish ״זול״ or student affordability from ״הכי זול״. A maximum alone is a filter. Use current bid or starting price when unbid. Unknown values follow known ones.
2. Within eligible matches without explicit sorting, and to break equal requested values, prefer stronger badges per C-16. At equal badge strength, use request-specific evidence before incidental ties. For fun sports cars use verified sports classification, manual preference, known performance features and supported power or power-to-weight. No automatic-only exclusion unless manual required. Ignore unsolicited price or color. Preserve 065F small-car, parking and student relevance. No repetition penalty or diversity reshuffle that changes requested order. Final ties deterministic.
3. Compute the winning order before any 200-candidate cutoff or five-card split. Return an accurate total of all eligible matches and the ordered prefix consistently, including fallback, cache hit and live inventory changes. Do not re-rank the sliced five. Keep results and more disjoint. Never silently change Browse order, badge calculations or watch membership.

## Interfaces and ownership

Own agent interpretation, validators, cache revision, Find orchestration, ranking, generated contracts and web API types. Add optional sort to parsed criteria, and return applied sort (default relevance), total_matches (exact count before display limits), family (boolean, applied family condition) on FindOut. Wire names are sort, total_matches, family. Sort values relevance, price_asc, price_desc, year_desc, year_asc, mileage_asc, mileage_desc, documentation_desc. Older payloads remain readable. Include sort in refinements and cached interpretation. S owns UI rendering. Q owns the isolated family module, tests and guidance. Agree the selection seam with Q early. P owns find.py integration. Avoid leaking ranking internals into chips. Update applicable requirements and ADR 017 with these approved precedence rules.

## Acceptance

P1. Equal badge sports cars with equal model/year/color get a relevant evidence tie-break. Exclude styling-only variants. Changing color or asking price alone cannot change an unpriced sports choice.
P2. A lower-badge cheaper eligible car outside the previous first 200 wins ״רכב המשפחה הזול ביותר״. ₪75,000 precedes ₪79,500 and ₪80,500. A notice stays visible. Exercise equal prices, missing data, numeric budget, true zero, stale listing and deterministic repeated retrieval.
P3. Test both languages, all sort directions, agent failure fallback when ranking fails, cached interpretation with updated prices, removing an order while keeping filters, and student/parking relevance. No sort lost on show more. Respect hard constraints on all paths.

## Out of scope

No badge redesign, UI copy, paid calls or live inventory edits. Choose a bounded efficient query strategy and test evidence-based tie-breaks.

## Delivery and limits

Implements course spec §§2–5. Read the [shared rules](README.md) including failure handling and budgets. This approved follow-up supersedes conflicting earlier Find behavior for its scope. Support Hebrew RTL and English LTR. Give local feedback within 150 ms. Use at most one existing parser call per Find and zero new paid calls. No new service, infrastructure, events or tables. Preserve authorization, privacy, timeouts and retry paths. Failures never imply success. Test only changed behavior and direct dependents with mocks. The builder owns internal implementation details within these interfaces.
