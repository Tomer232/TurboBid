# Spec 010: web UI, Hebrew and English

## 1. Goal

A web app a reviewer can use end to end without instructions, in Hebrew or English: browse live cars by trust rank, open a listing and read its three badges down to the quote and page behind each reason, sign up, bid, list a car from its plate, and ask a question. It must make the product's point visible at a glance: every badge says why, and every why has a source.

Requirements: W-1 to W-10, I-1 to I-13, U-1, U-2, U-6, B-6, B-7, L-11, C-9, C-12, C-13, D-12, Q-1, Q-4, Q-5. Matches `docs/requirements.md` version 3, sections 13 and 14.

**Order (Tomer, 4 Dec 2026):** 010a is built now, in parallel with spec 008. The slices share `web/`, so they are built one after the other.

| Slice | Branch | Needs merged | Contains |
|---|---|---|---|
| **010a** | `feat/010a-web-shell-browse-listing` | 001, 002, 003, 006, 014 (all merged) | `web/` app and its CI job, both locales and the switch, sign up and sign in, browse, the listing page with the auction panel and the three badges |
| **010b** | `feat/010b-web-sell-dashboard` | 010a | Create a listing from the plate, photos and documents, waiting for the check, the seller dashboard, my bids |
| **010c** | `feat/010c-web-questions` | 010b, 008 | Questions and answers on the listing page, the seller's reply screen |

