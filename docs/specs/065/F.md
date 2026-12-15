# 065F · Recommendations on the first search

## Goal

Return useful live matches for lifestyle searches without interviewing the buyer. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies —. Scope is agent + listing Find.

## Functional requirements and interfaces

Q-11/11.a/12/13/14, DJ-5. Each paragraph below is required.

Extend the existing single interpretation in /listings/find and /internal/v1/find/filters. Add optional finite compact and affordability preferences alongside parking. Update both validators, cache revision, OpenAPI and bilingual reasons. City, small, student and parking in exploratory language rank preferences. Avoid the current city body-type question in find_guidance. Preserve hard budgets, explicit body constraints, mandatory equipment, year, refinements and 063 conflict rules. Watch behavior unchanged.

Apply hard filters before cap. Prefer supported small body evidence and parking aids, then lower current prices among comparable matches for student affordability. Preserve similarity/trust ties and best five plus show more. Explain actual evidence per card. No invented dimensions, student budget or ownership cost. Missing evidence gives no bonus. If only partial matches explain tradeoffs. If none meet hard limits show honest empty state and optional relaxations. Never silently drop limits.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

F1. “תמצא לי רכב קטן שמתאים לחניה בתל אביב עבור סטודנט” and English paraphrase return cards immediately with no clarification when inventory permits. Compare eligible compact with parking aid against large expensive alternative. No fixed listing IDs.

F2. Test zero stock, unknown equipment, hard price, contradictory requirements, cached parse with changed inventory and sale intent. One parser call maximum. Run affected 063 and ranking cases only.

## Out of scope and open implementation decisions

No new data provider. Builder chooses tie weights with evidence from focused cases.
