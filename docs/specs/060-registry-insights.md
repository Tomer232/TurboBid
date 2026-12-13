# 060 · Israeli model comparisons

Ready for Builder, 13 December 2026. Implements course view §§3, 5, 6 and 8. Amends 014 G-13.a and 016 MS-1/4. See [measured cases](../data/registry-insights-2026-12-13.md) and ADR 013. Tomer chose seller lookup and the buyer listing.

## Goal

Show how common a car is in its Israeli registration cohort and what the registry can reliably say about that group. Make one successful load reproducible and comparable with the preceding successful date.

```mermaid
flowchart LR
    S[Existing registry.sync] --> L[Listing loader]
    L -->|Complete successful inputs| P[Publish in one transaction]
    L -->|Missing or failed input| K[Keep prior publication]
    P --> H[(Dated aggregates)]
    P --> M[(Current model_stats)]
    M --> U[Plate result, sell turn and listing]
    M --> A[Existing model chunk path]
```

## Behaviour and interfaces

**RI-1 · G-1, G-7, G-13, C-19.** Use active vehicles, one vote per plate, including the subject if present. Group on make code, model type, exact commercial name after trimming, whitespace collapse and uppercase, manufacture year and same first-registration year. Do not merge body names, strip suffixes, infer aliases or cross years. Require usable make/model codes, name, type, year and valid registration month. For this version compare only cars first registered in the manufacture year. Skip other or missing years, including on lookup. An existing (make_code, model_code, year) key mapping to more than one eligible family/type is ambiguous, withhold its lookup. For unambiguous keys materialize the family figures plus that code's vehicle count. Do not reveal a below-30 variant count, even though its members can use the family figures. Verify family/type against the listing snapshot. No individual identifiers in stats, history, logs or reports.

**RI-2 · G-13.** Publish a cohort only at 30 cars. Independently require at least 30 observations and at least half of cohort cars for each mileage, period, leasing or colour statistic. Always carry support counts, each car counted at most once in its denominator. These are product safeguards, not statistical confidence. Reuse existing response fields where compatible.

* Count valid last-test readings, no-test (source zero), and remaining unavailable/excluded. Valid means positive km, test month strictly after registration month, test date no later than snapshot date. Use median km rounded to nearest integer and median age in completed calendar months at the test (month difference) on those same observations. No extrapolation, mean, individual comparison or trimming by an arbitrary maximum. Suppress both medians when support fails. Explain sparse readings with the valid count out of total.
* Count distinct recorded ownership start months per plate, including dealers, as stored by the loader. Missing timeline is unknown. Use median periods (legacy median_owner_count field) plus vehicles with timelines. Never call these distinct owners or current hand. Leasing/rental is the share of matched mileage rows bearing the original-use marker (ordinary blanks in matched rows count as unmarked). Give denominator. Do not infer from the current holder.
* Count distinct vehicles with open records and distinct open campaign IDs, including service campaigns. Use the open file only. Zero means no open matches on file on the load date. No historical incidence, safety verdict or inference about this car.
* Most common registered colour family, its count and recognized denominator. Map known Hebrew labels conservatively to stable codes with EN/HE names, including ivory white, black/metallic black, grey/dark metallic grey and silver distinct from grey. Skip unknown or ambiguous colours. Hide ties. No badge-rule change.

**RI-3 · G-3 to G-5, G-11, G-13, NF-5/6/39.** Replace the existing rebuild in execute_run. First and subsequent publications use the same path and loader lock. Only publish after an OK run including vehicles, mileage, ownership and recalls, all successful with one common non-null loader data_date. Missing inputs, a partial or failed run, or mixed dates leave the prior stats and timestamps untouched. Preserve independent raw dataset commits. Store aggregate history keyed by cohort and loader date with successful run provenance and support counts. Keep at least the first, current and previous successful dates. Same-date retry replaces that date atomically, without duplicate rows, advancement of the previous date or phantom change. Refuse older dates. Compare car count with the same cohort on the immediately preceding published date, with explicit date and signed delta, null if absent or first. No carry-forward of vanished cohorts. Commit history and replacement of current stats together. Roll back on a build failure, expose a sanitized run error and partial outcome, allow normal retry. Log aggregate outcome, counts and duration. Document first load, retries, dates, comparison and a read-only aggregate audit query. No new scheduler, event, AWS call, full-fleet embedding job or external dependency.

