# Spec 009: notifications

## 1. Goal

Users get an email when something they care about happens: their listing went live or failed its checks, they were outbid, a question needs their reply, their question was answered, their auction closed. Each event produces each email once, even when its message is delivered twice.

Two parts, two PRs: **009a** listing-service (notification records, the facts the worker needs), **009b** worker (handlers that send through SNS). Needs 002, 005 and 006 merged; the question events need 008a.

Requirements: N-1 to N-8, Q-9.

```mermaid
flowchart LR
    Q[[events queue]] --> W[worker handler]
    W -->|1. record notification<br/>unique per event + user + kind| L[listing-service]
    L -->|created, or already sent| W
    W -->|2. publish, filtered to that user| SNS([SNS topic])
    SNS -->|email| U([User])
    W -->|3. mark sent| L
```

## 2. Functional requirements

### How email reaches one user

- **NS-1** One SNS topic. At sign-up, the user's email is subscribed to it with a filter policy on their user id. SNS sends its own confirmation email; until the user clicks it, nothing is delivered to them. That is accepted.
- **NS-2** Every notification is published to the topic with the recipient's user id as a message attribute, so only that user's subscription receives it.

### 009a: listing-service

- **NA-1** Sign-up inserts a `user.created` outbox row.
- **NA-2** The transition to `check_failed` inserts a `listing.check_failed` outbox row (the transition to `live` already emits `listing.live`, spec 002).
- **N-8.a** A notification record is unique on (`event_id`, `user_id`, `kind`). Creating one that exists returns the existing record, including whether it was sent.
- **NA-3** A record can be marked sent. Marking twice is harmless.
- **NA-4** An internal route returns a user's email and display name by id.
- **N-7.a** (should) A user can list their notifications, newest first, with an unread count, and mark them read.

### 009b: worker

- **NB-1** 005's registry now allows several handlers per event type; they run in order, and each must be safe to repeat. A failure in one raises after the others have run.
- **NB-2** `user.created`: subscribe the email with the filter policy. Subscribing an address that is already subscribed counts as success.
- **NB-3** Notifications, one per row:

  | Event | To | Kind | Says |
  |---|---|---|---|
  | `listing.live` | seller | `listing_live` | The listing is live; link; end time |
  | `listing.check_failed` | seller | `check_failed` | The reason sentence; link to fix it |
  | `bid.placed` with a `previous_bidder_id` | that bidder | `outbid` | The new price; link |
  | `question.forwarded` | seller | `question_for_seller` | The question; link to reply |
  | `question.answered` | asker | `question_answered` | The seller replied; link |
  | `auction.closed`, `sold` | winner and seller | `auction_won`, `auction_sold` | Final price and the other party's email |
  | `auction.closed`, not sold | seller | `auction_unsold` | The reason: no bids, or reserve not met |

- **N-8.b** For each notification: create the record; if it comes back already sent, stop; otherwise publish, then mark sent. A crash between publish and mark sent can send one email twice; that is the accepted limit of "once".
- **NB-4** Email is plain text with a subject. Links use the site's base URL from settings. An email never contains another user's email address except the two `auction.closed` `sold` emails.
- **NB-5** SNS failing: retry twice, then raise so the message is redelivered.
- **Q-9.a** (should) `question.answered` also indexes the seller's reply as a `seller_reply` chunk for that listing through agent-service, so later questions can retrieve it. agent-service gains `PUT /internal/v1/chunks/seller-replies/{question_id}` with body `{listing_id, make, model, year, text}`, behaving like 004's document-chunks route.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-6 | Covered by N-8.a and N-8.b; every handler here is safe to run twice |
| NF-22 | Topic ARN and base URL come from settings |
| NF-30 | Each send is logged with event id, user id and kind; never the body |
| NF-34 | SNS, listing-service and agent-service are mocked |

## 4. Interfaces

### listing-service, internal `/internal/v1`

| Method and path | Success | Error codes |
|---|---|---|
| `GET /users/{id}` | `200` `{id, email, display_name}` | `404 user_not_found` |
| `POST /notifications` body `{event_id, user_id, kind, listing_id, subject, body}` | `201` new record, or `200` the existing one; both carry `sent` | `422` |
| `PUT /notifications/{id}/sent` | `200` | `404` |

### listing-service, public `/api/v1` (should)

`GET /users/me/notifications`, `POST /users/me/notifications/read`.

### Table and events

`notifications`: `id`, `event_id`, `user_id`, `kind`, `listing_id`, `subject`, `body`, `sent_at` (null), `read_at` (null), `created_at`. Unique on (`event_id`, `user_id`, `kind`).

| Event | Payload |
|---|---|
| `user.created` | `event_id`, `user_id`, `occurred_at` |
| `listing.check_failed` | `event_id`, `listing_id`, `seller_id`, `reason` (`code`, `message`), `occurred_at` |

## 5. Acceptance criteria

