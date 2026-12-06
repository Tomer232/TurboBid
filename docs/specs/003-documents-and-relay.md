# Spec 003: photos, documents and the outbox relay

> **Superseded in part (6 Dec 2026):** liens are no longer checked (ADR 004, spec 018). Every mention of `lien_report`, `lien_remark`, `active_pledges`, `history.active_pledge` or `history.no_pledge` below is void.

## 1. Goal

Let a seller add photos and car documents to a listing, stored privately in S3, and make listing-service's events actually leave the building: a relay process that sends `outbox` rows to SQS. Listing-service only.

Builds on 001 and 002. Implements `docs/spec.md` section 3 step 2 (photos required, files in S3), section 6 (`documents`) and ADR 001. Matches `docs/requirements.md` version 3.

```mermaid
flowchart LR
    S([Seller]) -->|multipart file| API[listing-service API]
    API -->|1. sniff type, size, pages| API
    API -->|2. put object| S3[(S3, private)]
    API -->|3. row + outbox row,<br/>one transaction| DB[(Postgres)]
    V([Visitor]) -->|GET photo| API
    API -->|stream bytes| V
    R[relay process<br/>same codebase] -->|read unsent| DB
    R -->|send| Q[[SQS events queue]]
    R -->|mark sent| DB
```

This spec stores files and announces them. It does not read them: classifying a document, extracting its fields and computing badges are spec 006.

## 2. Functional requirements

**Documents (D-1 to D-3, D-14, D-15)**

A document is any file the seller offers as evidence: vehicle licence, insurers' claims report, lien report, inspection report, garage invoice, odometer photo. The seller does not pick the kind (D-4); spec 006 decides it.

- **D-1.a** Up to 10 files per listing; PDF, JPG or PNG; at most 10 MB each; a PDF has at most 5 pages.
- **D-2.a** The type is decided from the file's first bytes, not its name or the declared content type. A PDF that cannot be opened to count its pages is rejected as unsupported.
- **D-3.a** Objects go to a private bucket under `listings/{listing_id}/documents/{document_id}.{ext}`. No public response ever contains the bucket, the key or a URL to the object, and no route streams a document's bytes (D-12).
- **D-up** Upload is allowed to the seller only, while the listing is `draft`, `check_failed` or `live`. In `checking` it returns `409 listing_busy`; in `closed`, `409 listing_not_editable`.
- **D-dup** The same file (same SHA-256) twice on one listing returns `409 duplicate_document`.
- **D-14.a** Uploading to a `live` listing inserts a `document.added` outbox row in the same transaction as the document row. Uploading to a `draft` or `check_failed` listing emits nothing; those files are picked up at submit.
- **D-15.a** (should) The seller can delete a document in the same statuses as upload. The row and the S3 object are removed; on a `live` listing a `document.removed` outbox row is inserted in the same transaction.
- **D-list** The seller can list a listing's documents: id, original file name, content type, size, pages, status, upload time. Nobody else can. Status is `uploaded` here; spec 006 adds the later values.
- **D-orphan** If the S3 write succeeds and the database write fails, the object is deleted before the error is returned. If that delete also fails, it is logged with the key.

**Photos (L-11, must)**

Photos are displayed and never analysed. The odometer photo is a document, not one of these.

- **L-11.a** The seller can add up to 8 photos to a listing in `draft`, `check_failed`, `checking` or `live`: JPG or PNG, at most 5 MB each, type decided from the file's first bytes. Stored in the same private bucket under `listings/{listing_id}/photos/{photo_id}.{ext}`. A `closed` listing returns `409 listing_not_editable`.
- **L-11.b** Submit (spec 001, L-6.a) now requires at least one photo. Without one it returns `409 photo_required` and changes nothing. This applies to the first submit and to a retry from `check_failed`.
- **L-11.c** Photos keep the order they were added in. The first one is the cover. The public listing, the seller's listing and each browse item gain `photos`: an ordered list of `{id, url}`, where `url` is the listing-service route that streams the image. Browse items carry the cover only.
- **L-11.d** A photo of a `live` or `closed` listing is readable by anyone. Before that, only by the seller; anyone else gets `404 photo_not_found`.
- **L-11.e** The seller can delete a photo in the same statuses as upload. Deleting the last photo of a listing in `checking` or `live` returns `409 photo_required`, so a submitted listing never has zero photos. No event is emitted for photos.

