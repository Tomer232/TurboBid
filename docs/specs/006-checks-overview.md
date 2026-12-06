# Spec 006: reading documents, facts and the three badges (overview)

> **Superseded in part (6 Dec 2026):** liens are no longer checked (ADR 004, spec 018). Every mention of `lien_report`, `lien_remark`, `active_pledges`, `history.active_pledge` or `history.no_pledge` below is void.

This is the core of the product: the model reads the seller's documents into facts, and code turns facts into three badges. It is built as three specs, one per service, that share the flow and the shapes defined here. Read this file first, then your part.

| Part | Service | File | Can start |
|---|---|---|---|
| 006a | listing-service: facts, badge rules, trust rank, listing card text | `006a-facts-and-badges.md` | now (003 is merged) |
| 006b | agent-service: classify and extract a document, validate, store its chunks | `006b-document-reading.md` | after 004 is merged |
| 006c | worker: runs the flow, handles failure and re-runs | `006c-check-orchestration.md` | now (005 is merged) |

Each part mocks the other two using the shapes below. Matches `docs/requirements.md` version 3, sections 5 and 6. Implements `docs/spec.md` sections 3, 4 and 8.

**Scope (Tomer, 3 Dec 2026): every must, no should.** Left for one follow-up spec after the web UI: live check progress (C-15), the scan-against-original rule (C-18), model statistics beside the badges (C-19), removing personal details from chunk text (D-13), the stuck-listing sweeper (NF-8). Document removal (D-15) is the one should item built here, because spec 003 already deletes the file and the badges must not keep reasons from a document that is gone.

## 1. The flow

```mermaid
sequenceDiagram
    participant S as seller
    participant L as listing-service (006a)
    participant W as worker (006c)
    participant A as agent-service (006b)
    participant B as Bedrock
    S->>L: submit
    Note over L: copies registry and seller facts,<br/>status checking, emits listing.created
    W->>L: get listing + documents
    par one per document still "uploaded"
        W->>A: read document (S3 location, listing plate)
        A->>B: 1. classify
        A->>B: 2. extract fields (odometer photo: read twice)
        Note over A: validates fields in code,<br/>stores the document's chunks
        A-->>W: reading
        W->>L: store reading (facts)
    end
    W->>L: evaluate
    Note over L: badge rules, coverage, nudges,<br/>trust rank. No model call
    alt licence contradicts the registry (C-2)
        L-->>W: blocked + both values
        W->>L: transition check_failed
    else
        L-->>W: badges stored + listing card text
        W->>A: store listing card
        W->>L: transition live
    end
```

A document added to or removed from a **live** listing (`document.added`, `document.removed`) runs only: read that document (or drop its chunks), store, evaluate, store the card. The listing stays `live` throughout.

A nightly `badges.reevaluate` message re-runs "evaluate" for every live listing, so documents that have passed their expiry (C-17) lose their green.

## 2. Where each guarantee lives

| Guarantee | Enforced by | Part |
|---|---|---|
| The model cannot set or change a badge (C-10) | The badge module takes facts in and gives colours and reasons out. It imports no Bedrock client and no HTTP client; a test checks its imports | 006a |
| A badge without a reason cannot be stored (C-9) | Rejected in code on write, and by a database constraint | 006a |
| Red needs a fact (C-6) | Table-driven tests: no rule gives red when its inputs are missing (NF-40) | 006a |
| Validation is code, not prompt (D-7) | A pure validation function in agent-service; a failing field is kept as `unverified`, never corrected | 006b |
| A field the document does not contain is not invented (D-6) | A field whose quote is not found word for word in the page text is stored `unverified` | 006b |
| Text inside a document is data (NF-25) | The model's only output is the typed extraction; nothing in it reaches a badge except through the rules | 006a, 006b |
| No listing goes live unchecked | The worker transitions to `live` only after "evaluate" succeeded and was not blocked | 006c |
| One listing's documents never reach another (Q-7) | Chunks are stored with the listing id through spec 004's store | 006b |

## 3. Shared shapes

### Document reading (006b returns it, 006c carries it, 006a stores it)

```
document_id
outcome          "read" | "unreadable" | "other_car"
document_type    vehicle_licence | claims_report | lien_report | inspection_report |
                 garage_invoice | odometer_photo | other          (null when unreadable)
read_method      "text" (PDF text layer) | "image" (scan or photo)
issue_date       YYYY-MM-DD or null
issuer           string or null
summary          one paragraph, only for "other"
unreadable_reason  "illegible" | "empty" | "extraction_invalid"   (only when unreadable)
fields[]         name, value, quote, page, status ("verified" | "unverified")
```

