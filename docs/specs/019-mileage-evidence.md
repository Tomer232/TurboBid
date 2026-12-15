# Spec 019: mileage evidence for a never-tested car

> **Changed by spec 022 (7 Dec 2026):** the block is gone. ME-1 to ME-5 and ME-10 to ME-12 are replaced; a listing with no mileage source goes live with a yellow History badge. ME-6, ME-8 and MM-1 to MM-6 stand.

## 1. Goal

A car in its first three years has no mileage in the registry: the ministry records a reading only at the annual test. 30% of the registry's mileage rows are in this state. Today such a car can go live with nothing behind its mileage but a typed number, and the seller is never told. After this spec the seller is warned at the plate step, the listing goes live only with an odometer reading from a document, and the seller is told which document confirms it. For every car, a dashboard photo that disagrees with the typed mileage keeps the History badge from green.

Implements `docs/spec.md` section 3 (step 1, step 3, "Never-tested cars"). Requirements: L-14 (changed by this spec), C-7, C-8, C-9, C-13, D-10, W-3, I-6, NF-24. Needs 017 built.

```mermaid
flowchart TD
    P([seller types the plate]) --> NT{never_tested?}
    NT -->|no| NORMAL[normal flow]
    NT -->|yes| WARN[warning on the car card:<br/>registry holds no mileage,<br/>add a dashboard photo]
    WARN --> SUB[submit]
    SUB --> EV{a verified odometer reading<br/>from any document?}
    EV -->|no| CF[check_failed:<br/>mileage_evidence_missing<br/>seller uploads and submits again]
    EV -->|yes| LIVE[live]
    LIVE --> LB{mileage_label}
    LB -->|seller_reported| NUDGE[mileage nudge:<br/>garage invoice or inspection report]
    LB -->|confirmed_by_document| DONE[no nudge]
```

Two parts, one PR each. **019a** listing-service and worker (they deploy together). **019b** web, after 019a.

## 2. Why these sources

Every open source was queried on 6 Dec 2026 for a real never-tested 2024 car: all 17 data.gov.il resources that carry a plate column, and the model-level ones. None holds a mileage reading before the first test. The commercial history reports add readings only from past sale adverts. So for these cars a reading can come only from the seller's documents, and the three document types we already read are the complete list:

| Document | Who wrote the number | Result |
|---|---|---|
| Odometer photo | the seller | `seller_reported` |
| Garage invoice, dated | a garage | `confirmed_by_document` |
| Inspection report, dated | a licensed station | `confirmed_by_document` |

No new document type is added.

## 3. Functional requirements

**Requirement change**

- **L-14 (new text)** For a never-tested car (G-7) the create form warns the seller that the registry holds no mileage and asks for an odometer photo. The listing can be submitted without one, but it goes live only when at least one document gives a verified odometer reading; otherwise the check fails with `mileage_evidence_missing`.

Submit cannot enforce this itself: the seller does not pick document types (D-4), so the service learns what a file is only when the check reads it.

**019a: listing-service**

- **ME-1** In "evaluate" (006a E-1), while the listing is `checking`: if the registry fact `never_tested` is true and no document of this listing has a verified `odometer` fact, evaluate writes nothing and returns `blocked` with code `mileage_evidence_missing` and an empty `fields` list. Any document type counts: odometer photo, garage invoice, inspection report. An `unverified` reading, an `unreadable` document and an `other_car` document do not count.
- **ME-2** The licence block (006a E-2) is checked first. When both apply, the licence block is returned.
- **ME-3** A `live` listing is never blocked by ME-1. If its only odometer document is removed, it stays live and its `mileage_label` is `seller_reported`.
- **ME-4** The rule reads the `never_tested` fact stored at submit, not the registry at evaluate time. A car whose first test lands between submit and evaluate is judged as submitted.
- **ME-5** `ok_personal_import` listings and cars with no registry mileage row at all (first registered before 2017) are not covered: `never_tested` is not true for them.
- **ME-6** The seller's listing (`SellerListingDetailOut`) gains `mileage_nudges`: `["garage_invoice", "inspection_report"]` when `mileage_label` is `seller_reported`, otherwise an empty list. Computed on read from `mileage_label`, not stored. Seller only (NF-24): the public listing does not carry the field.
- **ME-7** `mileage_label` rules (006a B-4) are unchanged.

**019a: typed mileage against the dashboard photo (decided by Tomer, 6 Dec)**

A seller can type one number and photograph another. That does not fail the check; it keeps History from green.

