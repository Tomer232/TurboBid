# 040: Notifications list with an unread count

## 1. Goal

A signed-in user sees, in the site header, how many of their notifications are unread, and opens a page that lists them newest first, each linking to the page it is about. Every email the 009 and 035 pipeline sends is already stored per user; this spec puts that record in the web UI.

Implements N-7 and W-8 (`docs/requirements.md`, should), spec 009 N-7.a and AC-13. Tomer decided on 10 Dec 2026 that one Builder takes it.

### What already exists (read before building)

- `listing.notifications` (migration 0007, kinds widened in 0021): one row per (`event_id`, `user_id`, `kind`), with the stored, localized `subject` and `body`, `read_at` and `created_at`, indexed on (`user_id`, `created_at`).
- `GET /api/v1/users/me/notifications?page&page_size`: the user's own records, newest first, with `total` and `unread_count` (`services/listing/src/listing/notifications.py`, `MyNotificationPage` in `schemas.py`).
- `POST /api/v1/users/me/notifications/read`: marks every unread record read, returns `{unread_count}`.
- 009 AC-13 is tested in `services/listing/tests/test_notifications.py` (`test_ac13_...`).
- `notification_link` in `notification_content.py` already decides where each kind's email points (I-9.d).

So the backend gap is one field; the rest is web.

```mermaid
flowchart LR
    H[SiteHeader<br/>bell + unread count] -->|GET /users/me/notifications?page_size=1| L[listing-service]
    P[/me/notifications page/] -->|GET /users/me/notifications| L
    P -->|after the list renders: POST .../read| L
    P -->|each item links to| T[listing page, seller status page,<br/>or the listing's questions]
    L --- DB[(listing.notifications)]
```

## 2. FR

### listing-service

- **NL-1** Each item of `GET /users/me/notifications` gains `path`: the site path the item's email links to, without the site base URL and without the locale, for example `listings/{id}`, `sell/{id}`, `listings/{id}#questions-heading`. It comes from the same rule as the email link (009 I-9.d), so the email and the list can never point to different pages: one function decides the path and `notification_link` builds on it.
- **NL-2** Nothing else in the two public routes changes: ordering, paging, `unread_count`, mark-all-read and the 401 stay as built.

### Web