**Relay (ADR 001)**

- **RL-1** A second entry point in `services/listing` runs the relay loop: read unsent `outbox` rows oldest first, send each to the events queue, set `sent_at`.
- **RL-2** Message format as in `docs/specs/README.md`: body `{event_type, payload}`, `event_type` as a message attribute.
- **RL-3** Two relay processes running at once must not both pick the same row in the same pass.
- **RL-4** A row is marked sent only after SQS accepted it. If SQS fails, the row stays unsent and is retried with backoff; the loop keeps going and does not exit.
- **RL-5** A crash between "SQS accepted" and "marked sent" resends that message on restart. That is accepted: delivery is at least once and handlers are idempotent (NF-6).
- **RL-6** The relay logs a warning when any unsent row is older than 60 seconds.
- **RL-7** The relay sends every event type already written by 001 and 002 (`listing.created`, `listing.live`, `bid.placed`, `auction.closed`) as well as the two added here. It has no per-type code.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-28 | The size limit (10 MB documents, 5 MB photos) is enforced while reading the upload, without loading an oversized body into memory first |
| NF-22 | Bucket name, queue URL and region come from settings. AWS credentials come from the environment or the instance role, never from code or the repo. An endpoint override setting exists for local and test use |
| NF-7 | Nothing is dropped: an event is either unsent in the table or accepted by SQS. The dead-letter queue belongs to the consumer side (005, 011) |
| NF-30 | Relay log lines carry the `request_id` stored in the event payload. File names and file contents are never logged |
| NF-24 | Every write and the document list check the seller in the service |
| Photo latency | A photo of a `live` or `closed` listing is served with `Cache-Control: public, max-age=86400` and an `ETag`; a photo of an unsubmitted listing with `Cache-Control: private, no-store` |
| NF-1, NF-35 | As in 001: problem+json with the codes below, and `contracts/openapi/listing.json` regenerated in this PR |

## 4. Interfaces

### Public, under `/api/v1`

| Method and path | Auth | Success | Error codes |
|---|---|---|---|
| `POST /listings/{id}/documents` multipart `file` | session, seller | `201` document | `401`, `403 not_owner`, `404 listing_not_found`, `409 listing_busy`, `409 listing_not_editable`, `409 too_many_documents`, `409 duplicate_document`, `413 file_too_large`, `415 unsupported_file_type`, `422 too_many_pages` |
| `GET /listings/{id}/documents` | session, seller | `200` list | `401`, `403 not_owner`, `404 listing_not_found` |
| `DELETE /listings/{id}/documents/{document_id}` | session, seller | `204` | `401`, `403 not_owner`, `404 document_not_found`, `409 listing_busy`, `409 listing_not_editable` |
| `POST /listings/{id}/photos` multipart `file` | session, seller | `201` photo | `401`, `403 not_owner`, `404 listing_not_found`, `409 too_many_photos`, `409 listing_not_editable`, `413 file_too_large`, `415 unsupported_file_type` |
| `GET /listings/{id}/photos/{photo_id}` | none, or seller | `200` image bytes | `404 photo_not_found` |
| `DELETE /listings/{id}/photos/{photo_id}` | session, seller | `204` | `401`, `403 not_owner`, `404 photo_not_found`, `409 photo_required`, `409 listing_not_editable` |
| `POST /listings/{id}/submit` (001, changed) | session, seller | `202` | adds `409 photo_required` |

Changed responses: `ListingOut`, `SellerListingOut` and the browse item gain `photos: [{id, url}]`.

### Internal, under `/internal/v1`

| Method and path | Caller | Success |
|---|---|---|
| `GET /listings/{id}/documents` | worker, agent-service | `200` list including `s3_bucket` and `s3_key` |

### Tables (schema `listing`)

`documents`: `id`, `listing_id`, `s3_key`, `original_filename`, `content_type`, `size_bytes`, `page_count` (null for images), `sha256`, `status`, `created_at`. Unique on (`listing_id`, `sha256`). Spec 006 adds the kind, the issue date and the facts; nothing for them is created here.

