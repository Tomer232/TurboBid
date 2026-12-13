# 056I · One optional question for matching alerts

Read [the brief](README.md), [delta](requirements.md), [F](F-live-events.md) and [H](H-new-listings.md). Implements MATCH-1–4, Q-11/12/14, W-1/10, I-11, NF-1/16/18–20. Course §§3–5, 8–9.

## Baseline and goal

Use A's shared model gate and count a guest watch parse once as `Purpose.watch` against the search allowance before model work. Recheck A1 with actual watch parses and confirm the next search observes the same rolling limit. Matching an existing watch against a publication must spend no quota.

Specs 048, 049, 050 and 053 already parse bilingual search and refinements. `FindOut.criteria` contains keys and localized labels. Display strings are unsuitable for matching. Reuse the typed interpretation and deterministic registry mapping. This is an optional watch for the current site visit. No new profile or mandatory onboarding.

## Behavior and interface

- From **New listings → Matches only** ask exactly one question, “What are you looking for?” / “איזה רכב מחפשים?” with one free-text field. Offer **Watch these cars** and Cancel. Also allow **Watch this search** from an eligible current result without another model call. No prompt on scanning. A normal search never silently changes alerts.
- Extend `POST /api/v1/listings/find` with optional `purpose=watch` (default search) and an optional typed `watch` response on ordinary eligible searches. Use the same parser once, A's quota and existing input limit. Never launch selling, alter the current search conversation, or require a current match. Return supported normalized constraints plus localized chips or a precise unsupported/ambiguous reason. Preview chips before enabling. On cancellation, empty, contradictory, failed or unsupported input keep the previous mode, offer edit or All. Never quietly drop a condition.
- Initial supported hard constraints are canonical body type, make, model, year bounds, fuel, gearbox, minimum seats and auction price bounds including strictness. Normalize Hebrew and English aliases through existing search mappings. F's safe projection must supply the corresponding typed values. Perform deterministic per-tab matching against the published snapshot. AND across dimensions, OR for supported alternatives within one dimension. Respect exclusions when represented. Missing facts cannot satisfy a hard filter. Reject compound logic the schema cannot encode. No model per listing or viewer at publication.
- Match at publication using opening price, never private reserve or original registry price. Later bids do not retract an announcement. A click opens the current price. Publish partial inventory honestly. Filter only new banners, leave recent/public browse available, and label the distinction clearly. Preserve one watch across navigation, locale and sign-in in the same tab. Reset on sign-out, switching accounts, clear or end of tab. Store normalized criteria only, no raw text or cross-device persistence.

### Fuel parity with search

Apply [ADR 015's fuel amendment](../../adr/015-demo-contracts.md#13-december-amendment--match-v1-fuel-parity) to current results and saved watches. Read `fuel` and `also_matches_fuel` from F's projection. Run the actual TypeScript matcher against F's parity fixture without a per-car exception list. Exercise both petrol and diesel, inclusion and exclusion, the two different sources of a hybrid code and an unknown fuel. An extra public event or model call is unnecessary.

## Pass tests

| ID | Given | Expect |
|---|---|---|
| I1 | “SUV”, “ג׳יפון”, “רכב פנאי שטח” | Body type `suv` for all. Q3 registry value `פנאי-שטח` qualifies. Sedan fails. Another qualifying SUV succeeds. |
| I2 | “Audi SUV from 2024 up to ₪150,000” and Hebrew equivalent | Qualifying 2024 Q3 at the cap passes. One shekel over, 2023, other brand or missing year fails. Test strict “under” at equality. |
| I3 | “Electric SUV” or “Toyota SUV” | A nonmatching Audi stays silent even during the demo. Never imply that appending SUV overrides other conditions. |
| I4 | Zero results today, then an eligible car goes live | One alert. Wrong category gives none. Same listing replayed gives none. |
| I5 | Ambiguity, unsupported requirement, unknown make, raw instructions, parser failure, 429, clear, mode change, sign-in/out | No surprise broadening, mutation or data transfer. Exact stored chips and repeatable reset. |
| I6 | 30 distinct watches and 30 publications | Compare each decision with equivalent existing search on identical facts. Zero mismatches on supported cases, zero new AI calls, local filter p95 ≤50 ms per event. |

Run HE/EN fixtures with mixed digits and currency. Parsing target p95 ≤3 s on the rehearsal network, pending indication within 200 ms. Builder owns schema naming and chip presentation. No saved cross-device profiles, marketing channels or inferred preferences from browsing.
