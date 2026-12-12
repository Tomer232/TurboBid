# 051a · Evidence and the two verdicts

## Goal

Implement [051](../051-disclosure-and-vehicle-history.md) AC-1 to AC-9 and [course spec](../../spec.md) §§2–5. This package owns the pure evaluation and the evidence it needs. Keep it callable alongside the existing rules until cutover.

## Rules and inputs

C-1 to C-12, C-17 to C-20, D-6, D-10, NF-40. Start in `listing/badge_rules.py`, `facts.py` and the agent's field catalogue and validators. Evaluate from one immutable snapshot and one Israel-local evaluation date. Keep evidence references for every decision.

- **A1.** Accept the existing verified fields plus explicit repair scope (cosmetic only, significant, serious structural or unspecified), repair date, documented safety repair and inspection annotation, and routine-service classification. Require the source page, supporting passage and matching vehicle under existing validation. An unknown value remains unknown. Preserve partial claims as claims. Never use a repair date as an accident date. A model can extract wording but cannot choose the verdict. Add the fields to the existing read pass and validate them before use.
- **A2.** Represent ownership as exact day, month or unknown. Prefer a consistent verified licence date. With a month alone use its first day as the lower bound for requested dates and disclose month precision. Do not credit a service that could belong to another owner in a tied month without independent attribution. A material ownership mismatch goes to 051c. Remove the fallback that assumes three years of ownership when both dates are absent.
- **A3.** Use inclusive calendar dates. Subtract years and months with end-of-month clamping. Intersect qualifying original evidence under C-18 with [max(ownership start, today minus three years), today minus 30 days] and cap each interval at its issue date. Ignore invalid, inverted and future intervals. Union overlapping or adjacent days. Subtract the union from the requested interval, excluding covered endpoints. Keep every actual gap. Only a positive intersection and no single gap over 31 days can earn claims. A tolerated gap never increases the covered-day count. Missing ownership or an empty interval gives no credit.
- **A4.** Basics require both the matching accepted licence and consistent accepted odometer photo. A dated routine visit in this ownership on or after today minus 24 months earns service. Deduplicate repeated visits by validated visit identity, counting ambiguous same-day copies once. A repair alone earns no service credit. Preserve old visits. Calculate the gap from the later of ownership start and latest eligible routine visit, independently of the three-year claims cap.
- **A5.** Emit the earned groups even when basics are absent. Without basics show a grey dash and null level. Otherwise level = 1 + service earned + claims earned. All levels are green unless an unresolved verified seller conflict overrides the colour to red. Preserve earned groups and level on red. Prior owners' evidence never grants Seller credit.
- **A6.** Use [§6](../../requirements.md#6-checks-and-badges) in descending priority. Any red finding outranks yellow. Any yellow finding outranks incomplete evidence. With neither, require basics and qualifying claims for green, else grey. A confirmed missed service is yellow. A seller explanation, absent receipt or parked vehicle alone cannot establish missed care. A generic modification flag never establishes structural damage. A current claim can grant disclosure credit and still yield a Car finding. Notices cannot change colour. Retain all reasons and show the strongest first, with stable rule ID order within severity.

## Interface

Return two evaluations with badge, colour, headline code, nonempty structured reasons, notices and public coverage. Seller adds nullable level and the earned set drawn from `basics`, `service`, `claims`. Keep ownership precision, requested interval, actual covered intervals, uncovered intervals, covered and requested days, distinct visits, and private action candidates separate. Earlier events enter Car only through 051b. No private file references in public reason parameters. 051d owns storage and outward contracts.

## Acceptance tests

| ID | Input | Expected |
|---|---|---|
| A-1 | All eight group combinations, with and without unresolved seller conflict | Exact levels and colours under A5. A missing file alone cannot be a conflict |
| A-2 | Evaluate 12 Dec 2026, owned since 2005 | Claims window 12 Dec 2023 through 12 Nov 2026. Routine service 12 Dec 2024 qualifies, 11 Dec 2024 does not |
| A-3 | One covered day, no days, 31 vs 32 uncovered days at start, middle and end, nested intervals, duplicates, leap day | Correct union, dates and credit. No evidence cannot pass a short window |
| A-4 | Audi with basics, two visits and partial history, then add the missing interval | Seller 2 → 3, Car grey → green if clear. Add a significant repaired collision and Car becomes yellow only |
| A-5 | Old verified rollover in mileage, tyre change, missing recent records and complete new disclosure | Car red, all reasons retained, Seller 3 if all current groups earned. A single mileage reading never establishes a reversal |
| A-6 | Licence safety repair date, vague body repair, claim count, unrelated paint invoice, serious damage | Keep repair date distinct. Never infer collision from count alone or clear an unrelated finding. Serious damage wins |
| A-7 | Tied ownership month, earlier service, unknown owner date, invalid licence identity | No invented owner ordering or eligibility. Preserve the existing identity block |

## Constraints and handoff

NF-12 to NF-17, NF-40. Zero extra model calls, no network or database reads in the evaluator. Five-document pipeline p95 target 90 seconds. Require all new decision branches covered by table tests with mocked reads. No production data migration, seller API or UI. Builder chooses helper boundaries and test layout. Apply the confirmed decisions in 051 §7.