`photos`: `id`, `listing_id`, `s3_key`, `content_type`, `size_bytes`, `position`, `created_at`. Unique on (`listing_id`, `position`).

### Events

| Event | Payload |
|---|---|
| `document.added` | `event_id`, `listing_id`, `document_id`, `request_id`, `occurred_at` |
| `document.removed` | `event_id`, `listing_id`, `document_id`, `request_id`, `occurred_at` |

## 5. Acceptance criteria

S3 and SQS are mocked in all of these.

1. **AC-1** A valid PDF, JPG and PNG each upload as a document with `201`; the object exists under the expected key and the row has the right type, size, page count and hash.
2. **AC-2** A text file renamed to `.pdf` with a PDF content type returns `415 unsupported_file_type`. A real PNG named `.pdf` is stored as a PNG.
3. **AC-3** A document over 10 MB returns `413 file_too_large` and nothing is written to S3. A 6-page PDF returns `422 too_many_pages`.
4. **AC-4** The 11th document returns `409 too_many_documents`. The same bytes twice returns `409 duplicate_document`.
5. **AC-5** A non-seller gets `403 not_owner` on document upload, list and delete, and on photo upload and delete.
6. **AC-6** Document upload to a `checking` listing returns `409 listing_busy`; to a `closed` one, `409 listing_not_editable`.
7. **AC-7** Document upload to a `live` listing leaves one `document.added` outbox row; upload to a `draft` leaves none.
8. **AC-8** If the database write fails after the S3 write, the object is gone afterwards and the response is a `5xx` problem.
9. **AC-9** No public response from any route in this spec contains the bucket name or an S3 key, and no public route returns a document's bytes. The internal list does return `s3_bucket` and `s3_key`.
10. **AC-10** Document delete removes the row and the object; on a `live` listing it leaves one `document.removed` outbox row.
11. **AC-11** Relay: three unsent rows become three SQS messages in creation order, each with the right body and `event_type` attribute, and all three rows get `sent_at`.
12. **AC-12** Relay with SQS failing: rows stay unsent and the loop survives; when SQS recovers the rows are sent.
13. **AC-13** Two relay passes running at the same time over ten rows send ten messages, not twenty.
14. **AC-14** A row whose send succeeded but whose mark-sent failed is sent again on the next pass (this test documents the at-least-once behaviour).
15. **AC-15** The repo documents one command that starts the API and one that starts the relay.
16. **AC-16** A photo uploads with `201`, appears in the listing's `photos`, and its `url` returns the same bytes with the right content type. A 9th photo returns `409 too_many_photos`. A photo over 5 MB returns `413 file_too_large`. A PDF sent as a photo returns `415 unsupported_file_type`.
17. **AC-17** Submit on a draft with no photo returns `409 photo_required`; the listing stays `draft` and no outbox row is written. With one photo the same submit returns `202`. The same holds for a retry from `check_failed`.
18. **AC-18** The photo of a `draft` listing returns `404 photo_not_found` to a visitor and to another signed-in user, and `200` to the seller. After the listing is `live` it returns `200` to a visitor, with the public cache header.
19. **AC-19** Deleting one of two photos on a `live` listing returns `204` and the remaining photo becomes the cover. Deleting the last one returns `409 photo_required`. On a `draft`, deleting the last photo returns `204`.
20. **AC-20** `photos` in a browse item holds only the cover; in the listing response it holds every photo in upload order.
21. **AC-21** The relay sends a `listing.created` row written by the 001 submit route, unchanged, with no code specific to that event type.

## 6. Out of scope

Reading the files, classifying them, extracting facts and removing their facts on delete (006). Showing photos (010). Creating the bucket, the queue and the dead-letter queue (011). Consuming messages (005). Thumbnails or resizing: photos are served as uploaded. Reordering photos. Virus scanning.

## 7. Left to the Builder

How the upload is streamed, the PDF library call (pypdf is approved), relay batch size and poll interval (start at 10 rows, 1 second), backoff numbers, how the two entry points are packaged, how `position` is kept gap-free or not after a delete.
