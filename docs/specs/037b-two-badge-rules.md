# Spec 037b: the two badges (listing-service, worker)

Read ADR 008 and `037-two-badges-overview.md` first. This part replaces the badge table of 006a, and the rules added by 016 (OR-1), 022 and 029. What 006a says about facts (F-1 to F-4), the block (E-2), normalisation (E-3), verified-only facts (E-4), reasons (B-1, B-5), the pure module (B-8), the mileage timeline (B-3) and the mileage label (B-4) still holds.

## 1. Goal

listing-service stores catalogue facts from any document and turns facts into a Seller badge and a Car badge with reasons, notices, coverage and nudges, a trust rank and the listing card text. All of it is plain code with no model call.

```mermaid
flowchart LR
    F[(facts:<br/>registry, documents, seller)] --> OW[ownership window]
    OW --> CL[claims coverage]
    OW --> SV[service visits]
    F --> TL[mileage timeline]
    F --> LI[licence against registry]
    CL --> SB[Seller badge:<br/>were the required items shown?]
    SV --> SB
    TL --> SB
    LI --> SB
    CL --> CB[Car badge:<br/>what was found?]
    SV --> CB
    TL --> CB
    LI --> CB
    SB --> RK[trust rank, card text]
    CB --> RK
```

## 2. Functional requirements

**Storing a reading**

- **SR-1** The reading of the overview is stored as today: one fact per field, the document row updated, in one transaction, safe to repeat. `document_type` accepts `insurance_policy`. `summary` is stored as null.
- **SR-2** Other car by chassis number: a reading of any type except `vehicle_licence` whose verified `vin`, or verified `vin_ending`, does not match the registry's chassis number (a `vin_ending` matches when the registry's value ends with it, after normalisation) is stored as `other_car` with no facts. A `vehicle_licence` keeps the rules of 006a E-2 and F-5.
- **SR-3** A PDF may have up to 10 pages (D-1, was 5): real policy schedules have 7.

**Which facts a rule may use**

- **SO-1** Source order (ADR 008, section 4). Licence rules read identity fields only from a document of type `vehicle_licence`. An identity field from any other document (make, model, year, colour, tyres) is stored and shown, and fires no rule. Only SR-2 compares another document's chassis number.

**The ownership window**

- **OW-1** One pure function gives the window from today's date and the facts. Start: the later of the ownership start and three years before today. Ownership start: the registry's `last_owner_since` (the first day of that month); without it, the licence's verified `ownership_date`; without either, three years before today. End: 30 days before today. When the start is not before the end, the window is empty.
- **OW-2** Claims coverage. A claims period counts when its `.from`, `.to`, `.claims_count` and `.basis` are all verified, its basis is `official_report`, `insurer_report`, `insurer_record` or `previous_insurer_letter`, and its document was read with `read_method` `text` (C-18). It covers from its `.from` to the earlier of its `.to` and its document's issue date; a document whose issue date was not found covers nothing. The window is covered when the counted periods cover it with no gap longer than 31 days, at the edges included. An empty window is covered, and so is any window of 31 days or shorter, because all of it is an ignorable gap.
- **OW-3** Service window: from the window start to today.

**Rules**

A badge's colour is the worst colour any firing rule gives (red, yellow, then green; Car is grey only when its grey rule fires and no red or yellow one does). Its reasons are the firing rules of that colour plus every firing notice.