- **NL-3 Header bell (W-8).** When the user is signed in, the header shows a bell link to `/me/notifications`. When `unread_count` is above 0 it carries a badge with the number; above 99 it reads `99+`. The link's accessible name says the count in words in both languages ("3 unread notifications" / Hebrew equivalent); with 0 unread it says "Notifications" and shows no badge. Signed out: no bell.
- **NL-4 When the count loads.** The header reads the count once when it mounts and again on every client-side navigation, from the existing route with `page_size=1`. No polling, no websocket. A failed read shows the bell with no badge and no error; it never blocks the header.
- **NL-5 Account menu.** The signed-in menu gains a "Notifications" item next to "My listings" and "My bids", linking to the same page.
- **NL-6 List page (N-7).** `/{locale}/me/notifications` lists the user's notifications newest first inside `AccountPage`, loaded through `useMyItems` as `/me/bids` is. It loads 20 at a time; when `total` is larger, a "show more" button loads the next page and appends it. Each item shows its subject, its date and time (spec 010 I-5.a format, Israel time), and is a link to `/{locale}/{path}` in the current site locale. The body is available on demand (expand or similar, Builder's choice), as plain text with its line breaks; it is never rendered as HTML.
- **NL-7 Unread marking.** Items that were unread when the page loaded are visibly marked unread (not by colour alone). After the first page has rendered, the page calls `POST /users/me/notifications/read` once; the header badge then shows 0 without a reload. The items keep the unread marker they loaded with until the user leaves the page.
- **NL-8 Empty and error states.** No notifications: one line saying so, and that emails about their listings, bids and questions will also appear here. A failed load: `ProblemMessage`, as the "my" pages show it, plus a retry button. Signed out on the page: sent to sign in first, as `useMyItems` already does for `/me/bids`.
- **NL-9 Language.** All new UI text is in `web/messages/ui/he.json` and `ui/en.json` with the same keys (spec 010 I-1.a: the top-level `web/messages/<locale>.json` holds only the badge catalogue). The stored subject and body are shown as stored, in the language the user's account had when the email was written (009 I-9.b); they are not re-rendered when the site language changes. Hebrew subjects render right-to-left inside an English page, using the existing `Bidi` helpers.
- **NL-10 Design.** The bell, badge and list use the tokens and components on `main` after spec 039 (Photo Finish, merged 10 Dec in #207); no new colour or font tokens. The layout works at 360 px wide with no horizontal scroll.

## 3. NFR

| ID | In this spec |
|---|---|
| Latency | `GET /users/me/notifications?page_size=1` at p95 under 150 ms on the instance with 1,000 notifications for one user (the existing index on (`user_id`, `created_at`) carries it; no new index unless the Builder measures otherwise) |
| Load | At most one count request per page navigation and one list request plus one mark-read request per visit to the list page |
| Failure | The header never fails or delays its render because the count failed; the list page shows an error with retry, not a blank page |
| Security, U-6, NF-24 | Only the signed-in user's own records (already enforced and tested by 009 AC-13). Bodies are shown as text, never `dangerouslySetInnerHTML`. Sold emails carry the other party's email address by design (009 NB-4); the list shows the same text to the same recipient, nothing more |
| Accessibility | The badge count is in the bell's accessible name; unread is not shown by colour alone; the list is a list (`ul`/`li`) of links, keyboard reachable |
| Cost | No AWS resource, no Bedrock call |
| Tests, NF-34 | listing-service against real Postgres as today; web components with the API mocked, as `MyPages.test.tsx` does |

## 4. Interfaces

### listing-service, public `/api/v1`

| Method and path | Change |
|---|---|
| `GET /users/me/notifications` | each item gains `path: string` (NL-1). Additive |
| `POST /users/me/notifications/read` | unchanged |

`MyNotificationOut`: `{id, kind, listing_id, subject, body, read, created_at, path}`.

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
5. **AC-5** (NL-6) The page renders items in the order the API returns, each with its subject, date in the I-5.a format, and a link to `/{locale}/{path}`; a body containing `<b>` shows the characters, not bold text.
6. **AC-6** (NL-7) After the list renders, the mark-read request is sent exactly once; items that loaded unread keep their unread marker; the header badge shows no count afterwards without a reload.
7. **AC-7** (NL-8) No notifications: the empty line shows and no mark-read request is sent. A failed list request: the error with retry; retry loads the list.
8. **AC-8** (NL-5) The signed-in menu has a Notifications item linking to `/me/notifications`.
9. **AC-9** (NL-9) The `web/messages/ui` key-parity check passes with the new keys, and the 037b badge catalogue test still passes.
10. **AC-10** (live, Architect) On https://turbobid.oz-ai.click, a user with at least one stored notification sees the count in the header, opens the page, sees the items with working links, and the count drops to 0.

## 6. Out of scope

Marking a single notification read or unread. Deleting notifications. Filters by kind. Live updates (polling, SSE, websocket). Re-rendering stored text in the current site language. Browser push, SMS. Any change to which events produce notifications or to the email text. A notifications dropdown in the header (the bell is a link to the page).

## 7. Left to the Builder

Component names and structure. How the body is revealed. The bell icon (from `lucide-react`, already a dependency). How the header learns the count changed after mark-read (shared context, a refetch on navigation, or an event), within NL-4's request budget. Whether the path rule lives in `notification_content.py` or next to the schema.

## 8. Sequencing

One branch `feat/040-notifications-list`, one PR, cut from `main` after spec 039 (Photo Finish, #207) merged; it restyled `SiteHeader`, `AccountMenu` and the "my" pages, so build on what is there now. Backend commits first (NL-1, NL-2, AC-1, AC-2, contract), then web.

The live check (AC-10) stays with the Architect.
