# Spec 003: documents and the outbox relay

## 1. Goal

Let a seller attach service-record files to a listing, stored privately in S3, and make listing-service's events actually leave the building: a relay process that sends `outbox` rows to SQS. Listing-service only. Runs after 002.

Implements `docs/spec.md` section 3 step 1, section 6 (`documents`) and ADR 001.

```mermaid
flowchart LR
    S([Seller]) -->|multipart file| API[listing-service API]
    API -->|1. sniff type, size, pages| API
    API -->|2. put object| S3[(S3, private)]
    API -->|3. row + outbox row,<br/>one transaction| DB[(Postgres)]
    R[relay process<br/>same codebase] -->|read unsent| DB
    R -->|send| Q[[SQS events queue]]
    R -->|mark sent| DB
```

## 2. Functional requirements

**Documents**

- **D-1.a** Up to 10 files per listing; PDF, JPG or PNG; at most 10 MB each; a PDF has at most 5 pages.
- **D-2.a** The type is decided from the file's first bytes, not its name or the declared content type. A PDF that cannot be opened to count its pages is rejected as unsupported.
- **D-3.a** Objects go to a private bucket under `listings/{listing_id}/documents/{document_id}.{ext}`. No response ever contains a URL to the object.
- **D-up** Upload is allowed to the seller only, while the listing is `draft`, `check_failed` or `live`. In `checking` it returns `409 listing_busy`; in `closed`, `409 listing_not_editable`.
- **D-dup** The same file (same SHA-256) twice on one listing returns `409 duplicate_document`.
- **D-8.a** Uploading to a `live` listing inserts a `document.added` outbox row in the same transaction as the document row. Uploading to a `draft` or `check_failed` listing emits nothing; those files are picked up at submit.
- **D-9.a** (should) The seller can delete a document in the same statuses as upload. The row and the S3 object are removed; on a `live` listing a `document.removed` outbox row is inserted.
- **D-list** The seller can list a listing's documents: id, original file name, type, size, pages, status. Nobody else can. Status is `uploaded` here; spec 006 moves it to `extracted` or `unreadable`.
- **D-orphan** If the S3 write succeeds and the database write fails, the object is deleted before the error is returned. If that delete also fails, it is logged with the key.

**Photos (should, L-11)**

- **PH-1** The seller can add up to 8 photos to a listing in `draft`, `check_failed` or `live`: JPG or PNG, at most 5 MB each, type decided from the file's first bytes. Stored in the same private bucket under `listings/{listing_id}/photos/`. Photos are never read by any check.
- **PH-2** The listing response gains `photos`: an ordered list of `{id, url}`, where `url` is a listing-service route that streams the image. A photo of a `live` or `closed` listing is public; before that, seller only. The seller can delete a photo.

**Relay**

- **R-1** A second entry point in `services/listing` runs the relay loop: read unsent `outbox` rows oldest first, send each to the events queue, set `sent_at`.
- **R-2** Message format as in `docs/specs/README.md`: body `{event_type, payload}`, `event_type` as a message attribute.
- **R-3** Two relay processes running at once must not both pick the same row in the same pass.
- **R-4** A row is marked sent only after SQS accepted it. If SQS fails, the row stays unsent and is retried with backoff; the loop keeps going with later attempts and does not exit.
- **R-5** A crash between "SQS accepted" and "marked sent" resends that message on restart. That is accepted (at least once).
- **R-6** The relay logs a warning when any unsent row is older than 60 seconds.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-28 | The 10 MB limit is enforced while reading the upload, without loading an oversized body into memory first |
| NF-22 | Bucket name, queue URL and region come from settings. AWS credentials come from the environment or instance role, never from code or the repo. An endpoint override setting exists for local and test use |
| NF-7 | Nothing is dropped: an event is either unsent in the table or accepted by SQS |
| NF-30 | Relay log lines carry the `request_id` stored in the event payload |
| NF-1, NF-24, NF-35 | As in 001 |

## 4. Interfaces

### Public, under `/api/v1`

