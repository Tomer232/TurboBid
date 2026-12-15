# 065S · Natural replies, truthful filters and counts

## Goal and requirements

Q-11, Q-12, Q-14, DJ-5, W-1. Make the results and conversation agree. Show only applied criteria and ordering, in the buyer’s language. Never print an explanation of how family became five seats, an internal enum, guessed evidence or an invented filter. Keep meaningful uncertainty, auction price context and genuine warnings concise and avoid repeating notices across panels.

## Interfaces

Use FindOut from 065P with optional sort, total_matches and family. P owns web API types. Values relevance, price_asc, price_desc, year_desc, year_asc, mileage_asc, mileage_desc, documentation_desc. Save the applied criteria with each turn and restore on return. Distinguish a filter, a softer preference and sort in both readable labels and behavior. Preserve any active sort and other criteria when a filter is removed or refined. Do not silently revert to Browse ranking. Coordinate on any required request support with P. Maintain compatibility for older responses.

## Acceptance

S1. ״היברידי עד 60,000 ₪״ renders two compact chips היברידי and עד 60,000 ₪ in the conversation and results. Collapse exactly the two hybrid fuels to one label without changing matching. Show the precise subtype when explicit. Mixed sets must not hide non-hybrids. Removing the hybrid chip removes both variants. Test RTL currency and English.
S2. For 37 eligible, five initially visible, both surfaces agree. Example ״מצאתי 37 רכבים היברידיים בתקציב שלך. הנה חמשת המומלצים ביותר.״ Never report five total based only on the first page. Use total_matches for actual total, otherwise results plus more as the returned count without claiming completeness. Handle 0, 1, 2–4, 5 and >200. Button count reflects what it actually reveals.
S3. ״רכב המשפחה הזול ביותר״ shows a concise answer with actual lowest current price, family and applied order, no boilerplate. Show 5+ only if enforced, never imply it alone defines family. Price sort ascending gets הזול ביותר on first eligible card. Use equally factual language for other explicit orders. Leave ordinary best-match labeling for default relevance. No false superlatives, made-up numbers or fixed IDs.
S4. Test first message, refinement, chip removal, show more and restored turn under both languages. Preserve split view, visible-car capture, pending bid handling and immediate recommendations. No extra model calls.

## Out of scope

No ranking logic or title and badge edits. Choose concise localized copy and component structure. Keep existing UI style.

## Delivery and limits

Implements course spec §§2–5. Read the [shared rules](README.md) including failure handling and budgets. This approved follow-up supersedes conflicting earlier Find behavior for its scope. Support Hebrew RTL and English LTR. Give local feedback within 150 ms. Use at most one existing parser call per Find and zero new paid calls. No new service, infrastructure, events or tables. Preserve authorization, privacy, timeouts and retry paths. Failures never imply success. Test only changed behavior and direct dependents with mocks. The builder owns internal implementation details within these interfaces.