Find me a car (W-1's chat input, Q-11) comes with its own spec later. The notifications list (W-8) comes with 009 if it lands.

Each slice is built against the committed contracts in `contracts/openapi/`. A screen whose backend route is not merged is not built.

## 2. Design source and its version 3 gaps

Follow `docs/design/README.md` and `docs/design/tokens.json`: tokens, type, spacing, radius, states, layouts. Do not invent colour, font or spacing values. The design copy predates requirements version 3 (it describes a US "brief" with three claim levels and NHTSA sources). Where this spec and the design README disagree, this spec wins. Until the Architect refreshes the design copy:

- **Badge colours (W-9) reuse existing tokens.** Each badge colour is always shown with its icon and its word (`badge_colours` in the catalogue), never by colour alone:

  | Badge colour | Text and marker | Fill | Lucide icon |
  |---|---|---|---|
  | green | `verified` | `verified-tint` | `circle-check` |
  | yellow | `seller` | `seller-tint` | `circle-alert` |
  | red | `flag` | `flag-tint` | `triangle-alert` |
  | grey | `ink-muted` | `surface-2` | `circle-help` |

- **The three badges replace the brief.** The listing page shows three badge rows (identity, history, condition) where the design README puts the brief; each row opens to its reasons, their sources and its coverage. A seller's published reply (010c) uses `seller` on `seller-tint`, labelled "seller's statement, not verified".
- **Hebrew type.** Archivo and IBM Plex Sans have no Hebrew letters. In `he` the `display` and `sans` families start with "IBM Plex Sans Hebrew" (700 for display styles, 400 and 600 for text), then fall back to the families in `tokens.json`. `mono` stays IBM Plex Mono for numbers in both locales.

## 3. Stack (approved for this spec)

Next.js (current stable major) with the App Router and TypeScript in strict mode; `next-intl` for locales, messages and formatting; `lucide-react` for icons; Vitest with Testing Library for component tests; Playwright with `@axe-core/playwright` for browser tests. Anything else is a new dependency and goes back to the Architect. No component library, no CSS framework: plain CSS modules on the token variables.

## 4. Functional requirements

### Foundation (010a)

- **UI-1** `web/` holds the app. Its own CI job runs on every PR: lint, type check, unit tests, the catalogue check (I-1), a production build, and the browser tests against the built app with the API mocked.
- **UI-2** A checked-in script turns `docs/design/tokens.json` into CSS custom properties with the same names, for light and dark (`prefers-color-scheme`). Components use the variables only. A test fails if a hex, `rgb(` or `hsl(` colour appears in component or page code.
- **UI-3** Fonts load once through `next/font` with `display: swap`.
- **UI-4** API calls are same-origin: `/api/listing/*` goes to listing-service `/api/v1/*` and `/api/agent/*` to agent-service `/api/v1/*`. In development these are Next.js rewrites to URLs from environment variables; in production the reverse proxy does the same (spec 011, H-3). The session cookie travels on its own; the app never reads or stores it.
- **UI-5 (I-6, NF-1)** Every API error is shown from its problem `code` through the catalogue (`errors.<code>`). An unknown code shows `errors.unknown` with the `request_id`. A `422` shows each `errors[].field` message next to its field.
- **UI-6** Pages that only show data are server-rendered from the first response, so the main content needs no client fetch. The auction panel, forms and the language switch are client components.

### Languages (010a, applies to every slice)

- **I-1.a** Two catalogues per locale. `web/messages/<locale>.json` holds only `badge_colours` and `badge_rules`, which listing-service reads to build listing cards (its test K-2 requires exactly those keys). Every other interface string lives in `web/messages/ui/<locale>.json`; the app merges the two when it loads a locale (Architect, 5 Dec, from 010a). Every string a person reads comes from a catalogue; none is written in a component. A CI test fails when the two locales do not have exactly the same keys, when a value is empty, or when the two files of one locale share a key.
- **I-2.a** Every page is under `/he/...` or `/en/...`. `/` redirects by the `NEXT_LOCALE` cookie, then the browser's `Accept-Language`, else `he`. The switch in the header keeps the same page and its query string, sets the cookie, and for a signed-in user also saves the language on the account (`PATCH /users/me`). On sign-in the account's language wins and the user is moved to it.
- **I-3.a** `<html lang dir>` follows the locale (`he` with `rtl`, `en` with `ltr`). Styles use logical properties only; a lint rule or test fails on `left`, `right`, `margin-left`, `padding-right`, `text-align: left` and the like in CSS. Arrows and chevrons are mirrored in `rtl`.
- **I-4.a** Text whose language is unknown (seller title and description, document quotes, seller replies, display names) is rendered in an element with `dir="auto"` and isolated (`<bdi>` or `unicode-bidi: isolate`). Plates, VINs, prices, dates, mileage and bid amounts are wrapped `dir="ltr"` and set in `mono`.
- **I-5.a** Dates, numbers and prices go through `next-intl` formatters with locale `he-IL` or `en-IL`, currency `ILS`, time zone `Asia/Jerusalem`. No hand-built formatting. Dates and times use numeric fields only (day, month, year; 24-hour hours and minutes), so they read correctly inside the left-to-right wrapper of I-4.a in both locales (fix, 6 Dec).
- **I-7.a, I-8.a** Enum values (fuel, gearbox, body type, colour and the rest) are shown from the catalogue. Make and model show the name for the current locale, falling back to the other.

### Pages (010a)

| ID | Route | Behaviour |
|---|---|---|
| W-5 | `/[locale]/sign-up`, `/[locale]/sign-in` | Sign-up asks for email, display name and password, and sends the current locale as the account's language. Inline field errors from `422`. After success, back to the page the user came from (`?next=`, same-origin paths only) |
| W-1 | `/[locale]` | Live listings in the order the API returns (trust rank), as listing cards: cover photo or placeholder, make and model with year, mileage, the three badge colours (each with icon and word), current price, bid count, time left. The filter row covers the filters `GET /listings` supports. Empty state when nothing is live. A link to closed listings |
| W-2 | `/[locale]/listings/[id]` | Photos; title and description; the auction panel; the three badges; the documents' verified facts. Layout as the design README's listing page, badges where it puts the brief. No question box yet (010c) |

- **U-1.a** Browse, a listing page, its badges and its bid history work signed out.
- **C-9.a, C-12.a, D-12.a (badges)** Each badge row shows the badge name, its colour (icon, word, colour) and its first reason in one line, and opens (a `<details>` or a button with `aria-expanded`) to: every reason rendered from `badge_rules.<badge>.<rule_id>` with its `params`; each reason's sources, built from its `fact_ids`: a registry fact shows "Ministry of Transport registry" and its `as_of` date, a document fact shows the document type, the quote (I-4.a) and "page N", a seller fact shows "stated by the seller"; and the coverage as "N of M documents" plus the missing document types. A reason with no `fact_ids` still shows its sentence; a badge is never shown without at least one reason (if the API ever sent one, the row is not rendered and the error is logged).
- **B-6.a** Auction panel: current price (or the starting price when there are no bids), bid count, time left, reserve state when there is a reserve, an amount input pre-filled with the minimum bid, one primary button. Signed out: a "sign in to bid" link that returns here. The seller: "this is your listing" and no input.
- **B-7.a** While the listing is `live` and the tab is visible, the listing and its bids are re-fetched every 5 seconds. Price, bid count, minimum bid, reserve state and history update in place without losing what the user typed. Polling stops while the tab is hidden and for good once the listing is closed.
- **B-7.b** The countdown ticks every second from `ends_at` and the server time of the last response (the `server_time` field if the API returns one, else the response's `Date` header), not from the device clock. At zero it shows "closing" until a fetch returns `closed`.
- **B-6.b** A rejected bid shows the sentence for its code. When the problem carries a new minimum bid, the input takes it.
- **B-6.c** A closed listing shows its outcome: sold for an amount to a display name, not sold because the reserve was not met, or not sold with no bids.
- **U-6.a** Bidders appear by display name only.

### Pages (010b)

| ID | Route | Behaviour |
|---|---|---|
| W-3 | `/[locale]/sell` | Type the plate and see the registry's car card (each of the lookup outcomes from 014 has its sentence; a blocked plate cannot continue). Then mileage, starting price, reserve, duration, title and description, with spec 001's limits checked before sending. Create the draft, then photos (L-11) and documents on the same page with per-file progress, per-file errors from the code, and delete. Then submit |
| W-3 | `/[locale]/sell/[id]` | After submit: the listing's status, re-fetched every 3 seconds while `checking`. On `live`: the badges as on W-2, plus the nudges (C-13), each naming the document type to add, with an upload action. On `check_failed`: the reason from its code; for `licence_mismatch`, both values of each differing field side by side; then retry |
| W-4 | `/[locale]/me/listings` | My listings with a status pill and badge colours; each opens its seller view. Questions waiting for a reply are added in 010c |
| W-6 | `/[locale]/me/bids` | Listings I bid on, each "winning", "outbid", "won" or "lost" |

- **NF-24.a** The public listing page never shows document file names, unverified facts or nudges; the seller view shows them.

### Pages (010c)

- **Q-5.a** The listing page's Q&A section lists published questions, newest first. An answer shows each sentence with its citations: the quote (I-4.a), and "page N" of the document type, or the fact's source, or "seller's statement, not verified". A citation with `scope: model` is labelled as about the model, not this car.
- **Q-1.a** A signed-in user who is not the seller has one question box at the bottom of the listing page. While waiting, the box is disabled and shows progress; the answer appears in the list without a reload. `429` and `503` show their sentences and keep the typed text.
- **Q-4.a** "Not provided" shows that the question was sent to the seller and, when given, the document type that would answer it. It is rendered from the catalogue in the question's language (QA-5 in 008).
- **Q-4.b** The seller sees their questions waiting for a reply on `/[locale]/me/listings` and on the listing page, with a reply box. A reply appears labelled as the seller's statement, not verified.

## 5. Non-functional requirements

| ID | In this spec |
|---|---|
| Accessibility | Every control works by keyboard with the focus ring from the design README. Fields have labels. Images have alt text. Badge colour is never the only signal (W-9) |
| Responsive | Usable from 360px wide, in both directions. Three cards across on desktop, one on mobile; the auction panel becomes a bar pinned to the bottom on mobile |
| Stability | No layout jump when the price or countdown updates: `mono` tabular digits in fixed-width boxes |
| NF-28 | Client checks mirror the server's limits; the server's answer always wins |
| Security | No secret in the client bundle. Every user-supplied or document text is rendered as text, never as HTML (no `dangerouslySetInnerHTML` anywhere; a lint rule enforces it) |
| NF-34 | Tests run with the API mocked; no test needs a running backend |

## 6. Acceptance criteria

Component and page tests with the API mocked, plus browser tests against the built app.

**010a**

1. **AC-1** `/` with `Accept-Language: en-US` and no cookie redirects to `/en`; with no header, to `/he`; with `NEXT_LOCALE=en`, to `/en` whatever the header.
2. **AC-2 (I-13)** A browser test opens every 010a page in both locales and checks `<html lang dir>`, that no raw message key (a string matching the catalogue's key pattern) is visible, and that the Hebrew page contains no text from the English catalogue except numbers, plates and seller text.
3. **AC-3** The catalogue test fails when a key is removed from one locale, or a value is empty.
4. **AC-4** The switch on a listing page goes from `/he/listings/x?y=1` to `/en/listings/x?y=1`; signed in, it also sends `PATCH /users/me` with the new language.
5. **AC-5** Browse shows the listings in the order the API returned them, each with three badge colours, each colour with its icon and word.
6. **AC-6** A badge with two reasons opens to both sentences, rendered from `badge_rules` with their params in each locale, and a document-fact source shows its quote and page number.
7. **AC-7** A seller title in Hebrew inside the English page, and an English one inside the Hebrew page, are rendered with `dir="auto"`; a plate and a price inside Hebrew text are `dir="ltr"`.
8. **AC-8** A price renders as the locale's ILS currency format, and a time renders in Israel time for a UTC timestamp near midnight.
9. **AC-9** Sign up, then the header shows the display name; sign out returns to the signed-out header. A `422` shows each field's message next to its field.
10. **AC-10** The bid input is pre-filled with the minimum bid. A successful bid updates the price and history without a reload. A rejection shows its sentence, and takes a new minimum bid when the problem carries one.
11. **AC-11** With fake timers: re-fetched every 5 s while live and visible, not while hidden, never after `closed`; text typed in the bid input survives a refresh.
12. **AC-12** With the device clock an hour wrong, the time left shown is still right.
13. **AC-13** Signed out: a "sign in to bid" link back to this page. As the seller: no bid input.
14. **AC-14** Each of the three closed outcomes renders its sentence.
15. **AC-15** An unknown error code shows the generic sentence and the `request_id`.
16. **AC-16** No component or page file contains a hex, `rgb(` or `hsl(` colour, a physical direction property, or `dangerouslySetInnerHTML`.
17. **AC-17** Every 010a page passes axe with no serious or critical violations in both locales, and a bid can be placed with the keyboard alone.
18. **AC-18** At 360px wide no 010a page scrolls sideways, in either direction, and the bid bar is reachable.

**010b** (written 5 Dec, against `contracts/openapi/listing.json` at that date)

19. **AC-19** Typing a plate with dashes or spaces looks it up once the digits are complete; a plate that is not 7 or 8 digits shows `errors.invalid_plate` before any request.
20. **AC-20** Each of the six lookup outcomes renders its own sentence. `ok` shows the car card (make and model in the page's locale, year, fuel, gearbox, colour, registry data date) and lets the seller continue; `ok_personal_import` shows plate and status only and lets the seller continue; the other four stop the form.
21. **AC-21** The form rejects, before sending: a mileage outside 0 to 999,999, a title outside 5 to 120 characters, a reserve below the starting price. A server `422 reserve_below_start` is shown on the reserve field; `409 plate_already_listed` shows its sentence.
22. **AC-22** Creating the draft moves the seller to `/[locale]/sell/[id]`, where photos and documents are added. Uploading three files shows three rows with progress; a `415` or `413` on one shows its sentence on that row only; delete removes the row.
23. **AC-23** Submit sends `POST /listings/{id}/submit`; the page then shows `checking` and re-fetches every 3 s, with fake timers, and stops when the status is `live` or `check_failed`.
24. **AC-24** On `live` the seller view shows the three badges as on W-2, plus each nudge with the document type it names and an upload action; the public listing page of the same listing shows no nudges, no file names and no unverified facts.
25. **AC-25** On `check_failed` with `licence_mismatch`, both values of each differing field are shown side by side, and "submit again" is offered; `ai_unavailable` and `internal_error` show their sentences and the retry.
26. **AC-26** `/[locale]/me/listings` lists the seller's listings with a status pill in words and the badge colours, each linking to its seller view; signed out, it goes to sign-in and back.
27. **AC-27** `/[locale]/me/bids` shows each listing with exactly one of "winning", "outbid", "won", "lost", from `is_highest_bidder`, `is_winner` and the listing's status.
28. **AC-28** AC-2, AC-16, AC-17 and AC-18 also hold for every 010b page.

**010c** (written 5 Dec, against `contracts/openapi/listing.json` at that date: the question routes of spec 008a)

29. **AC-29** The Q&A section lists the questions `GET /listings/{id}/questions` returns, newest first, with the asker's display name isolated (I-4.a), and works signed out. With no questions, one sentence says so.
30. **AC-30** An `answered` question shows each sentence with its citations. A document citation shows its quote and "page N" of its document type; a fact citation names its source as C-12.a does; a statement citation says "seller's statement, not verified"; a citation with `scope: model` is labelled as about the model, not this car. Quotes are rendered with `dir="auto"`, as text.
31. **AC-31** A `not_provided` question shows, in the catalogue of the question's `language` (not the page's), that it was sent to the seller and, when `suggested_document_type` is set, which document would answer it. An `answered_by_seller` question also shows the reply labelled "seller's statement, not verified", on `seller-tint`.
32. **AC-32** A signed-in non-seller sees one question box at the bottom of a live listing; signed out, a "sign in to ask" link back to the page; the seller and a closed listing show no box. Client checks mirror 3 to 500 characters.
33. **AC-33** Sending disables the box and shows progress until the response. A `201` puts the question at the top of the list without a reload and clears the box; a `declined` or `failed` result is shown to the asker under the box only, in its sentence. `429` (with its wait from `Retry-After`) and `503` show their sentences and keep the typed text.
34. **AC-34** On the listing page the seller sees a reply box on each `not_provided` question and on no other; a reply replaces the box with the published reply without a reload; `409 question_not_awaiting_reply` shows its sentence. A non-seller sees no reply box.
35. **AC-35** `/[locale]/me/listings` shows the seller's questions waiting for a reply (`GET /users/me/questions/awaiting-reply`), oldest first, each with its listing title linking to the listing and the same reply box.
36. **AC-36** A browser test with the API mocked: a buyer asks and sees a quoted answer; a second question comes back `not_provided`; the seller replies from `/me/listings`; the buyer's listing page shows the reply.
37. **AC-37** AC-2, AC-16, AC-17 and AC-18 also hold for the listing page with questions and for `/me/listings` with questions waiting.

## 7. Out of scope

Find me a car (later spec). Notifications list (009). Admin screens, password reset, profile page (U-7). Live updates over a socket: polling is the requirement. Image editing. Analytics. Deploy (011).

## 8. Left to the Builder

File layout inside `web/`, data-fetching approach, test layout, how tokens become CSS (as long as names match), the exact Hebrew and English wording of new catalogue entries (plain, specific, calm, as the design README's voice section says; Tomer reviews the Hebrew in the PR). Where the design README is silent, choose the simplest thing consistent with its principles and say what you chose in the PR.