- **MM-1** New rule `history.mileage_photo_mismatch`, badge History, colour yellow: a verified `odometer` fact from an `odometer_photo` differs from the seller's typed mileage by more than 1,000 km, in either direction. Params: the typed mileage and the photo's reading. With several photos, the newest uploaded one that has a verified reading is compared.
- **MM-2** While it fires, `history.clean` does not: History is yellow at best. Red rules still win, as for every yellow rule.
- **MM-3** It applies to every car with an odometer photo, tested or not, in every status evaluate runs in. It never blocks and never changes the listing's status or its displayed mileage.
- **MM-4** The History nudge for this reason is `odometer_photo`: a new photo that agrees clears it. The seller of a draft or a `check_failed` listing can also correct the typed mileage (001 L-8.a).
- **MM-5** The reason has its sentence in the badge catalogue in Hebrew and English, with both numbers (I-6). The web app needs no other change for it: reasons and nudges already render from the catalogue.
- **MM-6** Only the photo is compared. An invoice or inspection reading is older than the listing and is expected to be lower; the timeline rule (C-7) already covers it.

**019a: worker**

- **ME-8** When evaluate returns `blocked`, the worker transitions to `check_failed` with the block's `code` as the reason code and the block's remaining content as `details` (006c O-5, generalised). A `blocked` answer without a `code` is treated as `licence_mismatch`, so the new worker works with a listing-service one release older.
- **ME-8.a** The other order, today's worker with the new listing-service: today's worker accepts a `blocked` object only when it has a `fields` list (`ListingClient.evaluate`) and raises on anything else, which would leave the message to retry into the dead-letter queue. So every `blocked` object carries `fields`, empty for the mileage block. Today's worker then fails the listing with `licence_mismatch` and no fields: the wrong sentence, but a `check_failed` the seller can submit again from. Both run on one instance and restart in the same deploy, so this lasts for the seconds between the two restarts.
- **ME-9** Nothing else in the flow changes: documents are read and stored before evaluate, so a seller who uploads a dashboard photo and submits again passes.

**019b: web**

- **ME-10** `/[locale]/sell`, plate step: when the car card has `needs_odometer_photo`, a warning under the card says the registry has no mileage for this car because it has not had its first annual test, that a photo of the dashboard showing the odometer is needed to publish, and that a garage invoice or an inspection report confirms the mileage. It does not stop the form.
  Withdrawn (Tomer, 16 Dec 2026): the warning is not shown anywhere. The draft checklist's odometer item and the `history.mileage_unverified` badge reason remain.
- **ME-11** `/[locale]/sell/[id]`, before submit: the same warning stays above the documents area for a listing with `needs_odometer_photo`.
  Withdrawn (Tomer, 16 Dec 2026): the warning is not shown anywhere. The draft checklist's odometer item and the `history.mileage_unverified` badge reason remain.
- **ME-12** `check_failed` with `mileage_evidence_missing`: its own sentence, the upload area open, and "submit again" (as 010b does for the other codes). If a document of the listing is `unreadable`, its row already shows why (006a V-2); the sentence does not repeat it.
- **ME-13** Seller view of a `live` listing: each entry of `mileage_nudges` is shown with the other nudges, under a "Mileage" heading, naming the document type with an upload action (as AC-24 of spec 010).
- **ME-14** Every new sentence exists in `web/messages/ui/he.json` and `en.json` (I-6). Mileage figures are wrapped left to right (I-4.a).

## 4. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-17 | No model call is added. ME-1 and ME-6 are plain code |
| NF-24 | `mileage_nudges` is never in a public response |
| NF-6 | Evaluate stays safe to repeat: the same facts give the same block |
| Performance | Evaluate stays under 200 ms for one listing (006a) |
| Failure | `mileage_evidence_missing` is a seller-fixable failure: no retry by the worker, no dead-letter message, no error log |
| Compatibility | New worker with the previous listing-service (ME-8), and the previous worker with the new listing-service (ME-8.a), both end in a `check_failed` the seller can act on; neither leaves a message retrying |

## 5. Interfaces

**`POST /internal/v1/listings/{id}/evaluate`** (006a). The `blocked` object gains `code`:

```
200 {blocked: {code: "licence_mismatch", fields: [{name, registry, licence}]}}
200 {blocked: {code: "mileage_evidence_missing", fields: []}}
```

**`POST /internal/v1/listings/{id}/transitions`** (001): `reason.code` gains the value `mileage_evidence_missing`.

**`GET /api/v1/listings/{id}`** as the seller: `mileage_nudges: list[DocumentType]`.

`contracts/openapi/listing.json` is regenerated in 019a. No table change, no new event, no new setting.

## 6. Acceptance criteria

019a, listing-service:

