# 040: Notifications list with an unread count

## 1. Goal

A signed-in user sees, in the site header, how many of their notifications are unread, and opens a page that lists them newest first. Each item is one short line in the site's language. Pressing an item marks it read and takes the user to the page it is about. Every email the 009 and 035 pipeline sends is already stored per user; this spec puts that record in the web UI. Part **040b** adds a "Translate" button to user-written questions and seller replies.

Implements N-7 and W-8 (`docs/requirements.md`, should), spec 009 N-7.a and AC-13. Tomer decided on 10 Dec 2026 that one Builder takes the list. His answers of 10 Dec set per-item read, minimal content in the site language, and the Translate button (section 9).

### What already exists (read before building)

- `listing.notifications` (migration 0007, kinds widened in 0021): one row per (`event_id`, `user_id`, `kind`), with the stored, localized `subject` and `body`, `read_at` and `created_at`, indexed on (`user_id`, `created_at`).
- `GET /api/v1/users/me/notifications?page&page_size`: the user's own records, newest first, with `total` and `unread_count` (`services/listing/src/listing/notifications.py`, `MyNotificationPage` in `schemas.py`).
- `POST /api/v1/users/me/notifications/read`: marks every unread record read, returns `{unread_count}`.
- 009 AC-13 is tested in `services/listing/tests/test_notifications.py` (`test_ac13_...`).
- `notification_link` in `notification_content.py` already decides where each kind's email points (I-9.d).

So the backend gap is two fields and a per-item read route; the rest is web.

```mermaid
flowchart LR
    H[SiteHeader<br/>bell + unread count] -->|GET /users/me/notifications?page_size=1| L[listing-service]
    P[/me/notifications page/] -->|GET /users/me/notifications| L
    P -->|press an item: POST .../{id}/read| L
    P -->|then go to| T[listing page, seller status page,<br/>or the listing's questions]
    L --- DB[(listing.notifications)]
```

## 2. FR

### listing-service

- **NL-1** Each item of `GET /users/me/notifications` gains `path`: the site path the item's email links to, without the site base URL and without the locale, for example `listings/{id}`, `sell/{id}`, `listings/{id}#questions-heading`. It comes from the same rule as the email link (009 I-9.d), so the email and the list can never point to different pages: one function decides the path and `notification_link` builds on it.
- **NL-2** Each item also gains `listing_title`: the listing's title in both languages, the same `LocalizedText` shape the "my" pages already use, so the web can name the car in the site language.
- **NL-2.a** `POST /users/me/notifications/{id}/read` marks that one record read and returns `{unread_count}`. Marking it again is harmless. A record that is not the user's own, or does not exist, is `404 notification_not_found` (never `403`, so ids of other users' records are not confirmed). Signed out: `401`.
- **NL-2.b** Nothing else in the existing public routes changes: ordering, paging, `unread_count`, mark-all-read (kept; the web no longer calls it) and the 401 stay as built. The stored email `subject` and `body` stay in the response for now; the web does not show them.

### Web

