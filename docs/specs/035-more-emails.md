# 035: More emails: every bid to the seller, listing changes to the bidders

## 1. Goal

The seller hears about every bid, and everyone who bid on a listing hears when its evidence changes under them. Two existing emails say more: the "listing is live" email names the documents that would raise the badges, and the "outbid" email gives the next minimum bid. Everything rides on the pipeline spec 009 built (outbox, SQS, worker, SNS); no new AWS resource.

Implements `docs/spec.md` section 3 rows 3 and 6; adds N-9 and N-10 to `docs/requirements.md` and amends N-1, N-2 and N-5.

Decided by Tomer on 9 Dec: stay on SNS and plain text; no welcome email (SNS delivers nothing before the address is confirmed); one email per bid; one email per change.

```mermaid
flowchart LR
    B[place bid] -->|bid.placed<br/>+ seller_id| Q[[SQS]]
    D[document read, document removed,<br/>or badges re-evaluated<br/>on a live listing] -->|listing.changed<br/>only when something a buyer sees changed| Q
    Q --> W[worker]
    W -->|outbid| P([previous highest bidder])
    W -->|bid_received| S([seller])
    W -->|1. who bid on it?| L[listing-service]
    W -->|2. listing_changed, one per bidder| BD([every bidder])
```

## 2. FR

### The seller hears about every bid (N-9)

- **ME-1.** `bid.placed` gains `seller_id`. An added field; nothing that reads the event today breaks.
- **ME-2.** The worker handles `bid.placed` with a second handler that sends the listing's seller one `bid_received` email for every bid, the first one included. It runs beside `notify_outbid`, under the 009 NB-1 rule: each handler runs even when the other fails.
- **ME-3.** The email says: the bid amount, the bidder's display name, whether that amount meets the reserve (met, not met, or the listing has no reserve), when the auction ends, and a link to the listing.
- **ME-4.** The amount and the reserve line come from the event's amount, not from the listing's current price, so an email written late still describes its own bid. The bidder's name is read from `bidder_id`.
- **ME-5.** The email never reads the bidder's account email (`users.email`) into its text (U-6, 009 NB-4). The display name and the listing title are shown as stored, as on the site and in the 009 emails; nothing is masked.

### The bidders hear when the listing changes (N-10)

