# Spec 006a: brief storage (listing-service)

## 1. Goal

listing-service stores the brief and its claims, serves them to buyers, and is the last line of defence for the product's main promise: it refuses to store a claim that has no source. It also stores what was extracted from each document.

Shapes and flow: `006-checks-overview.md`. Requirements: C-8, C-9, C-11, C-12, C-14, C-15, D-4, D-6, L-7.

## 2. Functional requirements

- **BS-1** One brief per listing. Storing a brief replaces the previous one in a single transaction and increases its `version` by one. `generated_at` is set by the service.
- **C-9.a** The write is rejected as a whole with `422 claim_without_source`, naming the offending claim keys, when any claim: has no sources; has a source whose `type` needs a `url` and has none or a non-http(s) one; or has a `document` source whose `ref` is not a document of this listing.
- **C-9.b** The write is rejected with `422 summary_without_claim` when a summary sentence has no claim keys or names a key that is not among the claims.
- **C-9.c** Claim keys are unique in a brief; `level`, `kind` and `severity` must be values from the overview. Otherwise `422 validation_error`.
- **BS-2** Optimistic concurrency: the write carries `expected_version` (0 for the first brief). A mismatch returns `409 version_conflict` with the current version, and stores nothing.
- **BS-3** The public brief is readable by anyone once the listing is `live` or `closed`; before that, by the seller only. It contains: claims in stored order, summary, missing, price, `nhtsa_data_date`, `generated_at`, `version`, and a fixed `not_checked` list (accident history, ownership history, document authenticity) that the service adds (C-14).
- **BS-4** `nudges` are returned to the seller only.
- **D-6.a** A `document` source in the public brief exposes the document id and page, never a file name, key or URL.
- **D-4.a** Storing an extraction sets the document's `status` to `extracted` or `unreadable` and saves the events. Storing it twice with the same content changes nothing.
- **C-15.a** (should) Per-check progress on a listing in `checking`: `identity`, `model`, `documents`, `brief`, each `pending`, `running`, `done` or `failed`. The worker reports it; the seller reads it on the listing. Progress resets on each submit.
- **L-7.a** Per the overview: `reason` on the transition route and `status_reason` on the listing are objects `{code, message, details}`.
- **NF-8.a** (should) A route lists listings that have been in `checking` longer than a given number of seconds.

## 3. Non-functional requirements

NF-1, NF-24, NF-35 as in 001. The brief read is one query path with no call to another service.

## 4. Interfaces

### Public, under `/api/v1`

| Method and path | Auth | Success | Error codes |
|---|---|---|---|
| `GET /listings/{id}/brief` | none, or seller | `200` brief | `404 listing_not_found`, `404 brief_not_found` |

### Internal, under `/internal/v1`

| Method and path | Caller | Success | Error codes |
|---|---|---|---|
| `GET /listings/{id}` | worker, agent-service | `200` full listing, including `mileage`, `status`, seller id | `404 listing_not_found` |
| `PUT /listings/{id}/brief` body: brief content + `expected_version` | worker | `200` `{version}` | `404`, `409 version_conflict`, `422 claim_without_source`, `422 summary_without_claim`, `422 validation_error` |
| `GET /listings/{id}/brief` | worker, agent-service | `200` brief including nudges | `404 brief_not_found` |
| `PUT /documents/{document_id}/extraction` | worker | `200` document | `404 document_not_found`, `422 validation_error` |
| `PUT /listings/{id}/checks/{check}` body `{status, detail}` | worker | `200` | `404`, `422` |
| `GET /listings/stuck?older_than_seconds=` | worker | `200` ids | |

### Tables

- `briefs`: `id`, `listing_id` (unique), `version`, `generated_at`, `nhtsa_data_date`, `summary` (JSON), `missing` (JSON), `nudges` (JSON), `price` (JSON), `identity` (JSON).
- `brief_claims`: `id`, `brief_id`, `position`, `key`, `level`, `kind`, `severity`, `text`, `sources` (JSON).
- `documents` gains `unreadable_reason`; `extracted` holds the events.
- `listings` gains `check_progress` (JSON); `status_reason` becomes JSON.

## 5. Acceptance criteria

1. **AC-1** A valid brief is stored with `version` 1 and read back with claims in the same order.
2. **AC-2** A brief with one claim whose `sources` is empty returns `422 claim_without_source` naming that key, and nothing is stored: the previous brief, if any, is unchanged.
3. **AC-3** A `url` source with a missing or `javascript:` URL is rejected. A `document` source naming another listing's document is rejected.
4. **AC-4** A summary sentence with no claim keys, or with a key not in the claims, returns `422 summary_without_claim`.
5. **AC-5** Duplicate claim keys, or an unknown `level`, `kind` or `severity`, return `422 validation_error`.
6. **AC-6** Writing with a stale `expected_version` returns `409 version_conflict` with the current version. Two simultaneous writes with the same `expected_version`: one `200`, one `409`.
7. **AC-7** The brief of a `checking` listing is `404` to the public and `200` to the seller. Once `live`, it is `200` to everyone.
8. **AC-8** The public brief contains `not_checked` with the three fixed items and no `nudges`. The seller's contains `nudges`.
9. **AC-9** No public brief response contains a file name, bucket, key or object URL.
10. **AC-10** Storing an extraction moves the document to `extracted` or `unreadable`; repeating the same call leaves it unchanged.
11. **AC-11** Transition to `check_failed` with `{code: "vin_mismatch", details: {...}}` is returned to the seller as `status_reason` with the decoded values, and is not visible to other users.
12. **AC-12** Check progress reported by the worker appears on the seller's listing and resets after a new submit.
13. **AC-13** `GET /listings/stuck?older_than_seconds=600` returns a listing in `checking` for 11 minutes and not one for 5.

## 6. Out of scope

Producing claims (006b), running the flow (006c), showing the brief (010), Q&A (008).

## 7. Left to the Builder

Whether claims are rows or part of one JSON document, as long as the contract and the criteria hold; how the fixed `not_checked` text is kept.
