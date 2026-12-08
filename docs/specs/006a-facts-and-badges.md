# Spec 006a: facts, badges and the trust rank (listing-service)

> **Superseded in part (6 Dec 2026):** liens are no longer checked (ADR 004, spec 018). Every mention of `lien_report`, `lien_remark`, `active_pledges`, `history.active_pledge` or `history.no_pledge` below is void.

Read `006-checks-overview.md` first: it has the flow and the shared shapes.

## 1. Goal

listing-service stores every fact about a listing, from the registry, from the seller and from documents, and turns those facts into three badges with reasons, coverage and nudges, a trust rank and the text of the listing card. All of it is plain code with no model call.

Requirements: C-1 to C-14, C-16, C-17, D-6, D-9, D-11, D-12, D-14, D-15, L-7, the template half of R-5, NF-40. Builds on 001, 002, 003 and 014.

```mermaid
flowchart LR
    SUB([submit]) -->|registry + seller facts| F[(facts)]
    RD([worker: store reading]) -->|document facts| F
    F --> EV[evaluate]
    REG[(registry tables:<br/>history, licensed garages)] --> EV
    EV --> RULES[badge rules<br/>pure functions]
    RULES --> BD[(badges:<br/>colour, reasons, coverage, nudges)]
    RULES --> RK[rank_key on the listing]
    RULES --> CARD([listing card text,<br/>returned to the worker])
    BD --> PUB([public listing: badges, facts, documents])
```

## 2. Functional requirements

**Facts (C-1, D-6)**

- **F-1** On submit (first submit and retry), in the same transaction as the status change, the listing's registry facts and seller facts are replaced: the plate lookup's car card is stored as facts with source `registry` and `as_of` the card's data date; the seller's typed mileage is stored as `mileage` with source `seller` and `as_of` the submission time. The lookup outcome (`ok` or `ok_personal_import`) is stored as the registry fact `lookup_outcome`.
- **F-2** Registry fact names: `lookup_outcome`, `plate`, `vin`, `make`, `model`, `commercial_name`, `tyre_front`, `tyre_rear`, `year`, `colour`, `owner_type`, `owner_count`, `last_owner_since`, `first_registration`, `last_test_date`, `test_valid_until`, `last_test_km` (absent when never tested), `never_tested`, `original_use`, each change flag of the card as `flag.<name>`, and one `recall.<recall_id>` per open recall with its type. A value the card does not have is absent, not null. Amended by spec 030 (8 Dec): also `fuel`, `trim`, `gearbox`, `body_type`, `horsepower`, `engine_cc`, `engine_model` and `seats`. Amended by spec 032 (8 Dec): also `list_price_nis`, `importer`, `airbags`, `weight_kg` and one `safety.<code>` per safety system the card lists.
- **F-3** Storing a document's reading replaces that document's facts and updates the document row (type, read method, issue date, issuer, summary, status) in one transaction. It is safe to repeat. When the reading has no issue date, the document's `issue_date` is its upload date and `issue_date_found` is false (D-9).
- **F-4** Document facts are deleted by the database when their document row is deleted (D-15).
- **F-5** A reading of a `vehicle_licence` with outcome `read`, stored while the listing is `live`, whose plate or VIN differs from the registry after normalisation, is stored as `other_car` with no facts (overview, section 4).

**Evaluate**

- **E-1** "Evaluate" reads the listing's facts, the registry's `history` rows for the plate, the licensed-garage list and today's date, and writes the three badges, the listing's `rank_key` and `mileage_label` in one transaction. It returns the badges and the listing card text. It is safe to repeat and gives the same result for the same facts and date.
- **E-2** Block (C-2): while the listing is `checking`, if a read `vehicle_licence` has a verified plate or VIN that differs from the registry after normalisation, evaluate writes nothing and returns `blocked` with the differing field names and both values of each.
- **E-3** Normalisation: plates as digits only; VINs upper-cased with everything but letters and digits removed; text values compared ignoring case and surrounding whitespace. Identity paint-colour comparison also recognizes base colours and compatible shades (spec 028).
- **E-4** Only `verified` facts are used by the rules. `unverified` facts are stored and shown to the seller, and count as "not provided" for the badges.

**Badge rules (C-3 to C-8, C-17)**

The colour tables are in `docs/requirements.md` section 6 and are not repeated here. Each row of those tables is one rule with one id below. A badge's colour is the worst colour any firing rule gives (red, then yellow, then green; grey only when its grey rule fires and nothing else does), and its reasons are all firing rules of that colour plus the informational ones.

