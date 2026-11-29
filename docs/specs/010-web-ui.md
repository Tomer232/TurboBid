# Spec 010: web UI

## 1. Goal

A web app a reviewer can use end to end without instructions: sign up, list a car, watch the checks run, read the brief, ask a question, bid, and see the auction close. It must make the product's point visible at a glance: every claim shows its level and its source.

Design source: `docs/design/README.md` (rules and page layouts) and `docs/design/tokens.json` (colours for light and dark, type, spacing, radius). Both are copies of the TurboBid design system. Follow them; do not invent colours, fonts or spacing values. The look is TurboBid's own: do not copy the visual identity of any existing auction site.

Requirements: W-1 to W-8, B-6 to B-8, C-8, C-12, C-14, C-15, L-11, Q-4, Q-5.

## 2. Three slices, three PRs

| Slice | Needs merged | Contains |
|---|---|---|
| 010a | 001, 002 | App shell, sign up and sign in, browse, listing page with the bid panel and bid history, create-listing form, my listings, my bids |
| 010b | 003, 006a | Document and photo upload, check progress, the brief, the fair-price bar, the failed-check view |
| 010c | 008 | Questions and answers; the notifications list if 009 has landed |

Each slice is built against the merged contracts in `contracts/openapi/`. Until a backend route exists, its screen is not built.

## 3. Functional requirements

**Foundation (010a)**

- **UI-1** `web/`: Next.js with the App Router and TypeScript. Its own CI job: lint, type check, unit tests, production build.
- **UI-2** Tokens: a build step or a checked-in stylesheet turns `docs/design/tokens.json` into CSS custom properties with the same names. Components use the variables only. A test fails if a hex colour appears in component code.
- **UI-3** The three faces named in the design README are loaded once, with `font-display: swap`.
- **UI-4** API access is same-origin: `/api/listing/*` is forwarded to listing-service `/api/v1/*` and `/api/agent/*` to agent-service `/api/v1/*` (rewrites in development; the reverse proxy in production, spec 011). The session cookie is sent automatically; the UI never reads or stores it.
- **UI-5** Every API error is shown from its problem `code`, through one table mapping codes to plain sentences. An unknown code shows a generic sentence plus the `request_id`.
- **UI-6** Light theme by default; dark when the system asks for it (should).

**Pages (010a)**

| ID | Page | Behaviour |
|---|---|---|
| W-1 | `/` Browse | Listing cards as in the design README, soonest-ending first. Filter row: make, model, year range, max price (should, L-10). Empty state when nothing is live. Link to closed auctions |
| W-2 | `/listings/[id]` | Two-column layout from the design README; sticky bid panel; bottom bar on mobile |
| W-5 | `/sign-up`, `/sign-in` | Forms with inline field errors. After success, return to the page the user came from |
| W-3 | `/sell` | Create-listing form with the fields and limits of spec 001. On success go to the listing's seller view |
| W-4 | `/me/listings` | My listings with status pills; questions waiting for a reply (010c); nudges (010b) |
| W-6 | `/me/bids` (should) | Listings I bid on, with "Winning", "Outbid", "Won", "Lost" |

- **B-6.c** Bid panel: current price, bid count, time left, reserve state when there is a reserve, amount input pre-filled with `minimum_bid`, one primary button. Signed-out users see "Sign in to bid". The seller sees "This is your listing" and no input.
- **B-7.a** While a listing is `live` and the page is visible, the listing is re-fetched every 5 seconds; price, bid count, minimum bid, reserve state and history update in place without losing what the user typed. Polling stops when the tab is hidden or the listing is closed.
- **B-7.b** The countdown ticks every second from `ends_at` and the `server_time` of the last response, not from the device clock. At zero it shows "Closing…" until a fetch returns `closed`.
- **B-6.d** A rejected bid shows the reason from the code. `bid_too_low` also updates the input to the new `minimum_bid`.
- **B-6.e** A closed listing shows the outcome: "Sold for $X to {display name}", "Not sold: reserve not met" or "Not sold: no bids".
- **W-7** (should) The create form offers "Use a sample car", which fills the form from a short list of real VINs kept in one file.

**The brief and the checks (010b)**

- **C-8.a** The brief is laid out as the design README says: summary, then claims grouped as flags, about this car, from the seller's documents, about this model. Every claim row shows its level label, its text, and each source as a link (NHTSA) or as "Seller document, page N".
- **C-8.b** A claim is never rendered without its level label and at least one source. If the API ever returned one without sources, the row is not rendered and an error is logged to the console.
- **C-12.b** "Missing" and "Not checked" are shown as lists with the same visual weight as claims.
- **B-8.a** Fair-price bar: the range as a horizontal bar with low and high labelled, a marker for the current price (or starting price with no bids), the words "below", "within" or "above" the range, and a caption with the data period. When there is no estimate, one sentence giving the reason.
- **C-15.c** Seller view of a listing in `checking`: four rows (identity, model, documents, brief) with their state, refreshed every 3 seconds. When it turns `live`, the page becomes the normal listing page.
- **L-7.b** `check_failed`: the reason sentence from the code; for `vin_mismatch`, a side-by-side of what was typed and what the VIN decodes to, with a button that applies the decoded values to the form; then "Submit again".
- **D-up.a** Document upload on the seller view: multi-file picker and drag-and-drop, per-file progress and per-file error from the code, the list of documents with status (uploaded, read, could not be read), delete.
- **L-11.a** (should) Photo upload with the same pattern; the first photo is the card image.
- **C-13.b** (should) Nudges on the seller view, each with an "Upload a record" action.