- **NL-3 Header bell (W-8).** When the user is signed in, the header shows a bell link to `/me/notifications`. When `unread_count` is above 0 it carries a badge with the number; above 99 it reads `99+`. The link's accessible name says the count in words in both languages ("3 unread notifications" / Hebrew equivalent); with 0 unread it says "Notifications" and shows no badge. Signed out: no bell.
- **NL-4 When the count loads.** The header reads the count once when it mounts and again on every client-side navigation, from the existing route with `page_size=1`. No polling, no websocket. A failed read shows the bell with no badge and no error; it never blocks the header.
- **NL-5 Account menu.** The signed-in menu gains a "Notifications" item next to "My listings" and "My bids", linking to the same page.
- **NL-6 List page (N-7).** `/{locale}/me/notifications` lists the user's notifications newest first inside `AccountPage`, loaded through `useMyItems` as `/me/bids` is. It loads 20 at a time; when `total` is larger, a "show more" button loads the next page and appends it. Each item shows a title, a short description and its date and time (spec 010 I-5.a format, Israel time). Nothing else: no email body, no expand.
- **NL-6.a Item text (Tomer, 10 Dec: very basic).** Title and description together are under one sentence. Both are templates in the site's current language, one pair per kind, with the car's name (`listing_title` in the site language) as the only value, for example title "You were outbid", description "on {car}". They follow the site language: switching the site to English shows the same item in English. The stored email text is not used.
- **NL-7 Per-item read (Tomer, 10 Dec).** Unread items are visibly marked unread (not by colour alone). Opening the page marks nothing. Pressing an item calls `POST /users/me/notifications/{id}/read` for that item if it is unread, then goes to `/{locale}/{path}`; the header count drops by 1 without a reload. If the read call fails, the user is still taken to the page and the item stays unread. An item already read only navigates.
- **NL-8 Empty and error states.** No notifications: one line saying so, and that emails about their listings, bids and questions will also appear here. A failed load: `ProblemMessage`, as the "my" pages show it, plus a retry button. Signed out on the page: sent to sign in first, as `useMyItems` already does for `/me/bids`.
- **NL-9 Language.** All new UI text, the per-kind templates included, is in `web/messages/ui/he.json` and `ui/en.json` with the same keys (spec 010 I-1.a: the top-level `web/messages/<locale>.json` holds only the badge catalogue). The bell, menu, page and items follow the site language. A car name in the other script renders with the existing `Bidi` helpers.
- **NL-10 Design.** The bell, badge and list use the tokens and components on `main` after spec 039 (Photo Finish, merged 10 Dec in #207); no new colour or font tokens. The layout works at 360 px wide with no horizontal scroll.

## 3. NFR

| ID | In this spec |
|---|---|
| Latency | `GET /users/me/notifications?page_size=1` at p95 under 150 ms on the instance with 1,000 notifications for one user (the existing index on (`user_id`, `created_at`) carries it; no new index unless the Builder measures otherwise) |
| Load | At most one count request per page navigation, one list request per page of the list, and one read request per press of an unread item |
| Latency, read | `POST /users/me/notifications/{id}/read` p95 under 150 ms; navigation does not wait more than 1 s for it |
| Failure | The header never fails or delays its render because the count failed; the list page shows an error with retry, not a blank page |
| Security, U-6, NF-24 | Only the signed-in user's own records, for listing and for marking read (009 AC-13, NL-2.a). Text is rendered as text, never `dangerouslySetInnerHTML`. The list shows no email address |
| Accessibility | The badge count is in the bell's accessible name; unread is not shown by colour alone; the list is a list (`ul`/`li`) of links, keyboard reachable |
| Cost | The list: no AWS resource, no Bedrock call. 040b: see section 9 |
| Tests, NF-34 | listing-service against real Postgres as today; web components with the API mocked, as `MyPages.test.tsx` does |

## 4. Interfaces

### listing-service, public `/api/v1`

| Method and path | Change |
|---|---|
| `GET /users/me/notifications` | each item gains `path: string` (NL-1) and `listing_title: LocalizedText` (NL-2). Additive |
| `POST /users/me/notifications/{id}/read` (new) | `200 {unread_count}`; `401 not_authenticated`; `404 notification_not_found` |
| `POST /users/me/notifications/read` | unchanged |

`MyNotificationOut`: `{id, kind, listing_id, listing_title, subject, body, read, created_at, path}`.

### Table, events

None. No migration.

### Contract

`contracts/openapi/listing.json` regenerated in the same PR. `web/src/lib/api/types.ts` gains the matching types.

### Web routes

`/[locale]/me/notifications` (new page). Header bell in `SiteHeader`; menu item in the signed-in menu.

## 5. Acceptance criteria

1. **AC-1** (NL-1) For a `check_failed` record the item's `path` is `sell/{listing_id}`; for `question_for_seller` it is `listings/{listing_id}#questions-heading`; for every other kind `listings/{listing_id}`. A test asserts the email link equals the site base URL, the recipient's locale and `path` joined, for each kind.
2. **AC-2** (NL-2, 009 AC-13) The existing AC-13 test still passes unchanged; the OpenAPI contract check passes with the regenerated file.
3. **AC-3** (NL-3) Signed in with 3 unread: the bell shows `3` and its accessible name says 3 unread. With 0: no badge, name "Notifications". With 120: `99+`. Signed out: no bell. Tested in both locales.
4. **AC-4** (NL-4) A failing count request renders the header with the bell and no badge, and no error text.
5. **AC-5** (NL-6, NL-6.a) The page renders items in the order the API returns, each with the kind's title and description in the site language naming the car, and its date in the I-5.a format; the email subject and body appear nowhere. The same item on `/he` and `/en` shows the Hebrew and the English template. Every kind has a template in both catalogues.
6. **AC-6** (NL-7) Opening the page sends no read request. Pressing an unread item sends one `POST .../{id}/read` for that id and navigates to `/{locale}/{path}`; the header count drops by 1. Pressing a read item sends none. A failing read call still navigates.
6a. **AC-6a** (NL-2.a) listing-service: marking one's own record read sets `read_at` and returns the lower count; marking it twice keeps the first time; another user's record id gives `404` and leaves it unread; signed out gives `401`.
7. **AC-7** (NL-8) No notifications: the empty line shows. A failed list request: the error with retry; retry loads the list.
8. **AC-8** (NL-5) The signed-in menu has a Notifications item linking to `/me/notifications`.
9. **AC-9** (NL-9) The `web/messages/ui` key-parity check passes with the new keys, and the 037b badge catalogue test still passes.
10. **AC-10** (live, Architect) On https://turbobid.oz-ai.click, a user with at least two unread notifications sees the count in the header, opens the page (count unchanged), presses one, lands on its page, and the count is one lower; the items read in Hebrew on `/he` and English on `/en`.

## 6. Out of scope

Marking all read from the web, or marking an item unread again. Deleting notifications. Filters by kind. Live updates (polling, SSE, websocket). Showing the stored email text in the list. Browser push, SMS. Any change to which events produce notifications or to the email text. A notifications dropdown in the header (the bell is a link to the page).

## 7. Left to the Builder

Component names and structure. The exact template wording per kind, within NL-6.a. The bell icon (from `lucide-react`, already a dependency). How the header learns the count changed after a read (shared context, a refetch on navigation, or an event), within NL-4's request budget. Whether the path rule lives in `notification_content.py` or next to the schema.

## 8. Sequencing

Two PRs:

- **040 (the list):** `feat/040-notifications-list`, PR #220, cut from `main` after spec 039 (Photo Finish, #207) merged; build on the restyled `SiteHeader`, `AccountMenu` and "my" pages. Sections 1 to 7.
- **040b (Translate):** `feat/040b-translate`, from `main`, in parallel. Section 9. Both PRs regenerate `contracts/openapi/listing.json`; the second to merge brings in `main` and regenerates it.

The live checks (AC-10, TR-AC-6) stay with the Architect.

## 9. Part 040b: Translate user-written text

Tomer, 10 Dec: user-written text (a buyer's question, a seller's reply) is shown as written, in its original language. Next to it, a small "Translate" button translates it into the site language with one of our Bedrock models. Kept as small as possible.

```mermaid
flowchart LR
    W[Translate button<br/>question or reply] -->|POST /questions/{id}/translation| L[listing-service]
    L -->|reads the stored text| DB[(questions)]
    L -->|POST /internal/v1/translations| A[agent-service]
    A -->|one call| B([Bedrock])
    A -.->|trace| LF([Langfuse])
```

### FR

- **TR-1 Where.** The button appears under a question's text and under a seller's reply, everywhere the web shows them: the listing page's questions, and the seller's questions waiting for a reply. It is shown only to a signed-in user. On a question it is shown when the question's `language` differs from the site language. On a seller reply it is always shown, because replies carry no stored language.
- **TR-2 What it does.** Pressing it shows the translation in place of the original, with a "Show original" button that switches back without another call. While the call runs, the button is disabled. On failure, a short error line in the site language and the original text stay; pressing again retries. One model call per press; nothing is cached (Builder may cache in the browser for the page's lifetime).
- **TR-3 listing-service route.** `POST /api/v1/questions/{question_id}/translation` with body `{part: "question" | "reply", target: "he" | "en"}`. The service reads the text from the database; the web never sends the text to translate, so the route cannot be used to translate arbitrary text. It requires a signed-in user. It translates only text the user can already see: a question shown on the public listing, or any question on a listing the user sells, or the user's own question. Any other question is `404 question_not_found`; a `reply` part with no reply is `404 reply_not_found`. Reuse the visibility rules the question routes already apply. Returns `{text}`.
- **TR-4 agent-service route.** `POST /internal/v1/translations` with `{text, target}` returns `{text}`. One Bedrock call through the existing client, with a short system prompt: translate into the target language, keep names, numbers and units exactly, add nothing, return only the translation. Text over 2,000 characters is `422`. The model is a new setting `TRANSLATION_MODEL_ID`; empty means `DOCUMENT_MODEL_ID` (Claude Sonnet), as `LISTING_TEXT_MODEL_ID` does. On the instance it is Claude Haiku 5.5 (`us.anthropic.claude-haiku-5-5`, Tomer, 10 Dec), set the way `DOCUMENT_MODEL_ID` is: a Terraform variable that writes the SSM parameter and adds the model to the instance role's Bedrock permissions.
- **TR-5 Tracing.** Each call is one Langfuse trace named `translation` with the request id, the target and the text length, as the listing-text route traces; the trace may hold the text (it is already public on the listing).
- **TR-6 Language.** Button and error labels in `web/messages/ui/{he,en}.json`. The translated text renders with the `Bidi` helpers.

### NFR

| | |
|---|---|
| Latency | p95 under 5 s for a 500-character text; the web gives up after 15 s and shows the error |
| Cost | One Haiku call per press (Sonnet if the setting is empty), at most about 1,000 input and 1,000 output tokens: well under $0.02 a press. No batch; no translation at page load |
| Failure | Bedrock failing: `503 model_unavailable` from agent-service, passed on by listing-service as `503`; the page keeps the original |
| Security | Signed-in only; text comes from the database, never from the request; output rendered as text |
| Tests, NF-34 | Bedrock and Langfuse mocked in agent-service tests; agent-service mocked in listing-service tests; the web with the API mocked |

### Interfaces

| Service | Method and path | Success | Errors |
|---|---|---|---|
| listing, public | `POST /api/v1/questions/{id}/translation` `{part, target}` | `200 {text}` | `401`, `404 question_not_found`, `404 reply_not_found`, `422`, `503 model_unavailable` |
| agent, internal | `POST /internal/v1/translations` `{text, target}` | `200 {text}` | `422`, `503 model_unavailable` |

Both contracts regenerated; `deploy/settings.env` gains `TRANSLATION_MODEL_ID=` (empty). No table change.

### Acceptance criteria

1. **TR-AC-1** (TR-3) A signed-in user asking for the `question` part of a public question gets the agent's text; the agent client is called with the stored text and the target. Signed out: `401`. A question the user cannot see (not public, not their listing, not their question): `404`; the listing's seller translating a question awaiting their reply: `200`. `reply` on a question with no reply: `404 reply_not_found`.
2. **TR-AC-2** (TR-4, TR-5) agent-service with Bedrock mocked: one model call, the target language in the prompt, a `translation` trace started and ended; 2,001 characters gives `422`; Bedrock failing gives `503 model_unavailable`.
3. **TR-AC-3** (TR-1) On `/en`, a Hebrew question shows the button and an English one does not; every seller reply shows it; signed out, none shows.
4. **TR-AC-4** (TR-2) Pressing it sends one request and shows the translation; "Show original" restores the text with no request; a failing request shows the error and keeps the original.
5. **TR-AC-5** (TR-6) The ui catalogue key-parity check passes.
6. **TR-AC-6** (live, Architect) On the deployed site, one press on a real Hebrew question on `/en` shows an English translation, and the trace is in Langfuse. One Bedrock call.

### Out of scope

Translating listing titles, descriptions, AI answers or notifications. Detecting a reply's language. Storing translations. Translating for signed-out visitors.

## 10. Decided in review (10 Dec)

- **040:** the shared "my items" hook and the bell may load inside the effect directly; the extra `queueMicrotask` added in #220 is removed in a follow-up fix (`fix/notification-effects`).
- **040b:** a translation is kept in the browser for the page's lifetime, per locale (TR-2 allowed it). An empty or refused model reply is `503 model_unavailable`. listing-service waits 12 s for agent-service so its `503` arrives before the web gives up at 15 s. The seller may translate any question on their own listing, the asker their own question, anyone else only a listed public question.
- **040b model:** Haiku 5.5 on the instance (Tomer, 10 Dec), through `fix/translation-haiku`.
- **Wording:** the Hebrew and English Translate strings in #230 are accepted (Tomer, 10 Dec).
