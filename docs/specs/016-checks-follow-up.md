# Spec 016: checks follow-up (the 006 should items)

> **Superseded in part (6 Dec 2026):** liens are no longer checked (ADR 004, spec 018). Every mention of `lien_report`, `lien_remark`, `active_pledges`, `history.active_pledge` or `history.no_pledge` below is void.

## 1. Goal

Finish the checks with the five should items 006 left out (Tomer, 3 Dec): the seller watches each document being read (C-15); a scan or photo of a claims or lien report can give at most yellow (C-18); per-model statistics show beside the badges and reach the assistant (C-19, and the missing model-statistics chunk); owner names, ID numbers, addresses and phone numbers never reach the chunk store (D-13); a listing stuck in `checking` fails after 10 minutes instead of hanging (NF-8).

Implements `docs/spec.md` sections 3 and 8. Requirements: C-15, C-18, C-19, D-13, NF-8, G-13 (its chunk). Last of this week's specs: every part touches a service that 009 or 015 is changing, so each part starts only after those merge on its service.

```mermaid
flowchart LR
    subgraph worker
        SW[sweeper] -->|NF-8| T
        CK[check flow 006c] -->|C-15 status| DS
        CK -->|C-19 chunk| MS
    end
    subgraph listing-service
        T[transition to check_failed<br/>check_timeout]
        DS[document check status]
        BR[badge rules: C-18]
        PUB[public listing + model stats: C-19]
    end
    subgraph agent-service
        RD[read document] -->|D-13 remove personal details| CH[(chunks)]
        MS[PUT chunks/model-stats]
    end
    subgraph web
        ST[seller status page: C-15]
        LP[listing page: C-19 panel]
    end
```

Four parts, four PRs: **016a** listing-service, **016b** agent-service, **016c** worker, **016d** web. 016b can start once 015a is merged; 016a after 009a and 015b; 016c after 009b; 016d after 015c.

## 2. Functional requirements

### C-15: check progress (016a, 016c, 016d)

- **CP-1** Each document gets a `check_status`: `pending` (uploaded, not yet read in the current check), `reading`, `done`, `failed`. Submit and retry set every document of the listing to `pending`. A document added to a live listing starts `pending`.
- **CP-2** The worker sets `reading` before it asks agent-service to read a document, and `done` or `failed` after, through `PUT /internal/v1/documents/{id}/check-status {status}`. Setting the current value again is a no-op. `failed` means the read ended `unreadable` or errored; `done` means it ended `read`.
- **CP-3** The seller's `GET /api/v1/listings/{id}` carries `check_status` on each document. The public view does not.
- **CP-4** The seller's status page (010b) shows, while the listing is `checking`, each document with its type or file name and its status in words and icon, refreshing on the page's existing poll; then the badges once `live`, as today.

### C-18: original against scan (016a)

- **OR-1** A claims report or lien report read with `read_method` `image` (a scan or photo, 006b RD-2) can give at most yellow on History. Where the rules would give green from it, the colour is yellow with the reason `history.report_not_original` (params: the document type), and the nudge asks for the original PDF from the issuer. Red stays red: a scan can still show a problem.
- **OR-2** The rule lives in the badge code with the others (C-10: no model output sets a colour) and is covered by a rule test for each document type and each `read_method`.

### C-19: model statistics (016a, 016c, 016d)

- **MS-1** The public and seller views of a listing carry `model_stats` for the listing's model key (make code, model code, year) from `registry.model_stats`, or null when there is none: car count, recall campaigns, median mileage at the last annual test, leasing or rental share, median owner count, and the date they were built.
- **MS-2** The badge code never reads `model_stats` (a test asserts the rule module does not import or receive it).
- **MS-3** When a listing goes live, the worker reads the listing's `model_key` from `GET /internal/v1/listings/{id}` and stores its model's statistics chunk through agent-service's existing `PUT /internal/v1/chunks/model-stats` (G-13.b); a null key stores nothing. The nightly `badges.reevaluate` handler also calls `POST /internal/v1/chunks/model-stats/refresh` once, after the listings (G-13.d). Either failing is logged and retried like any handler call; it never changes a listing's status.
- **MS-4** The listing page shows a panel beside the badges, titled as being about the model, not this car ("About the 2019 Mazda 3 in Israel"), with the MS-1 numbers in the page's language and the data date. It has no colour of its own and is visually apart from the badges. Absent statistics: no panel.

### D-13: personal details out of chunk text (016b)