1. **AC-1** (009a) Sign-up leaves one `user.created` outbox row; a transition to `check_failed` leaves one `listing.check_failed` row.
2. **AC-2** (009a) Creating the same notification twice returns the same record; two simultaneous creates leave one row.
3. **AC-3** (009a) `GET /internal/v1/users/{id}` returns the email; no public route does, except `GET /users/me`.
4. **AC-4** (009b) `user.created` subscribes the user's email with a filter policy naming their user id. Handled twice: no error.
5. **AC-5** (009b) `bid.placed` with a previous bidder publishes one `outbid` message whose user-id attribute is that bidder. With no previous bidder, nothing is published.
6. **AC-6** (009b) `auction.closed` `sold` publishes two messages, to winner and seller, each containing the other's email. `no_bids` and `reserve_not_met` publish one, to the seller, with the right reason.
7. **AC-7** (009b) The same event handled twice publishes once: the second run sees `sent` and stops.
8. **AC-8** (009b) A record that exists but is not sent (a crash before publish) is published on the next run.
9. **AC-9** (009b) SNS failing every time: three attempts, the handler raises, the record stays unsent.
10. **AC-10** (009b) `listing.live` still creates its close schedule (005) and now also sends `listing_live`; if the email handler fails, the schedule handler has still run.
11. **AC-11** (009b) `question.forwarded` notifies the seller and `question.answered` notifies the asker; each email links to the listing.
12. **AC-12** (009b, should) `question.answered` calls the seller-reply chunk route with the reply text and the listing's make, model and year.
13. **AC-13** (should) The notifications list shows a user only their own records, with a correct unread count.

## 6. Out of scope

HTML email, unsubscribe management, SMS, push. Creating the topic (011). The UI's notifications page and the "confirm the email from AWS" hint after sign-up (010c).

## 7. Left to the Builder

Email wording within the "Says" column, the exact filter-policy shape, how handler lists are registered.

## 8. Update, 6 Dec 2026: language, what changed since, and the registry sync

Written after 008, 010 and 014 were built. Where this section conflicts with sections 1 to 7, it wins.

**Who writes the email (I-9).** listing-service renders every notification, not the worker. It already reads `web/messages`, it holds the recipient's `locale` (`users.locale`, `he` or `en`), the listing, the badges and both parties' emails. The worker only decides who gets which kind, then publishes what listing-service returns.

- **I-9.a** Email text lives in `web/messages/email/he.json` and `web/messages/email/en.json`, one subject and one body template per kind. The two files have the same keys; the existing catalogue key-parity check in CI covers them (extend it if it does not).
- **I-9.b** `POST /internal/v1/notifications` takes `{event_id, user_id, kind, listing_id, params}` instead of `{..., subject, body}`. `params` holds only what the event carries and the database does not (for `outbid`, the new amount; for `auction_unsold`, the outcome). listing-service renders `subject` and `body` in the recipient's locale **when it creates the record**, stores them, and returns `{id, sent, subject, body}`. A record that already exists is returned as stored, never re-rendered.
- **I-9.c** Dates and times in Israel time, numeric fields only, as on the web (spec 010 I-5.a: `5.12.2026, 17:09` in Hebrew, `05/12/2026, 17:09` in English). Prices in NIS with the locale's grouping. Use Babel for number and date formatting (approved for listing-service, 6 Dec); do not format by hand.
- **I-9.d** Links point to the site in the recipient's locale: `{SITE_BASE_URL}/{locale}/...`, to pages that exist today (listing page; the seller's listing status page for `check_failed`; the listing page's questions for `question_for_seller`). Read the routes from `web/src/app/[locale]`.
- **I-9.e SNS subject.** SNS `Publish` accepts only an ASCII `Subject` of under 100 characters (verify this against the AWS documentation; if it is wrong, stop and tell the Architect). So the stored `subject` is the localized one (shown first in the body and in the in-app list), and the SNS `Subject` is a short ASCII line from the catalogue key `<kind>.sns_subject`, in English in both files (for example `TurboBid: your listing is live`). The body starts with the localized subject line.
- **N-1.a** `listing_live` also lists the listing's badges, each as its colour word and badge name in the recipient's language, from the badge catalogue listing-service already uses.

**Events, as built.** Use what the code emits today; change only what is listed here.

- **E-1** `auction.closed` gains `request_id`, like `bid.placed` and `listing.live`. Backward compatible: an added field.
- **E-2** `listing.check_failed` is not emitted yet: NA-2 stands. `question.forwarded` and `question.answered` already exist with `{question_id, listing_id, seller_id, asker_id, request_id}`; use them as they are.
- **E-3** Q-9.a and AC-12 are **dropped**: 008 already sends a listing's published seller replies to the assistant in its context (008 QA-6, AC-7), so seller replies are retrievable without a chunk route.

**Registry sync (014 G-11.b), added here because it lives in the same worker handler table.**

- **RS-1** The worker handles `registry.sync` by calling listing-service's `POST /internal/v1/registry/load` with no body. `202` and `409 load_in_progress` are both success (a load is running either way). Other failures retry like any handler call (005). It does not wait for the load to finish. The schedule that sends the message is spec 011's (section 9, U-3).

**Parts.** Unchanged: 009a (listing-service) then 009b (worker), two PRs. 009b branches from 009a's branch if 009a is not merged yet. RS-1 goes in 009b.

**Added acceptance criteria**

14. **AC-14** (009a) A user with locale `he` gets a Hebrew subject and body; with `en`, English; the same notification created twice returns the stored text even if the user's locale changed in between.
15. **AC-15** (009a) Every kind renders in both locales from the catalogue, with no raw key and no unfilled placeholder in the result; dates follow I-9.c.
16. **AC-16** (009b) Every SNS publish uses the ASCII `sns_subject` and the stored body; a Hebrew notification's SNS subject is ASCII.
17. **AC-17** (009b) `registry.sync` calls the load route once; `409 load_in_progress` acks the message; a `500` makes it retry.
18. **AC-18** (009a) `auction.closed` outbox rows carry `request_id`.
