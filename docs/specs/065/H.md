# 065H · Resolve references and route buyer messages

## Goal

Resolve a visible car, a comparison or a follow-up without requiring a click. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies G F. Scope is web conversation.

## Functional requirements and interfaces

Q-1/2/11/14, DJ-6/7. Each paragraph below is required.

Create one web-local routing decision per turn. Inputs are words, G snapshot, pending choice, last unambiguous target and context generation. Output find, ask, compare, bid, clarify or sell with ordered IDs and original words. Explicit search overrides old focus. Price questions never imply bidding. Resolve bilingual make/model aliases, colour inflections, year, relative price, visible position and pronouns. Combine explicit constraints. Explicit references outrank previous focus. Pronouns use the last resolved car in the current exploration even after layout shifts. New search, Buy, logout or incompatible navigation clears it.

Use public metadata already loaded. When missing, allow one bounded listing-service POST /api/v1/listings/visible-facts with 1–32 unique UUIDs returning only current public live ID, bilingual make/model aliases, year, public colour and price. Omit inaccessible rows. No private fields, no model call. Regenerate contract if needed. Photo colour and registry conflict requires clarification. Deduplicate same ID. Multiple plausible cars get one short thumbnail choice. No match never silently picks another car. Preserve original pending intent through choice, revalidate on selection.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

H1. From untouched home “לרכב הכחול יש אורות אוטומטיים?” resolves duplicate Toyota once. “כמה מושבים יש למיצובישי?” changes focus. “תציע עליו” targets Mitsubishi. Test “האדומה”, “השניים הראשונים”, cheapest, rightmost, English aliases, two blue cars, zero match and stale response.

H2. Search for a blue car still goes to Find. No ask or bid side effect during clarification. Check invalid IDs, overflow and closed or removed candidates.

## Out of scope and open implementation decisions

No new general-purpose agent. Builder chooses normalization and lookup indices.