| Rule id | Badge | Colour | Fires when |
|---|---|---|---|
| `identity.colour_mismatch` | identity | red | licence and registry paint colours differ after comparison of recognized base colours and explicit shades (literal comparison for other labels), and the colour-change flag is off |
| `identity.ownership_date_mismatch` | identity | red | licence ownership date differs from the start of the last owner period |
| `identity.no_licence` | identity | yellow | no read licence |
| `identity.personal_import` | identity | yellow | lookup outcome `ok_personal_import` |
| `identity.mismatch_explained` | identity | yellow | a licence value differs and a change flag explains it |
| `identity.licence_matches` | identity | green | plate, VIN, model, year and validity date all match the registry |
| `history.mileage_rollback` | history | red | a reading is lower than an earlier-dated one (C-7); params name both readings, their dates and sources |
| `history.total_loss_or_theft` | history | red | the newest claims report has a `total_loss` or `theft` claim, at any age of the report |
| `history.active_pledge` | history | red | the newest lien report has `active_pledges` above 0, at any age of the report |
| `history.safety_recall_open` | history | red | an open recall of type `safety_defect` |
| `history.commercial_origin` | history | yellow | original use is leasing, rental, driving school, state fleet or tourism |
| `history.owner_is_business` | history | yellow | current owner type is dealer or company |
| `history.structure_or_lpg` | history | yellow | a structural-change or LPG flag is set |
| `history.partial_claims` | history | yellow | the newest claims report has `partial` claims, at any age of the report |
| `history.no_claims_report` | history | yellow | no read claims report. Does not fire when `history.nothing_to_judge` does, so grey can be reached |
| `history.document_expired` | history | yellow | a claims or lien report is older than 30 days (C-17); params name the document |
| `history.clean` | history | green | registry mileage and ownership exist, a valid claims report has zero claims, nothing red or yellow fires |
| `history.no_pledge` | history | info | a valid lien report has zero pledges; added to the reasons, changes no colour |
| `history.service_recall_open` | history | info | an open recall of type `service_campaign` |
| `history.nothing_to_judge` | history | grey | first registered before 2017 and no read documents |
| `condition.safety_fault` | condition | red | an inspection has `fault` in chassis and body, engine, gearbox or airbags |
| `condition.inspection_expired` | condition | yellow | the newest inspection is older than 90 days (C-17) |
| `condition.minor_findings` | condition | yellow | the inspection has only `minor` findings, or a `fault` outside the four safety sections |
| `condition.invoices_only` | condition | yellow | garage invoices but no inspection |
| `condition.station_not_licensed` | condition | yellow | the station's licence number is not in the licensed list, or is missing |
| `condition.inspection_mismatch` | condition | yellow | the inspection's VIN differs from the registry, or its odometer does not fit the timeline |
| `condition.inspection_ok` | condition | green | inspection 90 days old or less, licensed station, plate and VIN matching, odometer fitting the timeline, no fault in the safety sections |
| `condition.no_evidence` | condition | grey | no inspection and no invoices |
| `identity.unconfirmed`, `history.unconfirmed`, `condition.unconfirmed` | each | yellow | no colour rule of that badge fires (for example a licence whose model field is missing, or a pre-2017 car with a clean claims report). The fallback, so a badge always has a reason (C-9) |

- **B-1** A red rule can fire only from facts that exist: a missing fact never gives red (C-6). Covered for every red rule (NF-40).
- **B-2** A claims or lien report is "valid" for 30 days from its issue date. Validity gates only green and `history.no_pledge`: an adverse finding is a fact at any age (C-6), so an expired report can still give red or yellow. A document whose issue date was not found (F-3) is treated as expired from the start.
- **B-3** Mileage timeline (C-7): one list of dated readings from `last_test_km` with `last_test_date`, the registry `history` rows of the last-test mileage, every verified `odometer` fact with its document's date, and the seller's mileage dated at submission. Sorted by date; any reading lower than an earlier-dated one fires `history.mileage_rollback`. Two readings on the same date never fire it. A reading from an inspection report or a garage invoice whose issue date was not found is left out of the timeline: dated by its upload day it could sit after a newer registry reading and give a red that no fact supports (C-6). An odometer photo is dated by its upload day, which is when it was taken.
- **B-4** `mileage_label` (C-8): `registry` when the registry has a reading; else `confirmed_by_document` when a dated inspection or invoice reading fits the timeline; else `seller_reported`.
- **B-5** Every stored badge has at least one reason, and every reason lists the ids of the facts it used. A write with no reason is refused in code and by a database constraint (C-9).
- **B-6** Coverage (C-12): each badge has a fixed list of possible sources, and reports how many are present and which are missing. Identity: registry, vehicle licence. History: registry mileage and ownership, claims report, lien report. Condition: inspection report, garage invoices.
- **B-7** Nudges (C-13): for each badge that is not green, the document types that would let a better rule fire, from a fixed table in code beside the rules. Seller only.
- **B-8** The rules live in one module of pure functions: facts, history rows, the licensed-number lookup result and a date in; badges out. It imports nothing that talks to a database, a network or Bedrock (C-10).