| Rule id | Badge | Level | Fires when |
|---|---|---|---|
| `seller.licence_colour_mismatch` | seller | red | licence and registry paint colours differ (028) and the colour-change flag is off |
| `seller.licence_ownership_date_mismatch` | seller | red | the licence ownership date differs from the start of the last owner period |
| `seller.no_licence` | seller | yellow | no read licence |
| `seller.licence_incomplete` | seller | yellow | a read licence where plate, chassis number, model, year or validity date is missing, unverified or does not match the registry, and no red rule fires |
| `seller.photo_colour_mismatch` | seller | yellow | the photo colour disagrees with the papers (029, ADR 007) |
| `seller.claims_not_covered` | seller | yellow | the window is not covered (OW-2). Params: the window's dates and each uncovered stretch |
| `seller.claims_report_not_original` | seller | yellow | the window would be covered if scanned or photographed reports counted. Fires instead of `seller.claims_not_covered` |
| `seller.mileage_unverified` | seller | yellow | as `history.mileage_unverified` (022, 019): nothing but the seller's word behind the mileage |
| `seller.no_service_records` | seller | yellow | the service window is 15 months (457 days) or longer and holds no verified service visit |
| `seller.inspection_expired` | seller | notice | the newest inspection is older than 90 days; it then counts for nothing |
| `seller.station_not_licensed` | seller | notice | the inspection station's licence number is missing or not in the licensed list; the inspection then counts for nothing |
| `seller.complete` | seller | green | no red or yellow Seller rule fires. Params: the window's dates |
| `car.licence_colour_mismatch`, `car.licence_ownership_date_mismatch` | car | red | as the Seller rules of the same name |
| `car.mileage_rollback` | car | red | a reading lower than an earlier-dated one (006a B-3). Each verified `service_visit.N.odometer` joins the timeline dated by its `.date`; a visit without a verified date is left out |
| `car.total_loss_or_theft` | car | red | any verified claim with damage type `total_loss` or `theft`, in any document, at any age |
| `car.safety_recall_open` | car | red | an open recall of type `safety_defect` |
| `car.safety_fault` | car | red | an inspection has `fault` in chassis and body, engine, gearbox or airbags |
| `car.claims_found` | car | yellow | any verified claim of type `partial`, or any verified `claims_count` above 0, in any document, on any basis, at any age |
| `car.structure_or_lpg` | car | yellow | a structural-change or LPG flag is set |
| `car.body_repair` | car | yellow | a verified service visit of kind `body_repair`. Params: its date |
| `car.service_overdue` | car | yellow | at least one verified service visit lies in the service window, and the window holds a stretch of more than 15 months (457 days) with no visit of kind `routine`. Stretches run between the window start, each routine visit and today |
| `car.minor_findings` | car | yellow | an inspection has only `minor` findings, or a `fault` outside the four safety sections |
| `car.inspection_mismatch` | car | yellow | the inspection's chassis number differs from the registry, or its odometer does not fit the timeline |
| `car.personal_import` | car | notice | lookup outcome `ok_personal_import` |
| `car.licence_mismatch_explained` | car | notice | a licence value differs and a change flag explains it |
| `car.commercial_origin` | car | notice | original use is leasing, rental, driving school, state fleet or tourism |
| `car.service_recall_open` | car | notice | an open recall of type `service_campaign` |
| `car.clean` | car | green | the window is covered (OW-2), the counted periods hold zero claims, and no red or yellow Car rule fires. Params: the window's dates |
| `car.not_enough_shown` | car | grey | the window is not covered and no red or yellow Car rule fires |

- **RU-1** Every rule id of 006a, 016, 022 and 029 not in this table is removed, with its label. `history.owner_is_business`, `condition.invoices_only`, `condition.no_evidence`, the three `.unconfirmed` fallbacks and `history.document_expired` have no successor: the two-badge table always gives each badge a colour reason.
- **RU-2** Red needs a fact (C-6): covered for every red rule with each input removed in turn (NF-40). An inspection that is expired or from an unlisted station (the two notices) fires no Car rule and adds nothing to coverage.
- **RU-3** The rules stay one module of pure functions importing nothing that talks to a database, a network or Bedrock (C-10). `INFO` becomes `notice`.

**Coverage, nudges, rank, card**

