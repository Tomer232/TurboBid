# Spec 022: a mileage nobody verified is marked down, not blocked

## 1. Goal

Spec 019 refused to publish a never-tested car until a document gave an odometer reading. Tomer hit that wall with his own car on 7 Dec 2026 and ruled it out: TurboBid never stops a seller from listing. A claim with nothing behind it goes live and costs the seller a badge colour and rank; that is the product. After this spec such a listing goes live with a yellow History badge that says the mileage is the seller's word only, and the seller is told which document lifts it.

Implements `docs/spec.md` section 3 ("Never-tested cars", badge table). Requirements: L-14 (changed by this spec), C-6, C-7, C-8, C-13, C-16, W-3, I-6. Replaces spec 019's ME-1 to ME-5 and ME-10 to ME-12; the rest of 019 stands (the mileage nudge ME-6, the photo mismatch rule MM-1 to MM-6, the worker's handling of a block ME-8).

```mermaid
flowchart TD
    SUB[submit] --> EV[evaluate]
    EV --> LIC{licence contradicts<br/>the registry?}
    LIC -->|yes| CF[check_failed: licence_mismatch<br/>unchanged]
    LIC -->|no| SRC{a mileage reading from the registry<br/>or a verified one from a document?}
    SRC -->|yes| N[History judged as today]
    SRC -->|no| Y[History yellow at best:<br/>history.mileage_unverified<br/>nudge: odometer photo]
    N --> LIVE[live]
    Y --> LIVE
```

One PR, `feat/022-unverified-mileage`: listing-service, the badge catalogue, the worker's tests and the web wording. It starts after 021b and 021c are merged, because it touches the same service and the same sell pages.

## 2. Requirement change

- **L-14 (new text)** For a car whose mileage the registry does not hold (G-7), the create form says so and recommends an odometer photo. The listing goes live without one; its History badge is then yellow at best, with the reason that the mileage is the seller's word only (spec 022).

C-6 is unchanged and is the reason the colour is yellow: missing evidence is never red.

## 3. Functional requirements

**listing-service**

- **MU-1** Evaluate no longer blocks on mileage. The `mileage_evidence_missing` block and its check are removed; the only block left is `licence_mismatch`. The code stays a valid value in the contract and the catalogues, because stored status events and one existing listing carry it.
- **MU-2** New rule `history.mileage_unverified`, badge History, colour yellow. It fires when the listing has no mileage reading from the registry and no verified `odometer` fact from any of its documents. An `unverified` reading, an `unreadable` document and an `other_car` document do not count, as in 019. Params: the seller's typed mileage.
- **MU-3** It covers every car without a registry reading: never-tested cars, and cars with no registry mileage row at all (first registered before 2017, personal imports). 019's ME-5 exclusion is dropped: a typed number with no source is the same claim on any car.
- **MU-4** While it fires, `history.clean` and `history.nothing_to_judge` do not: History is yellow at best. Red rules still win, and the reason is then not stored, as for every yellow reason under a red badge (006a section B).
- **MU-5** The nudge for this reason is `odometer_photo`. With a photo the rule stops firing, `mileage_label` is `seller_reported` and 019's `mileage_nudges` (garage invoice, inspection report) take over. `mileage_label` rules are unchanged.
- **MU-6** It applies in every status evaluate runs in. A `live` listing whose only odometer document is removed gets the reason at its next evaluation and stays live.
- **MU-7** The reason has its sentence in the badge catalogue in Hebrew and English, with the typed mileage (I-6).
- **MU-8** Trust rank is not changed by this spec: the yellow badge lowers the rank through C-16 as any yellow does.

**worker**

- **MU-9** No code change. ME-8 stays, so a block with any code still ends in `check_failed`. The test that expected `mileage_evidence_missing` from a never-tested listing is replaced by MU's outcome (AC-10).

**web**