**Trust rank (C-16)**

- **T-1** `rank_key` is one integer built so that sorting by it descending gives: no red badge first; then more green badges; then higher total coverage; then the newest document date. A listing whose badges are all grey ranks above any listing with a red badge. The number is never returned by a public route.

**Listing card (R-5)**

- **K-1** A fixed template renders the listing's facts into one text: make and model in Hebrew and English, year, body, fuel, gearbox, seats, mileage with its label, owner count, each badge's colour with a short Hebrew and English label for each of its reasons, and the current price. No model call. Evaluate returns it; the worker sends it to agent-service.
- **K-2** The labels come from the shared message catalogues (`docs/specs/README.md`, Languages), not from strings in Python: `web/messages/he.json` and `web/messages/en.json`, keys `badge_rules.<rule_id>` and `badge_colours.<colour>`. This spec creates the two files with exactly those keys; spec 010 extends them. A test fails when a rule id has no label in either file.

**What the listing shows (C-11, C-12, D-12)**

- **V-1** The public listing (`GET /listings/{id}`, as `ListingDetailOut`) gains `badges` (colour, reasons, coverage; no nudges), `registry_data_date`, `mileage_label`, and `documents`: for each read document its type, issue date, whether the date was found, and its verified facts with quote and page. Never the file, its name, its key or an `unverified` fact.
- **V-2** The seller's listing (`SellerListingDetailOut`) adds the nudges, and every document with its status, including `unreadable` with its reason and `other_car`, and its `unverified` facts.
- **V-3** A listing that is not yet evaluated returns `badges: []`.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-40 | The rules are covered by table-driven tests: every rule id fires on a minimal fact set and does not fire without it; every red rule is tried with each of its inputs missing; both lookup outcomes are covered |
| C-10 | A test fails if the rules module imports boto3, httpx, SQLAlchemy or the service's settings |
| Performance | Evaluate for one listing takes under 200 ms. Re-evaluating 200 live listings takes under 30 s |
| NF-6 | Store-reading and evaluate are safe to repeat |
| NF-24 | Nudges, unverified facts and unreadable documents are returned to the seller only |
| NF-32 | One migration: `facts`, `badges`, the new `documents` columns and the wider status constraint |
| NF-1, NF-35 | As in 001; `contracts/openapi/listing.json` regenerated |

## 4. Interfaces

### Internal, under `/internal/v1`

| Method and path | Caller | Success | Error codes |
|---|---|---|---|
| `PUT /documents/{document_id}/reading` body: the reading (overview, section 3) | worker | `200 {status}` the document's stored status | `404 document_not_found`, `422 validation_error` |
| `POST /listings/{id}/evaluate` | worker | `200 {blocked: null, badges, card_text, model: {make_code, model_code, year} or null}` or `200 {blocked: {fields: [{name, registry, licence}]}}` | `404 listing_not_found`, `409 listing_not_evaluable` (status `draft` or `closed`) |
| `GET /listings/live-ids` | worker | `200 {listing_ids}` | |
| `GET /listings/{id}` | worker | `200 {id, status, plate}` | `404 listing_not_found` |

The internal document list of spec 003 gains `document_type` and `status` values per the overview.

### Public, under `/api/v1`

No new route. `GET /listings/{id}` returns `ListingDetailOut` or `SellerListingDetailOut` with the fields of V-1 and V-2. `ListingOut` and `SellerListingOut` (browse, my listings, my bids) gain `badges` with colour only, `mileage_label` and `registry_data_date`, so list responses stay small.

### Tables (schema `listing`)

`facts`: `id`, `listing_id`, `source`, `document_id` (null unless `document`; deleting the document deletes the row), `name`, `value` (JSON), `quote`, `page`, `status`, `as_of`, `created_at`.

`badges`: `listing_id`, `badge` (key together), `colour`, `reasons` (JSON, at least one), `coverage` (JSON), `nudges` (JSON), `evaluated_at`.

`documents` gains `document_type`, `read_method`, `issue_date`, `issue_date_found`, `issuer`, `summary`, `unreadable_reason`; `status` allows `uploaded`, `read`, `unreadable`, `other_car`.

`listings` gains `mileage_label` and `registry_data_date`.

## 5. Acceptance criteria