- **CV-1** Seller coverage: vehicle licence, claims for the window, mileage evidence, service records (possible only when `seller.no_service_records` could fire), pre-purchase inspection (always possible, never required). Car coverage: registry, claims for the window, service records, pre-purchase inspection.
- **CV-2** Nudges, Seller: `vehicle_licence` for the licence rules; `claims_report` for the two claims rules; `odometer_photo` and `garage_invoice` for mileage; `garage_invoice` for service records. Car: `claims_report` when grey. A green badge has none.
- **CV-3** Trust rank (C-16): unchanged order and packing; green badges now count 0 to 2.
- **CV-4** The listing card (R-5) has one line per badge, Seller then Car, with colour and reason labels; notices are listed after the colour reasons.

**Every surface in this service**

- **SF-1** `BadgeName` is `seller` or `car` everywhere: schemas, the `badges` table constraint, browse and find filters (`green` takes the two names; `no_red` unchanged), `find_why`, the answer context sent to agent-service (reasons carry `level`), emails and the MCP results. A reason carries `level` in every response that carries reasons. `ListingOut` badges gain `has_notice`.
- **SF-2** Labels: `web/messages/he.json` and `en.json` hold `badge_rules.<rule_id>` for exactly the ids above, grouped under `seller` and `car`; the email catalogues hold `badge_names.seller` and `badge_names.car`. The catalogue test in `web/scripts` is updated in this PR. Hebrew names: Seller badge "שקיפות", Car badge "הרכב". Every fact name of the catalogue has a label in both languages; indexed names resolve by their pattern.
- **SF-3** A stored notification or event that names a removed badge is rendered without that line; it never raises.
- **SF-4** The listing detail keeps returning each read document with its verified facts, quote and page (006a V-1, V-2). The seller's view also returns the unverified ones.
- **SF-5** Registered garage. Each service visit in the listing detail carries `garage_registered: true` when its verified `garage_licence_number` is in the Ministry's licensed-garage register (G-12, already loaded and already used for inspection stations), with the register's name for that licence. Otherwise the field is absent: many invoices print no licence number, so a miss says nothing and fires no rule. No colour depends on it.

**Migration**

- **MG-1** One migration: the badge-name constraint, deletion of every `badges` row and every fact of source `document`. Backward compatible in the sense of 011 D-5 where it can be; where it cannot (the constraint), the PR says so.
- **MG-2** On the first start after the migration, without a manual step and exactly once: each document of every `live` listing is queued for a re-read through 027's recheck path, and every `live` and `closed` listing is evaluated once. A `closed` listing is evaluated from its registry and seller facts only; nothing else about it changes. The worker carries whatever message this needs.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-40 | Table-driven tests: every rule id fires on a minimal fact set with its level and not without it; every red rule with each input missing |
| C-10 | The import test of 006a stays and passes |
| Performance | Evaluate for one listing under 200 ms; 200 live listings under 30 s |
| NF-6 | Store-reading, evaluate and the MG-2 run are safe to repeat |
| NF-24 | Nudges and unverified facts reach the seller only |
| NF-1, NF-35 | `contracts/openapi/listing.json` regenerated |

## 4. Interfaces

No new public route. Changed shapes: `BadgeName`, `BadgeOut.reasons[].level`, `BadgeColourOut.has_notice`, `DocumentTypeCode`, `FindFilters.green`, the answer context. Upload accepts 10-page PDFs. The injected date reaches the window function the way it reaches the rules today.

## 5. Acceptance criteria