- **ME-6.** listing-service emits `listing.changed` when, on a **live** listing, one transaction changes something a buyer can see:
  - a document reaches `read` that was not `read` before (a new upload, or a re-check that now succeeds): its type goes in `documents_added`;
  - a document that was `read` stops being `read`: the seller removed it, or a re-check was accepted with a result that is not `read` (unreadable, another car's document). Its type goes in `documents_removed`, because buyers no longer see it;
  - a badge's colour after the evaluation differs from its colour before it: one `badge_changes` entry with the badge, the old colour and the new colour. This covers every evaluation of a live listing: a document result, a removal, a photo change, the nightly re-evaluation.
- **ME-7.** One event per transaction, carrying all three lists. When all three are empty, no event: a failed reading, a removed document that was never `read`, and an evaluation that leaves every colour as it was send nothing.
- **ME-8.** A listing that is not live emits nothing. The first evaluation that sets a listing live is not a change.
- **ME-9.** The worker handles `listing.changed` by asking listing-service for the listing's distinct bidders and sending each one `listing_changed` email. No bidders: nothing is sent. The seller is not sent this email.
- **ME-10.** The email lists what changed, each line in the recipient's language: documents added, documents removed, and each badge as "name: old colour, now new colour". A list that is empty has no heading and no line. It ends with a link to the listing. It names no user.
- **ME-11.** A bidder gets the email whether or not they still hold the highest bid.

### Existing emails say more

- **ME-12 (N-1).** `listing_live` also lists the documents that would improve the listing: the union of the badges' nudges and the mileage nudges the seller's listing view already returns, each as its document type name in the recipient's language, no type twice. With no nudges the email has no such section.
- **ME-13 (N-2).** `outbid` also gives the minimum next bid, computed by the existing bid rule from the event's amount, and when the auction ends.
- **ME-14 (N-5).** `auction_won` and `auction_sold` also give the other party's display name, beside the email address they already carry.

### Text

- **ME-15.** Both new kinds and every new line exist in `web/messages/email/he.json` and `en.json` with the same keys (009 I-9.a). Document type names and badge colour words come from the catalogues the web and the `listing_live` email already use; do not write a second copy of them.
- **ME-16.** Prices, dates and links follow 009 I-9.c and I-9.d. Subjects fit SNS (009 I-9.e).

## 3. NFR

| ID | In this spec |
|---|---|
| NF-6, N-8 | Every new handler is safe to run twice: the record is unique on (`event_id`, `user_id`, `kind`), and a sent one stops. A `listing.changed` redelivered after 3 of 5 bidders were emailed sends only the other 2 |
| NF-7 | A failure sending to one bidder does not stop the others; the handler raises afterwards so the message is redelivered, and goes to the DLQ after 3 failures |
| NF-24, U-6 | No email in this spec carries another user's email address except the two sold emails (009 NB-4). `listing_changed` shows only what the public listing shows: documents with status `read` and badge colours |
| NF-30 | Each send is logged with event id, user id, kind and listing id; never the body. A `listing.changed` fan-out logs how many bidders it found |
| NF-34 | SNS and listing-service are mocked in worker tests; Postgres is real in listing-service tests |
| Cost | No Bedrock call and no new AWS resource. One SNS publish per recipient |
| Latency | Placing a bid, completing a document check and removing a document each add at most one outbox insert to their transaction; none of them calls SNS or waits for an email |

## 4. Interfaces

### Events

| Event | Payload |
|---|---|
| `bid.placed` (changed) | as today, plus `seller_id` |
| `listing.changed` (new) | `event_id`, `listing_id`, `documents_added` (list of document type codes), `documents_removed` (the same), `badge_changes` (list of `{badge, from, to}`, colours as stored), `request_id`, `occurred_at` |

### listing-service, internal `/internal/v1`

| Method and path | Success | Error codes |
|---|---|---|
| `GET /listings/{id}/bidders` (new) | `200` `{user_ids: [...]}`: each user who placed at least one bid, once | `404 listing_not_found` |
| `POST /notifications` (changed) | accepts the two new kinds | as today |

`params` per kind, checked as the existing kinds are:

| Kind | `params` |
|---|---|
| `bid_received` (new) | `amount`, `bidder_id` |
| `listing_changed` (new) | `documents_added`, `documents_removed`, `badge_changes`, as in the event |
| `outbid` | unchanged: `amount` |

### Table

`notifications.kind` allows `bid_received` and `listing_changed`: a migration replaces the check constraint. No new column.

### Contract

`contracts/openapi/listing.json` is regenerated in the same PR.

## 5. Acceptance criteria

1. **AC-1** (ME-1) A placed bid leaves one `bid.placed` outbox row whose `seller_id` is the listing's seller.
2. **AC-2** (ME-2) `bid.placed` with no previous bidder publishes one message, `bid_received`, to the seller. With a previous bidder it publishes two: `outbid` to that bidder and `bid_received` to the seller.
3. **AC-3** (ME-2) When the `outbid` send fails, the `bid_received` send has still been attempted, and the handler raises.
4. **AC-4** (ME-3, ME-4) The `bid_received` text holds the event's amount and the bidder's display name. With a reserve of 50,000: an amount of 49,000 says not met, 50,000 says met. With no reserve it says the listing has none. A later, higher bid on the listing does not change the text rendered for the earlier event.
5. **AC-5** (ME-5) No `bid_received` and no `listing_changed` body contains the account email of any user involved.
6. **AC-6** (ME-6) On a live listing, completing a document check with a reading that is accepted leaves one `listing.changed` row naming that document's type in `documents_added`. Re-checking the same document with the same result leaves none.
7. **AC-7** (ME-6, ME-7) Removing a `read` document from a live listing leaves one `listing.changed` row with its type in `documents_removed`; when the removal also turns a badge from green to yellow, the same row carries that badge change. Removing a document that was never `read` leaves none. A re-check accepted as unreadable on a document that was `read` leaves one row with its type in `documents_removed`, plus any badge change; a re-check that fails for a service reason keeps the old reading and leaves none.
8. **AC-8** (ME-6, ME-7) An evaluation of a live listing that changes a badge colour without any document change leaves one `listing.changed` row with only `badge_changes`; one that changes no colour leaves none.
9. **AC-9** (ME-8) Nothing in the flow from `draft` to `live`, and no document change on a listing that is not live, leaves a `listing.changed` row.
10. **AC-10** (ME-9) `GET /internal/v1/listings/{id}/bidders` returns each bidder once when one user bid three times and another once, and an empty list for a listing with no bids.
11. **AC-11** (ME-9, ME-11) `listing.changed` on a listing with two bidders publishes two `listing_changed` messages, one per bidder, the outbid one included; with no bidders it publishes none; the seller receives none.
12. **AC-12** (NF-6, NF-7) With three bidders and SNS failing for the second: the first and third are published and marked sent, the handler raises, and a second run publishes only the second.
13. **AC-13** (ME-10) A `listing_changed` text for a change with one added document and one badge change has the added-documents line and the badge line and no removed-documents heading; each line is in the recipient's language.
14. **AC-14** (ME-12) `listing_live` for a listing with nudges lists each nudged document type once, in the recipient's language; for a listing with none, the text has no nudge section and no empty heading.
15. **AC-15** (ME-13) `outbid` for an amount of 40,000 holds the minimum next bid the bid rule gives for a current price of 40,000, and the end time.
16. **AC-16** (ME-14) `auction_won` holds the seller's display name and email; `auction_sold` holds the winner's.
17. **AC-17** (ME-15, 009 AC-15) Every kind, old and new, renders in both locales with no raw key and no unfilled placeholder, and the two catalogue files have the same keys.
18. **AC-18** The migration applies on a database that holds notifications of the old kinds, and downgrades.

## 6. Out of scope

A welcome email. SES, HTML email, a custom sender. An "auction ending soon" email and a separate "reserve met" email. Emails about price, title, description or photo edits that change no badge colour. Batching several changes into one email. The in-app notifications list (N-7). Any change to the web UI.

## 7. Left to the Builder

The wording in both languages, within section 2. How an empty section is left out of a text. How the evaluation reports the colours it changed. Handler and function names. Whether the fan-out lives in one handler or a helper.

## 8. Notes for the Builder

- Read spec 009, section 8 included, first: this spec extends it and follows its rules.
- The listing migration takes the next free number. Spec 034 also adds one; if 034 merges first, rebase and renumber.
- The live check after the deploy stays with the Architect.
