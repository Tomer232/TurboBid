# Spec 037: the fact catalogue and the two badges (overview)

Implements ADR 008. Read the ADR first, then this file, then your part. Where this spec and 006, 016, 018, 019, 022, 027, 028 or 029 disagree, this spec wins; everything in them that this spec does not mention still holds.

## 1. Goal

Any document a seller uploads is read as a whole file into facts from one fixed catalogue. Nothing private is stored. Code turns the facts into two badges: **Seller** (did the seller show everything asked for their own period) and **Car** (did the car pass, on what was shown).

| Part | Service | File |
|---|---|---|
| 037a | agent-service, eval runner | `037a-catalogue-reader.md` |
| 037b | listing-service, worker | `037b-two-badge-rules.md` |
| 037c | web | `037c-two-badges-web.md` |

Requirements: D-1, D-4 to D-11, D-13, C-3 to C-5, C-12, C-13, C-16 to C-18, NF-17, NF-26, as rewritten in `docs/requirements.md` with this spec.

**How it merges.** The three parts change one contract at the same time, and `main` must work after every merge. So the parts are built in parallel against the shapes in section 3, each on its own branch `feat/037a-…`, `feat/037b-…`, `feat/037c-…`, and each opens its PR against the integration branch `feat/037-two-badges`, not `main`. CI runs on those PRs. The Architect reviews and merges each part into the integration branch, then opens one PR from it to `main`. A Builder never targets `main` in this spec.

## 2. The flow

```mermaid
sequenceDiagram
    participant W as worker
    participant A as agent-service (037a)
    participant B as Bedrock
    participant L as listing-service (037b)
    W->>A: read document (S3 location, listing plate)
    A->>B: one call: the whole file → type, catalogue facts, quotes
    Note over A: validate, check quotes, scrub private data,<br/>build chunks from the facts. Page text is dropped
    A-->>W: reading
    W->>L: store reading (facts)
    W->>L: evaluate
    Note over L: ownership window, Seller badge, Car badge,<br/>notices, coverage, nudges, trust rank. No model call
    L-->>W: two badges + listing card text
```

The worker's sequence of calls does not change (006c, 017, 027).

## 3. Shared shapes

### Document reading (037a returns it, the worker carries it, 037b stores it)

```
document_id
outcome            "read" | "unreadable" | "other_car"
document_type      vehicle_licence | claims_report | insurance_policy | inspection_report |
                   garage_invoice | odometer_photo | other        (null when unreadable)
read_method        "text" | "image"
issue_date         YYYY-MM-DD or null
issuer             an organisation, never a person; or null
summary            always null (kept in the shape; no free text about a document is stored)
unreadable_reason  "illegible" | "empty" | "extraction_invalid"
fields[]           name, value, quote, page, status ("verified" | "unverified")
revision           as in 027
```

`document_type` is a label for display and nudges. It no longer limits which facts a document may yield: any type may carry any field below. `insurance_policy` is new: a policy schedule or a compulsory-insurance certificate. `claims_report` covers the Har HaBituach report and an insurer's claims or no-claims report. `garage_invoice` covers invoices, job cards and service-book pages. A document with no catalogue fact is `other` with empty `fields`.

`read_method` reports the file: `text` for a PDF with a text layer on every page, even a garbled one; `image` for an image file or a PDF with a page without a text layer. Which text the quotes were checked against is a separate, internal choice (037a RD-3, amended by 045 OR-1). C-18 reads it.

### The catalogue: every field name that may exist

`N` counts from 1 inside one document.