1. **AC-1** Window: today 2026-12-09, `last_owner_since` 2024-07 gives 2024-07-01 to 2026-11-09. `last_owner_since` 2019-03 gives 2023-12-09 to 2026-11-09. Ownership since 2026-11 gives 2026-11-01 to 2026-11-09. Ownership since 2026-12 gives an empty window.
2. **AC-2** Coverage: three counted periods 2024-07-31 to 2025-07-31, 2025-08-01 to 2026-07-31 and 2026-08-01 to 2027-07-31, on a report issued 2026-12-09, cover the first window of AC-1 (the 30-day gap at the start is ignored). Without the middle period the window is not covered and the params name that stretch.
3. **AC-3** Strength: the same periods with basis `declaration` or `not_verified`, or with no `.claims_count`, cover nothing. With a counted basis on a document read as `image`, `seller.claims_report_not_original` fires and `seller.claims_not_covered` does not.
4. **AC-4** A report issued 2026-10-01 (older than the window end) leaves 2026-10-01 to 2026-11-09 uncovered: Seller yellow.
5. **AC-5** The real-shaped green case: matching licence, registry mileage, the AC-2 report with zero claims, two routine service visits 12 months apart: Seller green `seller.complete`, Car green `car.clean`, each with the window in its params.
6. **AC-6** One-month owner (ownership since 2026-11): a 9-day window, covered by OW-2 with no claims document, matching licence, registry mileage, no other document: Seller green, Car green. A three-month owner (since 2026-09) with the same evidence is Seller yellow `seller.claims_not_covered`, Car grey, and reaches green on both with one report covering 2026-09-01 to 2026-11-09.
7. **AC-7** Body repair: AC-5 plus a visit of kind `body_repair`: Seller green, Car yellow `car.body_repair`.
8. **AC-8** A declared claim: AC-5 plus a period with basis `declaration` and `claims_count` 1: Car yellow `car.claims_found`.
9. **AC-9** No documents on a 2020 car: Seller yellow with `seller.no_licence`, `seller.claims_not_covered` and `seller.no_service_records`; Car grey `car.not_enough_shown`.
10. **AC-10** Notices: an ex-leasing personal import with AC-5's evidence is Car green with two notice reasons and `has_notice` true.
11. **AC-11** Service overdue: visits in the window, routine ones 16 months apart: `car.service_overdue`. Only a `repair` visit in a 2-year window: `car.service_overdue` and no `seller.no_service_records`. A window of 14 months with no visit: neither fires.
12. **AC-12** Licence colour mismatch with the flag off: both badges red, each with its own rule id.
13. **AC-13** Table-driven NF-40 coverage of the whole table, including every red rule with each input removed.
14. **AC-14** SR-2: a job card whose `vin_ending` is not the ending of the registry's chassis number is stored `other_car` with no facts; one that is the ending is stored `read`. SO-1: a policy schedule stating another colour fires no rule.
15. **AC-15** Mileage: a service visit at 19,980 km dated after a registry reading of 25,000 km fires `car.mileage_rollback` naming both.
16. **AC-16** Trust rank: (green, green) above (green, yellow) above (yellow, grey) above any listing with a red badge.
17. **AC-17** Browse with `green=car` returns only listings whose Car badge is green; `green=identity` is `422`.
18. **AC-18** Card text, email badge lines and the MCP listing result name the two badges and their reasons in both languages; a stored notification with `badge: "history"` renders without that line.
19. **AC-19** A label exists in both catalogues for every rule id of the table and none for a removed id; every catalogue fact name resolves to a label.
20. **AC-20** Migration on a database with three-badge rows, document facts and one live listing with one read document: after upgrade and first start there are no old badge rows and no document facts, one recheck is queued for that document, and the live and closed listings each have two badges. Running the start again queues nothing.
21. **AC-21** An 8-page PDF is accepted; an 11-page one is rejected with the existing code.
22. **AC-22** SF-5: a service visit whose licence number is in the register is returned with `garage_registered: true` and the registered name; one with an unknown or missing number has no such field, and the badges are the same in both cases.
23. **AC-23** The rules module imports none of boto3, httpx, SQLAlchemy or the settings module.

## 6. Out of scope

Reading documents (037a). The web (037c). Earlier owners' periods. Costs. Changing the worker's check flow.

## 7. Left to the Builder

The wording of the reason labels in both languages (the Architect reviews it; follow the tone of the existing ones and state the period in `seller.complete` and `car.clean`). How MG-2 is triggered and made once-only. Internal structure of the window and coverage functions. How `has_notice` is stored or derived.