- **PD-1** Before agent-service stores a document's page texts as chunks, it removes the owner's personal details: names, ID numbers, addresses, phone numbers. Each removed span becomes `[הוסר]` in Hebrew text or `[removed]` otherwise (by the page's dominant script).
- **PD-2** Two layers. First, the document-reading call (006b) also returns `personal_details`: the exact strings on the pages that are a person's name, ID number, address or phone number. Every occurrence of each is removed. Second, a deterministic pass removes what the model missed: Israeli ID numbers (9 digits, with or without separators, that pass the ID check digit) and Israeli phone numbers (mobile and landline, with or without `+972`). The plate and the VIN are never removed (they are facts of the car).
- **PD-3** Extracted fields are not touched by this spec; the owner fields were never in any schema (D-13).
- **PD-4** The removal function has no Bedrock dependency and is unit-tested without mocks. The change applies to new reads; existing chunks are re-cut by re-reading (the existing re-read path), documented as one command in the PR.

### NF-8: stuck listings (016a, 016c)

- **SK-1** listing-service: `GET /internal/v1/listings/stuck-checking` returns the ids of listings in `checking` whose last status change is more than `CHECK_TIMEOUT_MINUTES` (default 10) ago.
- **SK-2** The worker's sweeper (the one that closes due auctions) also moves each of them to `check_failed` with reason code `check_timeout` and a message saying the check took too long and the seller can submit again. The listing then follows the normal `check_failed` path, including 009's email.
- **SK-3** A check that finishes after its listing timed out gets `409 invalid_transition`; the worker treats that as done for that message (acks it, logs it), never as a failure to retry.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| Cost | PD-2's first layer is part of the existing reading call; no extra model call. MS-3 adds one embedding per newly seen model key |
| NF-24 | Statistics are about the model, never another listing or person. No personal detail is stored in any chunk |
| NF-6 | Every new handler call and route is safe to repeat |
| NF-34 | Bedrock, agent-service and listing-service mocked in tests |

## 4. Interfaces

### listing-service, internal

| Method and path | Body | Success | Errors |
|---|---|---|---|
| `PUT /documents/{id}/check-status` | `{status}` | `200` | `404 document_not_found`, `422` |
| `GET /listings/stuck-checking` | | `200 {listing_ids}` | |
| `GET /listings/{id}` (existing) | | `200` gains `model_key`: `{make_code, model_code, year}` or null (decided 6 Dec: the worker reads it for MS-3; 016a already resolves it for MS-1) | |

Public and seller listing views gain `model_stats`, named as the `registry.model_stats` columns: `{car_count, recall_campaigns, median_last_test_km, leasing_or_rental_share, median_owner_count, built_at}` or null (pinned 6 Dec; the web app, PR #78, already reads these names); seller documents gain `check_status`. Migration: `documents.check_status` (default `done` for existing rows, so live listings read as finished), backward compatible (011 D-5).

### agent-service

The reading schema gains `personal_details: [string]` (internal to the read; not stored, not returned).

### Settings

listing-service `CHECK_TIMEOUT_MINUTES` (default 10).

## 5. Acceptance criteria

1. **AC-1** (016a, CP-1) Submit sets every document `pending`; `PUT check-status` moves it; repeating is a no-op; the public view has no `check_status`.
2. **AC-2** (016c, CP-2) For a listing with two documents, the worker sets each `reading` before its read and `done` or `failed` after; a read ending `unreadable` gives `failed`.
3. **AC-3** (016a, OR-1) A claims report read as `image` that would give green gives yellow with `history.report_not_original` and a nudge for the original; read as `text`, green; a scan showing a problem stays red. The same for a lien report.
4. **AC-4** (016a, MS-1, MS-2) A listing whose model key has statistics carries them in both views; one without has null; the badge module does not receive them.
5. **AC-5** (016c, MS-3) `listing.live` calls `PUT chunks/model-stats` with the listing's key; `badges.reevaluate` calls the refresh once; a failing call raises after the others ran and changes no status.
6. **AC-6** (016b, PD-1, PD-2) A page with a name and address listed in `personal_details`, a valid ID number the model missed, a phone number in each format, a plate and a VIN: the stored chunk has the name, address, ID and phones replaced, and the plate and VIN intact. A 9-digit number failing the check digit is kept.
7. **AC-7** (016a, 016c, SK-1 to SK-3) A listing `checking` for 11 minutes is listed and moved to `check_failed` `check_timeout` by one sweep; one at 9 minutes is not; a late check result's `409` is acked and logged.
8. **AC-8** (016d, CP-4) With the API mocked, the status page shows each document's status while `checking`, in both locales.
9. **AC-9** (016d, MS-4) The listing page shows the model panel with its numbers and date, apart from the badges; no panel when `model_stats` is null; RTL correct in Hebrew.

## 6. Out of scope

Re-reading every existing document automatically. Removing personal details from photos. Statistics that change a colour (never, C-19). Progress for the AI answer (008) or find me a car (015).

## 7. Left to the Builder

Status icons and wording, the panel layout within the design tokens, the phone-number pattern details within PD-2, how the sweeper batches its calls.