| Kind | Field names | Value |
|---|---|---|
| Identity | `plate`, `vin`, `vin_ending`, `make`, `model`, `year`, `colour`, `ownership_date`, `validity_date`, `tyre_front`, `tyre_rear` | as in 006; `vin_ending` is 5 to 16 letters and digits, used when the document prints only part of the chassis number |
| Claims period | `claims_period.N.insurer`, `.from`, `.to`, `.claims_count`, `.basis` | dates; integer ≥ 0; basis is one of `official_report` (Har HaBituach), `insurer_report`, `insurer_record` (a renewal table row marked as the insurer's own record), `previous_insurer_letter`, `declaration`, `not_verified` |
| Policy period | `policy_period.from`, `policy_period.to` | dates, may be in the future; the period the document's own policy covers; never claims evidence (spec 042) |
| Claim | `claim.N.date`, `claim.N.damage_type`, `claim.N.loss_of_value_percent` | date; `partial`, `theft` or `total_loss`; integer 0 to 100 |
| Use | `use` | `private` or `commercial` |
| Mileage | `odometer` | positive integer, dated by the document's issue date (an odometer photo: its upload day) |
| Service visit | `service_visit.N.date`, `.odometer`, `.garage_name`, `.garage_licence_number`, `.work`, `.kind` | `work`: what was asked or done, at most 200 characters, in the document's language; `kind`: `routine`, `repair` or `body_repair` |
| Inspection | `inspection.date`, `inspection.station_name`, `inspection.station_licence_number`, `inspection.odometer`, `inspection.finding.<section>` | sections and values as in 006 (`engine`, `gearbox`, `brakes`, `suspension`, `chassis_body`, `airbags`; `ok`, `minor`, `fault`) |
| Equipment | `equipment.N` | one safety system or anti-theft device, at most 80 characters |
| Car note | `note.N` | one sentence about the car's equipment, condition or history that fits no other kind, at most 200 characters |

Limits per document: 10 claims periods, 20 claims, 20 service visits, 20 equipment items, 10 notes. A `claims_period` without an explicit number has no `.claims_count` field: a blank is never sent as 0.

Never a field, a value or part of a quote: a person's name, ID number, address, phone number, email or birth date; a policy, claim, customer, account, card, reference or contract number (spec 042); a driver's record; any amount of money; payment details; policy terms and conditions; a statement about the future (for example expected yearly mileage); a damage diagram.

### Badge (037b returns it; 037a receives it with a question; 037c shows it)

```
badge      "seller" | "car"
colour     "green" | "yellow" | "red" | "grey"          ("seller" is never grey)
reasons[]  rule_id, level ("colour" | "notice"), params, fact_ids[]
coverage   present, possible, missing[]
nudges[]   document types that would improve it          (seller only)
```

A `notice` reason changes no colour. Every badge keeps at least one reason of level `colour` (C-9). List responses (`ListingOut`) carry `badge`, `colour` and `has_notice` only. The rule ids are listed in 037b section 2 and are part of the contract; 037c needs a label for each in both languages.

### Details fixed on 9 Dec, after Builder questions

Reason params (dates as `YYYY-MM-DD`):

| Rule | Params |
|---|---|
| `seller.complete`, `car.clean`, `car.not_enough_shown`, `seller.claims_report_not_original` | `from`, `to`: the ownership window. Both absent for an empty window |
| `seller.claims_not_covered` | `from`, `to`, `gaps: [{from, to}]` |
| `car.body_repair` | `date` |
| `car.service_overdue` | `from`, `to`: the stretch with no routine service |
| `seller.no_service_records` | `from`, `to`: the service window |
| every rule that existed before 037 | the params it had, under its new id |

Registered garage (037b SF-5): the fact entry named `service_visit.N.garage_licence_number` carries two optional keys, `garage_registered: true` and `registered_garage_name`, in the public and seller listing responses. Absent when not registered.

Nudges: "seller only" is the audience. Both badge objects carry `nudges` in the seller's view.

Labels: 037b owns `badge_rules.*` in `web/messages/he.json` and `en.json` and the email catalogues. 037c owns the fact labels and fact-group names the web shows, in `web/messages/ui/*.json`, including a Use group for `use`. This narrows 037b SF-2's last sentence to the names listing-service renders itself.

Coverage source ids, also used in `coverage.missing[]`: Seller `vehicle_licence`, `claims_report`, `mileage`, `service_records`; Car `registry`, `claims_report`, `service_records` (045 CV-1: the inspection is never a coverage source). Nudges stay document types.

Rule labels: `badge_rules.<rule_id>` is one leaf per rule with the placeholders `from` and `to`. The reason sentence names the `gaps` stretches itself (045 GP-1), and the web owns the wording for a reason with no period, under `badges.empty_period` in the ui catalogues.

Rules (037b):

- `car.inspection_mismatch` is removed. It could not be reached: a chassis mismatch makes the document `other_car` (SR-2) and an odometer that does not fit is `car.mileage_rollback`.
- RU-2 is narrowed. An inspection older than 90 days or from an unlisted station contributes none of its findings. Its dated, verified odometer is still a fact: it joins the mileage timeline and counts as mileage evidence.
- The Seller badge's mileage item needs the registry reading, a dated verified document reading that fits the timeline, or a verified odometer photo (ADR 008, over 022 MU-2). The C-8 mileage label is unchanged.
- "Seller yellow, Car grey" for a listing with no document facts is the typical outcome, not a rule. The migration applies the common rules: a short window can be green, and a registry finding takes precedence.

- Listing cards after the migration: the startup step writes one existing `badges.reevaluate` event; its handler evaluates each live listing again and stores its card. No new route or event.
- `car.body_repair` needs a verified visit date. A visit with a verified date and no verified kind counts as a service visit for `seller.no_service_records` and coverage; it is not `routine` and not a body repair.

### Details fixed on 9 Dec, after reading more real documents

Three more sets of real papers were read (two comprehensive policy schedules, an ownership-change confirmation, a tracking-company protection certificate, a roadside-service receipt, an anti-theft referral form).

- **`other` may carry fields.** This replaces the last sentence of the paragraph on `document_type` above. A document that fits no named type is `other` and yields every catalogue fact it carries: a protection certificate gives `equipment.N`, an ownership-change confirmation gives `plate`, `vin`, `colour`, `year`. `other` with empty `fields` is only the document with no catalogue fact at all.
- **`vehicle_licence` is only the licence itself** (רישיון רכב). An ownership-change confirmation, a policy or any other paper that prints the plate and chassis number is never typed `vehicle_licence`, and the transfer date on an ownership-change confirmation is not `ownership_date`: the seller's ownership start comes from the registry and the licence only.
- **A PDF may have up to 20 pages** (was 10; 037b SR-3, D-1, 037c TB-12). Both comprehensive schedules have 11.
- **Reordered text layers** (037a VA-2). In a Hebrew PDF the text layer can store a run of Latin letters and digits in a different order from the page: a chassis number with its halves swapped, "Q-3" stored as "-3Q". A quote made only of Latin letters, digits and punctuation that fails the word-for-word check is `verified` when the same characters, ignoring whitespace and punctuation, are found on its page as one run in the stored order or as two adjacent runs in swapped order. Hebrew quotes keep the word-for-word check. The half-of-quotes test in RD-3 counts quotes after this rule.
- **A claims table inside a policy schedule** is read as `claims_period` with the basis the page states. "As declared by the insured" is `declaration`; a table that mixes the insured's statement with certificates and does not mark a row as the insurer's own record is `not_verified`. Neither counts as coverage (037b CV), so the Har HaBituach report stays the counting evidence.
- **A partial chassis number of nine digits** (printed on some schedules) is `vin_ending` and must survive the scrub: SC-1 removes an ID number only where it is not the value of a `vin` or `vin_ending` field.

## 4. Migration, with no manual step

After the deploy that carries this spec:

1. every page-derived document chunk is gone (037a);
2. every document fact and every stored badge is gone, and each document of a `live` listing is queued for one re-read by the existing recheck path of 027 (037b);
3. every `live` and `closed` listing is evaluated once and has two badges (037b). A listing with no document facts is Seller yellow, Car grey.

Until a document has been read again it contributes no fact and no chunk. On 9 Dec 2026 the deployed system holds one read document, so the re-read is one model call.

## 5. Out of scope

Google sign-in and Gmail import (next spec). Showing garage costs with the seller's consent. Damage photos as evidence. The demo walk-through. Changing the worker's flow, the check attempts or the recheck route.
