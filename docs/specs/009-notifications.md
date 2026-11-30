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