1. **AC-1** Submit stores the registry facts of F-2 with the card's data date and the seller's mileage fact; a retry from `check_failed` replaces them and leaves document facts alone.
2. **AC-2** `PUT` reading twice with different fields leaves only the second set of facts and the document row updated; a reading without an issue date sets the upload date and `issue_date_found: false`.
3. **AC-3** Deleting a document (spec 003 route) leaves none of its facts.
4. **AC-4** Block: a `checking` listing with a licence whose VIN differs from the registry: evaluate returns `blocked` with `vin` and both values, and writes no badge. A VIN that differs only by case, spaces or dashes does not block.
5. **AC-5** The same licence stored on a `live` listing becomes `other_car` with no facts, and evaluate is not blocked.
6. **AC-6** Table-driven: each rule id in section 2 fires on its minimal fact set with the stated colour, and not without it (NF-40).
7. **AC-7** Table-driven: every red rule, with each of its input facts removed in turn, does not give red (C-6).
8. **AC-8** An `unverified` fact fires no rule: an inspection `fault` stored `unverified` leaves Condition as if the finding were absent.
9. **AC-9** Mileage timeline: registry 80,000 in 2024, invoice 95,000 in 2025, seller 90,000 today fires `history.mileage_rollback` naming 95,000 and 90,000 with their sources and dates. Readings in rising order do not fire it. A registry `history` row with a higher old reading fires it.
10. **AC-10** Never-tested car: `mileage_label` is `seller_reported`; with a dated invoice reading that fits it becomes `confirmed_by_document`.
11. **AC-11** Expiry: a clean claims report gives History green on day 30 after its issue date and `history.document_expired` yellow on day 31. An inspection gives green on day 90 and `condition.inspection_expired` on day 91. The date is injected.
12. **AC-12** A claims report with no issue date found never gives green.
13. **AC-13** Colour precedence: an Identity fact set that fires a red, a yellow and the green rule together is red, and its reasons are the red one plus any informational ones. (History's green rule cannot fire beside a red one by its own definition.)
14. **AC-14** Storing a badge with an empty reasons list fails in code and fails at the database when the code check is bypassed.
15. **AC-15** Coverage: History with registry rows and a claims report but no lien report reports 2 of 3 with `lien_report` missing. Nudges for a yellow History with no claims report include `claims_report`; a green badge has no nudge.
16. **AC-16** The rules module imports none of boto3, httpx, SQLAlchemy or the settings module.
17. **AC-17** Trust rank: given listings A (grey, grey, grey), B (green, yellow, red), C (green, green, yellow), D (green, yellow, yellow, newer document than E), E (green, yellow, yellow), ordering by `rank_key` descending gives C, D, E, A, B.
18. **AC-18** The card text for a fixture listing contains the make and model in Hebrew and English, the year, the mileage and every badge colour, and is identical on a second evaluate.
19. **AC-19** Public listing: badges without nudges, verified document facts with quote and page, no file name, no `unverified` fact, no `unreadable` document. The seller's view of the same listing has all of them. `rank_key` appears in neither.
20. **AC-20** Evaluate on a `draft` returns `409 listing_not_evaluable`; evaluate twice on a `checking` listing gives equal badges.
21. **AC-21** Browse order is unchanged in mechanism (spec 001) and now reflects AC-17 once badges exist.
22. **AC-22** `GET /internal/v1/listings/{id}` returns the status and plate of a listing in any status, and `404 listing_not_found` for an unknown id.
23. **AC-23** The migration upgrades a database holding spec 003 documents (status `uploaded`) and downgrades cleanly.
24. **AC-24** Undated readings: a garage invoice with odometer 60,000 and no issue date found, on a car whose registry reading is 90,000 from last year, does not fire `history.mileage_rollback` and its reading is not on the timeline. The same invoice with its date found, dated before the registry reading, is on the timeline and fires nothing. An inspection with no issue date found never gives Condition green.
25. **AC-25** Fallback: a read licence with no model field gives Identity yellow with `identity.unconfirmed`; a pre-2017 car with no documents gives History grey with `history.nothing_to_judge` alone.

## 6. Out of scope

Reading documents (006b). Running the flow, transitions and the nightly trigger (006c). Chunks and the listing card's embedding (004, 006b, 006c). Wording of reasons and nudges in Hebrew and English, and the fixed "what is not checked" notice (010). C-15, C-18, C-19, D-13 and NF-8 (follow-up spec). Filtering browse by badge colour (L-10, should).

## 7. Left to the Builder

How `rank_key` packs its four parts into one integer. How facts are indexed. Whether registry facts are copied from the lookup function's result or its tables. The exact card template wording. How the injected date reaches the rules in the routes.