**Questions and answers (010c)**

- **Q-5.a** The Q&A section lists published questions with their answers, newest first. Each answer shows who answered, as the design README says, and its sources.
- **Q-1.a** A signed-in, non-seller user has one question box. While waiting, the box is disabled and shows progress. "Not provided" answers say the question was sent to the seller.
- **Q-4.a** The seller sees questions waiting for them on the listing and on `/me/listings`, with a reply box.
- **W-8** (should) `/me/notifications`.

## 4. Non-functional requirements

| ID | In this spec |
|---|---|
| Accessibility | Every control reachable and operable by keyboard, with the focus ring from the design README. Form fields have labels. Images have alt text. Level and state are never conveyed by colour alone |
| Responsive | Usable from 360px wide. Three-column grid on desktop, one column on mobile; bid panel becomes a bottom bar |
| Performance | The browse and listing pages render their main content from the first response; no layout jump when the price updates (mono digits, fixed-width containers) |
| NF-28 | Client-side validation mirrors spec 001's limits, and the server's answer always wins |
| Security | No secret in the client bundle. User-supplied text (titles, descriptions, questions, seller replies, claim text) is rendered as text, never as HTML |
| NF-34 | Tests run with the API mocked; no test needs a running backend |

## 5. Acceptance criteria

Component and page tests with the API mocked, plus one browser test per slice.

**010a**

1. **AC-1** Browse shows only what the API returns, in the returned order, each card with title, price, bid count and time left.
2. **AC-2** Sign up, then the header shows the display name; sign out returns to the signed-out header.
3. **AC-3** A `422` from sign-up shows each field's message next to its field.
4. **AC-4** `/sell` rejects, before sending, a 16-character VIN and a reserve below the starting price; a server `invalid_vin` is shown on the VIN field.
5. **AC-5** The bid input is pre-filled with `minimum_bid`. A successful bid updates the price and history without a reload.
6. **AC-6** A `bid_too_low` response shows its sentence and sets the input to the returned `minimum_bid`.
7. **AC-7** With fake timers: the listing is re-fetched every 5 seconds while live and visible, not while hidden, and never after `closed`. Text typed in the bid input survives a refresh.
8. **AC-8** The countdown uses `server_time`: with the device clock set an hour wrong, the displayed time left is still right.
9. **AC-9** Signed out: "Sign in to bid". As the seller: no bid input.
10. **AC-10** Each of the three outcomes renders its sentence on a closed listing.
11. **AC-11** An error with an unknown code shows the generic sentence and the `request_id`.
12. **AC-12** No component file contains a hex colour; all colours come from the token variables.
13. **AC-13** Browser test: sign up, create a listing, see it under "My listings" as a draft.

**010b**

14. **AC-14** A brief with claims of all three levels and one flag renders four groups in the specified order, each row with label, text and source link.
15. **AC-15** A claim with an empty `sources` array is not rendered.
16. **AC-16** A claim text containing `<script>` or HTML tags is shown as literal text.
17. **AC-17** The fair-price bar places the marker below, within and above the range for three prices and prints the matching word; with `available: false` it shows the reason sentence.
18. **AC-18** The progress view shows the four checks and switches to the listing page when the status becomes `live`.
19. **AC-19** `vin_mismatch` shows typed and decoded values side by side; "Use decoded values" fills the form.
20. **AC-20** Uploading three files shows three progress rows; a `415` on one shows its sentence on that row only.
21. **AC-21** The public view of a listing shows no document file names and no nudges.
22. **AC-22** Browser test: open a live listing with a brief, see the summary, one claim per level, and the price bar.

**010c**

23. **AC-23** Asking a question disables the box until the answer arrives, then shows the answer with its sources.
24. **AC-24** A "not provided" answer shows that the question went to the seller; the seller's later reply appears labelled as the seller's statement.
25. **AC-25** The seller sees the pending question and can reply; a non-seller sees no reply box.

**All slices**

26. **AC-26** Every page passes an automated accessibility check with no serious violations, and the listing page can be bid on using the keyboard alone.
27. **AC-27** At 360px width no page scrolls sideways and the bid bar is reachable.

## 6. Out of scope

Admin screens, password reset, profile editing, live updates over a socket (polling is the requirement), image editing, internationalisation, analytics.

## 7. Left to the Builder

Styling approach (as long as it uses the token variables), component library or none, data-fetching library, test tools, file layout inside `web/`. The page compositions in the design README are the target; where it is silent, choose the simplest thing consistent with its principles and say what you chose in the PR.