| Method and path | Auth | Success | Error codes |
|---|---|---|---|
| `POST /listings/{id}/documents` multipart `file` | session, seller | `201` document | `401`, `403 not_owner`, `404 listing_not_found`, `409 listing_busy`, `409 listing_not_editable`, `409 too_many_documents`, `409 duplicate_document`, `413 file_too_large`, `415 unsupported_file_type`, `422 too_many_pages` |
| `GET /listings/{id}/documents` | session, seller | `200` list | `401`, `403 not_owner`, `404 listing_not_found` |
| `POST /listings/{id}/photos` multipart `file` | session, seller | `201` photo | `401`, `403 not_owner`, `404 listing_not_found`, `409 too_many_photos`, `409 listing_not_editable`, `413 file_too_large`, `415 unsupported_file_type` |
| `GET /listings/{id}/photos/{photo_id}` | none, or seller | `200` image bytes | `404 photo_not_found` |
| `DELETE /listings/{id}/photos/{photo_id}` | session, seller | `204` | `401`, `403 not_owner`, `404 photo_not_found` |
| `DELETE /listings/{id}/documents/{document_id}` | session, seller | `204` | `401`, `403 not_owner`, `404 document_not_found`, `409 listing_busy`, `409 listing_not_editable` |

### Internal, under `/internal/v1`

| Method and path | Caller | Success |
|---|---|---|
| `GET /listings/{id}/documents` | worker, agent-service | `200` list including `s3_bucket` and `s3_key` |

### Tables

`photos` (should): `id`, `listing_id`, `s3_key`, `content_type`, `size_bytes`, `position`, `created_at`.

`documents`: `id`, `listing_id`, `s3_key`, `original_filename`, `content_type`, `size_bytes`, `page_count`, `sha256`, `status`, `extracted` (JSON, null), `created_at`. Unique on (`listing_id`, `sha256`).

### Events

| Event | Payload |
|---|---|
| `document.added` | `event_id`, `listing_id`, `document_id`, `request_id`, `occurred_at` |
| `document.removed` | `event_id`, `listing_id`, `document_id`, `request_id`, `occurred_at` |

## 5. Acceptance criteria

S3 and SQS are mocked in all of these.

1. **AC-1** A valid PDF, JPG and PNG each upload with `201`; the object exists under the expected key and the row has the right type, size, page count and hash.
2. **AC-2** A text file renamed to `.pdf` with a PDF content type returns `415 unsupported_file_type`. A real PNG named `.pdf` is stored as a PNG.
3. **AC-3** A file over 10 MB returns `413 file_too_large` and nothing is written to S3. A 6-page PDF returns `422 too_many_pages`.
4. **AC-4** The 11th file returns `409 too_many_documents`. The same bytes twice returns `409 duplicate_document`.
5. **AC-5** A non-seller gets `403 not_owner` on upload, list and delete.
6. **AC-6** Upload to a `checking` listing returns `409 listing_busy`; to a `closed` one, `409 listing_not_editable`.
7. **AC-7** Upload to a `live` listing leaves one `document.added` outbox row; upload to a `draft` leaves none.
8. **AC-8** If the database write fails after the S3 write, the object is gone afterwards and the response is a `5xx` problem.
9. **AC-9** No response from any route in this spec contains the bucket name, key or a URL, except the internal list.
10. **AC-10** Delete removes the row and the object; on a `live` listing it leaves one `document.removed` outbox row.
11. **AC-11** Relay: three unsent rows become three SQS messages in creation order, each with the right body and `event_type` attribute, and all three rows get `sent_at`.
12. **AC-12** Relay with SQS failing: rows stay unsent and the loop survives; when SQS recovers the rows are sent.
13. **AC-13** Two relay passes running at the same time over ten rows send ten messages, not twenty.
14. **AC-14** A row whose send succeeded but whose mark-sent failed is sent again on the next pass (this test documents the at-least-once behaviour).
15. **AC-15** The repo documents one command that starts the API and one that starts the relay.
16. **AC-16** (should) A photo uploads with `201`, appears in the listing's `photos`, and its `url` returns the image bytes with the right content type. A 9th photo returns `409 too_many_photos`. The photo of a draft is `404` to anyone but the seller.

## 6. Out of scope

Reading the files and extracting service events (006). Showing photos (010). Creating the bucket, the queue and the dead-letter queue (011). Consuming messages (005). Virus scanning.

## 7. Left to the Builder

How the upload is streamed, the PDF library call, relay batch size and poll interval (start at 10 rows, 1 second), backoff numbers, how the two entry points are packaged.