**RI-4 · G-9, C-19, I-6/7, R-1.** Extend current listing-service model_stats and its internal model-stats response, both listing detail views, plus optional sibling model_stats on PlateLookupOut and SellTurnOut (valid new-car result). Keep ModelKey. Include cohort label, year, type, variant support when publishable, RI-2 values and denominators, loaded date, build timestamp, comparison date and count change. Absent for personal imports, invalid/unsupported lookups, uncertain keys and legacy unqualified data. Use the existing registry stale-days policy on the published date. Withhold expired statistics on all reads including internal (404 no_stats), never relabel an old build as fresh. Migration, ORM, schemas, TS, mocks and generated OpenAPI move together. Never persist comparisons in car facts, badges, seller text or drafts as evidence.

**RI-5 · C-19, I-1, I-6, Q-7.** Share a concise neutral HE/EN panel beside buyer badges and after successful plate lookup in the seller form and sell chat, without blocking continuation or repeating on each chat turn. Identify model name, manufacture/registration year, Israel, active car count and registry load date, with explicit model-only scope. Show qualified median and age or coverage explanation, and common colour with fraction. Use compact secondary details for variant, recorded periods, leasing marker, open vehicles/campaigns and dated change. Include denominators. Use localized numbers, dates and bidi. No recommendation or badge colour. Clear on car change or missing stats. Update the existing bilingual agent template and client with the same qualified facts, denominators, date and scope, retaining model-only citations and refresh/removal semantics. Prevent legacy/suppressed or expired model text from being used as fresh evidence, including between publication and chunk refresh. No live calls in tests.

## Acceptance and budgets

1. **AC1** Real Postgres fixtures show two small variants pooling, a separate Sportback, disjoint makes/types/registration years, malformed and ambiguous keys, 29/30 boundary and no duplicate votes with multiple recall IDs and periods. A sparse variant gets family context without an exact small count.
2. **AC2** Cover zero, null, absent, same-month, future, valid and extreme mileage, even median, age, 29/30 and half coverage, unknown history, same-month periods, dealer, original-use denominator, colour synonyms/unknown/tie and zero open records. Test a young cohort with 8/239 readings or equivalent imbalance. No mileage estimate leaks through any consumer.
3. **AC3** From an empty migrated DB exercise publication, retry, changed day after gap, new/disappearing group, skipped subset, partial, stale, injected failure and recovery. Assert prior publication survives, no double counting and correct comparison. Keep legacy tests meaningful, revising superseded expectations explicitly.
4. **AC4** Test public, seller (including chat) and internal responses, old/missing data and model-only agent text/removal with mocked embeddings. HE and EN component tests verify placement, names, denominators, sparse state, RTL numbers, no personal-import panel, no badge impact and no extra fetch. Regenerate contracts, lint, typecheck and run affected then combined offline suites.
5. **AC5** At most one extra indexed stats lookup on a plate or detail read, zero aggregate queries or network calls per visitor for this feature. No reader lock during computation. Keep existing 60 min full-load budget. Report local timing separately, leave instance-scale timing unverified. No real plates, VINs, personal files, secrets or production data in tests or Git.

## Boundaries and Builder decisions

No change to individual owner/recall/mileage rules, auction, ranking, 059 work, or shared progress. No anonymous comparisons across ages, predictions, prices, defect rates or charts on the listing. Builder owns internal SQL, indexes, storage representation, component layout, field names for new data and test layout within these semantics. Use existing stacks, no new dependencies.