`other_car` means the document's plate is present, valid and differs from the listing's plate (D-11): `fields` is empty and no chunks were stored. `fields` is also empty for `unreadable` and for `other`.

Field names per type (D-5). A repeated item carries an index:

| Type | Field names |
|---|---|
| `vehicle_licence` | `plate`, `vin`, `make`, `model`, `year`, `colour`, `ownership_date`, `validity_date`, `tyre_front`, `tyre_rear`, `lien_remark` (bool) |
| `claims_report` | `plate`, `issue_date`, `period_from`, `period_to`, `claims_count`, and per claim `claim.N.date`, `claim.N.damage_type` (`partial`, `theft`, `total_loss`), `claim.N.status` |
| `lien_report` | `plate`, `issue_date`, `active_pledges` (int) |
| `inspection_report` | `plate`, `vin`, `date`, `station_name`, `station_licence_number`, `odometer`, and `finding.engine`, `finding.gearbox`, `finding.brakes`, `finding.suspension`, `finding.chassis_body`, `finding.airbags`, each `ok`, `minor` or `fault` |
| `garage_invoice` | `plate`, `date`, `garage_name`, `odometer`, `work_summary` |
| `odometer_photo` | `odometer` |

A field the document does not carry is absent from `fields`; it is never sent with a null or a guess.

### Fact (006a stores it; the listing shows it)

```
source      "registry" | "document" | "seller"
document_id only for source "document"
name        as above for documents; registry and seller names are listed in 006a
value       string, integer, boolean or date, as JSON
quote, page only for source "document"
status      "verified" | "unverified"
as_of       registry data date | document issue date (upload date when not found) | submission time
```

### Badge (006a)

```
badge      "identity" | "history" | "condition"
colour     "green" | "yellow" | "red" | "grey"
reasons[]  rule_id, params, fact_ids[]            never empty
coverage   present, possible, missing[]           (C-12)
nudges[]   document types that would improve it   (C-13, seller only)
```

Services return codes, not sentences (I-6): a reason is a `rule_id` with `params`, and the web app's catalogue turns it into Hebrew or English. The rule ids are listed in 006a and are part of the contract.

### Why a check failed

The transition to `check_failed` carries the existing `{code, message, details}` reason (spec 001):

| `code` | Meaning | Seller can |
|---|---|---|
| `licence_mismatch` | The uploaded licence's VIN or plate differs from the registry (C-2). `details` holds both values of each differing field | remove the wrong file or fix the plate, then retry |
| `ai_unavailable` | Bedrock kept failing or throttling (NF-2) | retry later |
| `internal_error` | A step was rejected by our own service: a bug, logged with the listing id | retry |

## 4. Decisions made here

- **Model:** Claude Sonnet 5.5 on Bedrock reads documents (Tomer, 3 Dec). The model id is a setting; spec 013 measures field accuracy on real documents and may change it.
- **No real documents yet.** Prompts and schemas are written from the field table above. Tests mock Bedrock. A hand-run script in 006b reads a folder of real files on real Bedrock once Tomer has them; until then extraction quality on real documents is unverified.
- **Model calls (NF-17):** two per document, classify then extract; an odometer photo is classified once and read twice. Evaluation, the trust rank, the nudges and the listing card use none.
- **agent-service reads the file straight from S3**, read-only, with the bucket and key listing-service hands out on its internal route. Files are not copied through listing-service.
- **Chunks are stored by the reader.** agent-service stores a read document's chunks itself through spec 004's store, in the same call. A `vehicle_licence`, an `odometer_photo`, an `unreadable` file and an `other_car` file get no chunks.
- **A licence that contradicts the registry on a live listing does not un-publish it.** The status machine has no way back from `live` (L-5) and bids may exist. On a live listing such a licence is stored as `other_car`: it contributes no facts and the seller sees "this document is for another car". The block (C-2) applies only while the listing is `checking`.
- **Facts die with their document.** Deleting a document removes its facts in the database; the worker then drops its chunks and re-evaluates (D-15).
- **Spec 003 amendment:** `documents.status` gains `read`, `unreadable` and `other_car`, and the row gains the reading's columns (006a).