- **MU-10** The warning at the plate step and on the draft's page (019 ME-10, ME-11) is reworded: the registry holds no mileage for this car; the listing can go live without proof; without a dashboard photo the History badge is yellow at best; a garage invoice or an inspection report confirms the mileage. It is shown whenever the lookup has no `last_test_km`, not only for `needs_odometer_photo`. It never stops the form.
  Withdrawn (Tomer, 16 Dec 2026): the warning was removed from the plate step, the sell chat, the seller intake and the draft's page.
- **MU-11** The `check_failed` sentence for `mileage_evidence_missing` (019 ME-12) stays, for listings that failed before this spec. Submitting such a listing again follows the new rule.
- **MU-12** Spec 021's draft checklist already lists the odometer photo as recommended; its wording matches MU-10.

## 4. Non-functional requirements

| | |
|---|---|
| Model calls | None added. The rule is plain code |
| Performance | Evaluate stays under 200 ms for one listing (006a) |
| Repeatable | The same facts give the same badge (NF-6) |
| Compatibility | Listing-service and the worker deploy together; neither order of restart can leave a message retrying, because a listing-service that no longer blocks sends the worker nothing new |

## 5. Interfaces

- `POST /internal/v1/listings/{id}/evaluate`: never returns `blocked` with `mileage_evidence_missing`. The schema keeps the value.
- Badge reasons: new rule id `history.mileage_unverified` with param `mileage`.
- No route, table, event or setting is added. `contracts/openapi/listing.json` is regenerated only if a description changes.

## 6. Acceptance criteria

1. **AC-1** A `checking` never-tested listing with no documents: evaluate is not blocked; History is yellow with `history.mileage_unverified` carrying the typed mileage; the nudges include `odometer_photo`; `mileage_label` is `seller_reported`.
2. **AC-2** The same listing with an odometer photo read and verified: the rule does not fire.
3. **AC-3** Table test, the rule fires in each: the only odometer document is `unreadable`; its reading is `unverified`; it is `other_car`.
4. **AC-4** A car with a registry reading and no documents: the rule does not fire.
5. **AC-5** A car with no registry mileage row and `never_tested` false, no documents: the rule fires.
6. **AC-6** The rule together with a clean, valid, original claims report: History is yellow, not green.
7. **AC-7** A listing that would have been grey (`history.nothing_to_judge`) and has no mileage source: History is yellow with the new reason.
8. **AC-8** A red History reason and the new rule together: History is red and stores the red reason only.
9. **AC-9** A never-tested listing with no odometer reading and a licence whose VIN differs: blocked with `licence_mismatch` and its fields.
10. **AC-10** Worker, end to end with the services mocked: a never-tested listing with one photo and no documents ends `live`, with a card stored, and no transition to `check_failed`.
11. **AC-11** A `live` never-tested listing whose odometer photo is removed: after evaluate it is still `live` and History carries the new reason.
12. **AC-12** The catalogue has the reason's sentence in both languages (the catalogue completeness test covers the new rule id), and the listing card renders it with the mileage.
13. **AC-13** Web: a car card without `last_test_km` shows the reworded warning in both locales, with no sentence saying a photo is needed to publish, and the form continues. A card with `last_test_km` shows no warning.
14. **AC-14** Web: a listing stored as `check_failed` with `mileage_evidence_missing` still shows its sentence and "submit again".

**Real run, by the Architect after the merge**

15. **AC-15** Tomer's own listing, failed on 7 Dec with `mileage_evidence_missing`, is submitted again on the deployed site and goes live with a yellow History badge and the new reason in both languages.

## 7. Out of scope

- Any change to red rules, to the licence block or to trust rank weights.
- The photo mismatch rule (019 MM): unchanged.
- Removing the `mileage_evidence_missing` value or its sentences.
- The check-failed email sentence for that code: it stays and is no longer sent.

## 8. Left to the Builder

Where the rule sits among the History rules; the wording of the Hebrew and English sentences (Tomer reviews the Hebrew); whether 019's warning component is reused.