1. **AC-1** A `checking` listing with `never_tested` true and no documents: evaluate returns `blocked` with `mileage_evidence_missing` and `fields` as an empty list, and writes no badge.
2. **AC-2** The same listing with an odometer photo read as 31,200: evaluate is not blocked and `mileage_label` is `seller_reported`.
3. **AC-3** The same listing with no photo but a dated garage invoice carrying a verified odometer: not blocked, `mileage_label` is `confirmed_by_document`.
4. **AC-4** Table test, each one blocked: the only odometer document is `unreadable`; its reading is `unverified`; it is `other_car`.
5. **AC-5** A listing whose car has a registry reading and no documents is not blocked (the rule does not touch tested cars).
6. **AC-6** A never-tested listing with no odometer reading and a licence whose VIN differs: the block is `licence_mismatch` with its fields.
7. **AC-7** A `live` never-tested listing whose odometer photo is removed: evaluate is not blocked, the listing stays `live`, `mileage_label` is `seller_reported`.
8. **AC-8** Seller view: `mileage_nudges` is `["garage_invoice", "inspection_report"]` for `seller_reported` and `[]` for `registry` and `confirmed_by_document`. The public view of the same listing has no `mileage_nudges` key.
9. **AC-9** The contract test passes against the regenerated `contracts/openapi/listing.json`.
17. **AC-17** Typed 20,000 and a photo read as 80,000: evaluate is not blocked, History is yellow with `history.mileage_photo_mismatch` carrying both numbers, and the nudges include `odometer_photo`. With a clean, valid claims report on the same listing History is still yellow.
18. **AC-18** Typed 31,000 and a photo read as 31,900: the rule does not fire. Typed 31,000 and 32,001: it fires. Typed 31,000 and 29,999: it fires.
19. **AC-19** Two photos, the older reading 80,000 and the newer 31,200, typed 31,000: the rule does not fire.
20. **AC-20** A red History reason and the mismatch together: History is red and stores the red reason. The mismatch fires but is not stored, as for every yellow reason under a red badge (006a section B: a badge stores the reasons of its own colour and the informational ones).
21. **AC-21** The catalogue has the reason's sentence in both languages (the existing catalogue completeness test covers the new rule id).

019a, worker:

10. **AC-10** Evaluate returning `blocked` with `mileage_evidence_missing`: one transition to `check_failed` with that code, no card stored, no `live`, the message acked.
11. **AC-11** Evaluate returning `blocked` with `fields` and no `code`: one transition to `check_failed` with `licence_mismatch` and the fields in `details`.
22. **AC-22 (ME-8.a)** The worker's evaluate parser as it is on `main` before this spec, given the new mileage block, returns a blocked evaluation with no fields and does not raise. Kept as a test of the response shape, so a later change cannot drop `fields`.
12. **AC-12** After AC-10, a new submission whose documents include a readable odometer photo ends `live`.

019b, web:

13. **AC-13** A car card with `needs_odometer_photo` shows the warning in both locales and the form continues; a card without it shows no warning.
    Withdrawn (Tomer, 16 Dec 2026): the warning is not shown anywhere. The draft checklist's odometer item and the `history.mileage_unverified` badge reason remain.
14. **AC-14** `/sell/[id]` of such a draft shows the warning above the documents area.
15. **AC-15** `check_failed` with `mileage_evidence_missing` shows its sentence, the upload area and "submit again".
16. **AC-16** A live seller view with `mileage_nudges` shows both document types under "Mileage" with an upload action; the public page of the same listing shows none.

## 7. Out of scope

- Cars first registered before 2017 and personal imports, which also have no registry reading (ME-5).
- A manufacturer-app screenshot as a document type: no stronger than the dashboard photo.
- Any change to how the odometer photo is read (006b EX-4).

## 8. Left to the Builder

How evaluate finds the verified `odometer` facts, where the block check sits beside E-2, the wording of the Hebrew and English sentences (Tomer reviews the Hebrew), the component used for the warning.

## 9. Decided in the 019a review (7 Dec 2026)

- **AC-20** contradicted MM-2 and 006a: it asked for the yellow mismatch to be stored under a red History. 006a's rule stands; AC-20 is reworded above. No special case for this rule.
- **MM-1, "newest photo":** the newest uploaded photo among those with a verified reading. A newer photo that could not be read does not hide an older one that was.
- **The check-failed email** has its sentence for `mileage_evidence_missing` in `web/messages/email/{he,en}.json` (built in 019a, since listing-service renders the email). The page's sentence is 019b's (ME-12).
- **Reason sentences with numbers:** the listing card fills a sentence's `{name}` placeholders from the reason's params. A catalogue sentence may only name params its rule sets, in plain `{name}` form, because the same sentence is read by the web app and by listing-service.

