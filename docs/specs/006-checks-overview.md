# Spec 006: the three checks and the brief (overview)

This is the core of the product. It is built as three specs, one per service, that share the flow and the data shapes defined here. Read this file first, then your part:

| Part | Service | File |
|---|---|---|
| 006a | listing-service: stores the brief, rejects unsourced claims | `006a-brief-storage.md` |
| 006b | agent-service: model check, document reading, brief composition | `006b-check-jobs.md` |
| 006c | worker: runs the flow, handles failure | `006c-check-orchestration.md` |

The three parts can be built in parallel. Each one mocks the other two using the shapes below. Needs 003, 004, 005 and 007 merged.

## 1. The flow

```mermaid
sequenceDiagram
    participant W as worker
    participant L as listing-service
    participant V as NHTSA vPIC
    participant A as agent-service
    participant P as pricing-service
    Note over W: listing.created arrives
    W->>L: get listing + documents
    W->>V: decode VIN
    alt VIN does not decode, or decodes to a different car
        W->>L: transition check_failed (vin_mismatch + decoded values)
    else matches
        W->>A: ensure corpus for model year (poll until ready)
        par
            W->>A: model check
        and one call per document
            W->>A: read document
            W->>L: store extraction
            W->>A: index document chunks
        end
        W->>A: compose brief (identity, model claims, extractions)
        A->>P: price range
        A-->>W: brief content
        W->>L: store brief (rejected if any claim lacks a source)
        W->>L: transition live
    end
```

When a document is added to or removed from a **live** listing (`document.added`, `document.removed`), only the document steps and the compose-and-store steps run again. The identity and model claims are reused from the stored brief. The listing stays `live` throughout.

## 2. Where each guarantee lives

| Guarantee | Enforced by | Part |
|---|---|---|
| A claim without a source cannot be stored (C-9) | listing-service rejects the whole brief write | 006a |
| Complaint counts are not written by the LLM (C-4) | counts come from 004's SQL statistics; claim text is built from a template | 006b |
| Model claims are worded about the model, not this car (C-5) | the framing sentence is a code template; the LLM fills only the pattern description | 006b |
| The LLM cannot add a claim (C-10) | the summary's sentences must cite claim keys; a sentence citing none, or a key that does not exist, is dropped by 006b and rejected by 006a | 006b, 006a |
| Mileage timeline is checked in code (D-7) | a pure function over extracted events | 006b |
| No listing goes live unchecked (NF-5) | the worker transitions to `live` only after the brief write succeeds | 006c |

## 3. Shared shapes

### Claim

```
key          stable string, unique in the brief, e.g. "recall:23V123", "complaints:engine", "mileage:rollback:1"
level        "model" | "car_verified" | "seller_documents"
kind         see table
severity     "info" | "flag"
text         the sentence shown to the buyer
sources      one or more Source; never empty
```

| `kind` | `level` | Produced from |
|---|---|---|
| `identity_match` | `car_verified` | VIN decode equals the seller's make, model and year |
| `recall` | `model` | one per NHTSA recall |
| `no_recalls` | `model` | zero recalls for the model year |
| `complaint_total` | `model` | total complaints and filing date range |
| `complaint_pattern` | `model` | one per top component, up to 5: the count, plus a one or two sentence description of what owners reported |
| `model_not_found` | `model` | NHTSA has no data under this model name |
| `service_event` | `seller_documents` | one per extracted service event |
| `service_summary` | `seller_documents` | number of records, date range, last recorded mileage |
| `mileage_flag` | `seller_documents` | a reading lower than an earlier one, or the latest reading above the listing's mileage |

### Source

```
type      "url" | "nhtsa_recall" | "nhtsa_complaint" | "document"
url       required for url, nhtsa_recall, nhtsa_complaint
ref       campaign number, complaint (ODI) number, or document id
excerpt   optional, up to 300 characters of the source text
page      optional, for documents
```

### Document extraction

```
status              "extracted" | "unreadable"
unreadable_reason   when unreadable: "not_a_service_record" | "illegible" | "extraction_invalid"
events[]            date, mileage (may be null), shop_name (may be null), page,
                    work_items[]: description, category
```

`category` is one of: `oil_change`, `brakes`, `tires`, `transmission`, `coolant`, `timing_belt`, `battery`, `other`.

### Brief content

```
claims[]          Claim, already in display order: flags first, then car_verified, seller_documents, model
summary[]         sentences, each: text, claim_keys[] (never empty)   (may be an empty list)
missing[]         buyer-visible gaps, e.g. "No service records uploaded", "2 files could not be read"
nudges[]          seller-only: "No timing-belt record found" ...       (should, C-13)
price             available, low, point, high, coverage, data_period, model_version | available: false, reason
nhtsa_data_date   the corpus fetch date for this model year
identity          decoded make, model, year, and the vPIC URL used
```

### Why a check failed

The transition to `check_failed` carries a structured reason, shown to the seller:

| `code` | Meaning | Seller can |
|---|---|---|
| `vin_not_decodable` | vPIC could not decode the VIN | fix the VIN |
| `vin_mismatch` | Decoded make, model or year differs. `details` holds the decoded values | fix the details |
| `nhtsa_unavailable` | vPIC or the complaints API kept failing | retry later |
| `corpus_failed` | Ingestion of the model year failed or took over 5 minutes | retry later |
| `ai_unavailable` | Bedrock kept failing or throttling | retry later |
| `timeout` | Stuck in `checking` for over 10 minutes | retry |
| `internal_error` | The brief was rejected on write: a bug on our side, logged with the rejected claim keys | retry |

## 4. Decisions made here

- **LLM calls per brief:** one per document, one for the complaint patterns, one for the summary. That is inside NF-17.
- **A failed summary does not fail the listing.** If the summary call fails after its retries, the brief is published with an empty summary; every claim is still there. A failed model check or document read does fail the listing (`ai_unavailable`), because those produce claims. This refines NF-2.
- **agent-service reads uploaded files straight from S3**, read-only, using the bucket and key listing-service hands out on its internal route. Files are not copied through listing-service.
- **Model match rule for the identity check:** make and year must be equal; model is equal if, ignoring case, spaces and punctuation, one name equals the other or starts with it ("Civic Si" matches "Civic").
- **Haiku reads PDFs and photos directly** through Bedrock's Converse API with forced structured output. The Bedrock model id is a setting. A hand-run smoke script (006b) confirms this on real Bedrock before the demo; if it does not work for PDFs or photos, the Builder stops and asks, and the fallback is Textract.
- **Spec 001 amendment:** the internal transition's `reason` and the listing's `status_reason` are objects `{code, message, details}`, not strings.
